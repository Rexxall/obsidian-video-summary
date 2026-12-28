import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { VideoSummaryAPI } from '../src/api/VideoSummaryAPI';
import { useFetchTransport } from './fetch-transport';

// n8n webhook calls now use the native request layer; tests drive it through mocked fetch.
useFetchTransport();

class MemoryAdapter {
  private readonly files = new Map<string, string>();
  private readonly directories = new Set<string>();

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.directories.has(path);
  }

  async mkdir(path: string): Promise<void> {
    this.directories.add(path);
  }

  async read(path: string): Promise<string> {
    const value = this.files.get(path);
    if (value === undefined) throw new Error(`ENOENT: ${path}`);
    return value;
  }

  async write(path: string, value: string): Promise<void> {
    this.files.set(path, value);
  }

  async remove(path: string): Promise<void> {
    this.files.delete(path);
    this.directories.delete(path);
  }
}

void test('API uses one exact fingerprint for lookup, storage, and returned provenance', async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  const requestBodies: Array<{
    metadata: {
      prompt_profile?: string;
      processing_depth?: string;
      content_router_contract: {
        requested_type: string;
        profiles: unknown[];
        fallback_type: string;
      };
    };
  }> = [];
  globalThis.fetch = async (_input, init) => {
    requests += 1;
    requestBodies.push(
      JSON.parse(
        typeof init?.body === 'string' ? init.body : '{}',
      ) as (typeof requestBodies)[number],
    );
    return new Response(
      JSON.stringify({
        summary: `backend result ${requests}`,
        video_title: 'Fingerprint fixture',
        video_transcript: '[00:00] fixture',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  try {
    const adapter = new MemoryAdapter();
    const vault = { configDir: '.obsidian', adapter };
    const api = new VideoSummaryAPI(
      'https://example.invalid/webhook',
      vault as never,
      '.obsidian/plugins/video-summary/data',
      undefined,
    );
    api.setAiModel('Gemini 3.1');
    api.setAnalysisDefaults({
      processingDepth: 'evidence',
      contentType: 'auto',
      autoRoute: true,
      attentionAssessment: true,
      generateLearning: false,
    });

    const input = { url: 'https://youtu.be/dQw4w9WgXcQ?t=10' };
    const first = await api.processVideoSimple(input, 'summary', 'zh', true);
    const cached = await api.processVideoSimple(input, 'summary', 'zh', true);

    assert.equal(requests, 1);
    assert.equal(requestBodies[0].metadata.prompt_profile, 'content-routing-v1');
    assert.equal(requestBodies[0].metadata.content_router_contract.requested_type, 'auto');
    assert.equal(requestBodies[0].metadata.content_router_contract.profiles.length, 7);
    assert.equal(requestBodies[0].metadata.content_router_contract.fallback_type, 'general');
    assert.match(first.artifact?.fingerprint || '', /^video-summary:fingerprint:v2:/);
    assert.equal(cached.artifact?.fingerprint, first.artifact?.fingerprint);
    assert.equal(cached.summary, first.summary);

    api.setAiModel('Gemini 3.2');
    const changedModel = await api.processVideoSimple(input, 'summary', 'zh', true);
    assert.equal(requests, 2);
    assert.notEqual(changedModel.artifact?.fingerprint, first.artifact?.fingerprint);

    const changedDepth = await api.processVideoSimple(
      { ...input, processingDepth: 'deep-visual' },
      'summary',
      'zh',
      true,
    );
    assert.equal(
      requests,
      2,
      'n8n deep-visual is explicitly downgraded and may reuse evidence cache',
    );
    assert.equal(changedDepth.artifact?.fingerprint, changedModel.artifact?.fingerprint);
    assert.equal(requestBodies[1].metadata.processing_depth, 'evidence');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('reproducible reprocessing sends stored transcript without any source fetch field', async () => {
  const originalFetch = globalThis.fetch;
  const requestBodies: Array<{ metadata: Record<string, unknown> }> = [];
  globalThis.fetch = async (_input, init) => {
    requestBodies.push(
      JSON.parse(
        typeof init?.body === 'string' ? init.body : '{}',
      ) as (typeof requestBodies)[number],
    );
    return new Response(
      JSON.stringify({
        summary: 'Reprocessed from local transcript',
        video_title: 'Reproducibility fixture',
        video_transcript: '[00:00] local transcript',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  try {
    const adapter = new MemoryAdapter();
    const vault = { configDir: '.obsidian', adapter };
    const api = new VideoSummaryAPI(
      'https://example.invalid/webhook',
      vault as never,
      '.obsidian/plugins/video-summary/data',
      undefined,
    );

    await api.processVideoSimple(
      {
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        transcript: '[00:00] local transcript',
        skipSourceFetch: true,
        processingDepth: 'evidence',
        persistedSegments: [
          {
            id: 'stored-segment',
            start: 0,
            text: 'local transcript',
            source: 'speech',
            timing_quality: 'exact',
          },
        ],
        persistedEvidenceClaims: [
          {
            id: 'stored-claim',
            claim: 'The transcript is local.',
            evidence: [{ segment_id: 'stored-segment', source: 'speech' }],
          },
        ],
        persistedRun: {
          backend: 'codex-worker',
          model: 'stored-model',
          prompt: 'stored-prompt',
          version: 'stored-v1',
        },
      },
      'summary',
      'zh',
      false,
    );
    await api.processVideoSimple(
      {
        localFile: '/Users/example/Videos/private-lesson.mp4',
        localFiles: [
          '/Users/example/Videos/private-lesson.mp4',
          '/Users/example/Videos/private-lesson-2.mp4',
        ],
        transcript: '[00:00] local transcript',
        skipSourceFetch: true,
        processingDepth: 'evidence',
      },
      'summary',
      'zh',
      false,
    );

    assert.equal(requestBodies.length, 2);
    assert.equal(
      requestBodies[0].metadata.source_url_for_citation,
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    assert.equal(
      (requestBodies[0].metadata.persisted_video_segments as { id: string }[])[0].id,
      'stored-segment',
    );
    assert.equal(
      (requestBodies[0].metadata.persisted_evidence_claims as { id: string }[])[0].id,
      'stored-claim',
    );
    assert.equal(
      (requestBodies[0].metadata.persisted_run as Record<string, unknown>).model,
      'stored-model',
    );
    for (const body of requestBodies) {
      assert.equal(body.metadata.provided_transcript, '[00:00] local transcript');
      assert.equal(body.metadata.skip_source_fetch, true);
      assert.equal('link' in body.metadata, false);
      assert.equal('local_file' in body.metadata, false);
      assert.equal('local_files' in body.metadata, false);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('batch processing waits for asynchronous artifact and note post-processing callbacks', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        summary: 'Batch result',
        video_title: 'Batch fixture',
        video_transcript: '[00:00] batch transcript',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );

  try {
    const adapter = new MemoryAdapter();
    const vault = { configDir: '.obsidian', adapter };
    const api = new VideoSummaryAPI(
      'https://example.invalid/webhook',
      vault as never,
      '.obsidian/plugins/video-summary/data',
      undefined,
    );
    let releaseCallback = () => {};
    let signalEntered = () => {};
    const callbackGate = new Promise<void>((resolve) => {
      releaseCallback = resolve;
    });
    const callbackEntered = new Promise<void>((resolve) => {
      signalEntered = resolve;
    });
    const completedCallbacks: number[] = [];
    let batchSettled = false;

    const batch = api
      .batchProcess(
        [
          {
            noteName: 'Batch fixture',
            input: { url: 'https://example.invalid/video/batch' },
            mode: 'summary',
            language: 'zh',
          },
        ],
        1,
        async (result) => {
          signalEntered();
          await callbackGate;
          completedCallbacks.push(result.index);
        },
        false,
      )
      .then((results) => {
        batchSettled = true;
        return results;
      });

    await callbackEntered;
    await Promise.resolve();
    assert.equal(batchSettled, false);
    releaseCallback();
    const results = await batch;
    assert.equal(batchSettled, true);
    assert.deepEqual(completedCallbacks, [0]);
    assert.equal(results[0].success, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('a reply with only the video details fails the job, is not cached, and an old cached one is skipped', async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  let summary = '';
  globalThis.fetch = async () => {
    requests += 1;
    return new Response(
      JSON.stringify({
        video_title: 'why crushes are a waste of time',
        video_author: 'Bailey Schildbach',
        video_duration: '10:01',
        transcript_source: '',
        video_segments: [],
        evidence_claims: [],
        ...(summary ? { summary } : {}),
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  try {
    const vault = { configDir: '.obsidian', adapter: new MemoryAdapter() };
    const api = new VideoSummaryAPI(
      'https://example.invalid/webhook',
      vault as never,
      '.obsidian/plugins/video-summary/data',
      undefined,
    );
    const input = { url: 'https://www.youtube.com/watch?v=6FQIfTSB8S4' };

    await assert.rejects(api.processVideo('note', input, 'summary', 'zh', true), (error: Error) => {
      assert.match(error.message, /没有总结/);
      return true;
    });
    await assert.rejects(
      api.processVideoSimple(input, 'transcript-only', 'zh', true),
      /没有转录文本/,
    );
    assert.equal(
      (await api.processVideoSimple(input, 'info-only', 'zh', true)).video_title,
      'why crushes are a waste of time',
    );

    // What 2.12.2 and earlier cached for this video: details, no summary.
    const internals = api as unknown as {
      cacheManager: { setByFingerprint(f: unknown, r: unknown, l: string): Promise<void> };
      buildCacheFingerprint(i: unknown, m: string, l: string): unknown;
    };
    await internals.cacheManager.setByFingerprint(
      internals.buildCacheFingerprint(input, 'summary', 'zh'),
      { video_title: 'why crushes are a waste of time' },
      'fixture',
    );
    summary = 'A real summary';
    assert.equal(
      (await api.processVideo('note', input, 'summary', 'zh', true)).summary,
      'A real summary',
    );
    assert.equal(requests, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('a reply whose summary is the workflow error message fails the job and is not cached', async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  let reply: Record<string, unknown> = {
    summary: 'Error: 模型多次调用失败。Error in sub-node Model: Chat',
    video_title: 'Bliss (Windows XP)',
    video_transcript: '[00:07] I have been dancing on your desktop all day',
  };
  globalThis.fetch = async () => {
    requests += 1;
    return new Response(JSON.stringify(reply), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const vault = { configDir: '.obsidian', adapter: new MemoryAdapter() };
    const api = new VideoSummaryAPI(
      'https://example.invalid/webhook',
      vault as never,
      '.obsidian/plugins/video-summary/data',
      undefined,
    );
    const input = { url: 'https://www.youtube.com/watch?v=AoNnbz237E0' };

    await assert.rejects(api.processVideo('note', input, 'summary', 'zh', true), (error: Error) => {
      assert.match(error.message, /后端没写出总结/);
      assert.match(error.message, /Error in sub-node Model: Chat/);
      return true;
    });
    // Transcript-only jobs do not need a summary, so the transcript still counts.
    assert.match(
      (await api.processVideoSimple(input, 'transcript-only', 'zh', true)).video_transcript || '',
      /dancing on your desktop/,
    );

    // Nothing was cached: once the model works again, the next run asks the backend.
    reply = { summary: '一首劝人离开屏幕的歌', note: '> [!summary] 摘要\n> 内容' };
    assert.equal(
      (await api.processVideo('note', input, 'summary', 'zh', true)).summary,
      '一首劝人离开屏幕的歌',
    );
    assert.equal(requests, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('a workflow error written into the summary and the note is a failure, cached or not', async () => {
  const originalFetch = globalThis.fetch;
  const failures = [
    {
      summary: 'Error: 模型调用失败。API key 无效',
      note: 'Error: 模型调用失败。API key 无效\n\n服务商原话：401 Unauthorized',
    },
    { summary: 'Error: API key 无效', note: 'Error: 401 Unauthorized' },
    { summary: 'Error: 模型多次调用失败。timeout', note: 'Error: 模型多次调用失败。timeout' },
    {
      summary: 'Error: AI output processing did not complete as expected.',
      note: 'Error: AI output processing did not complete as expected.',
    },
  ];
  let reply: Record<string, unknown> = {};
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return new Response(JSON.stringify({ video_transcript: '[00:07] hello', ...reply }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const api = new VideoSummaryAPI(
      'https://example.invalid/webhook',
      { configDir: '.obsidian', adapter: new MemoryAdapter() } as never,
      'data',
      undefined,
    );
    const input = { url: 'https://www.youtube.com/watch?v=AoNnbz237E0' };
    for (reply of failures) {
      await assert.rejects(
        api.processVideo('note', input, 'summary', 'zh', true),
        /后端没写出总结/,
      );
    }
    assert.equal((await api.getAllCacheItems()).length, 0);

    // An error an earlier version cached as a result is asked for again.
    const internals = api as unknown as {
      cacheManager: { setByFingerprint(f: unknown, r: unknown, l: string): Promise<void> };
      buildCacheFingerprint(i: unknown, m: string, l: string): unknown;
    };
    await internals.cacheManager.setByFingerprint(
      internals.buildCacheFingerprint(input, 'summary', 'zh'),
      failures[0],
      'fixture',
    );
    requests = 0;
    // A real summary may well begin with the word.
    reply = { summary: 'Error: how a typo took down the site', note: '## The outage\n\nText' };
    const result = await api.processVideo('note', input, 'summary', 'zh', true);
    assert.equal(requests, 1);
    assert.match(result.note || '', /The outage/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
