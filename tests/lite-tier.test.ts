import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SINGLE_PASS_CHARS,
  type Chat,
  type ChatMessage,
  chunkSegments,
  generateNote,
  isReasoningModel,
  parseCondensed,
  parseNoteJson,
  partialJsonString,
} from '../src/core/LiteTier';
import { type ChatClient, kitChat } from '../src/core/LiteChat';
import { AiError, type CompleteOptions } from '../src/vendor/rex-ai-kit/index';
import {
  captureShortcut,
  linkWantsPageCapture,
  liteDecision,
  pageVideoDetails,
  runLiteJob,
} from '../src/core/LiteRunner';
import { JobStore } from '../src/core/JobStore';
import { readableLive } from '../src/views/liveText';
import { faultReason, statusClass, statusWord } from '../src/views/backendText';
import { setInterfaceLanguage } from '../src/utils/i18n';

/** A chat that answers with `reply(messages)`, handing the text over a few characters at a time. */
function chatOf(reply: (messages: ChatMessage[], jsonMode: boolean) => string, step = 9): Chat {
  return async (messages, jsonMode, onText) => {
    const text = reply(messages, jsonMode);
    for (let i = step; i < text.length + step; i += step) onText(text.slice(0, i), 0);
    return text;
  };
}

const NOTE = {
  video_title: 'Rules',
  note_title: '规则与承诺',
  tldr: '讲的是承诺。',
  summary: '一首关于承诺的歌。',
  note: '> [!summary] 摘要\n> 歌手承诺不放弃。',
  content_type: 'general',
  evidence_claims: [],
};

void test('the note shows while its JSON is still arriving', () => {
  const full = JSON.stringify(NOTE);
  const cut = full.indexOf('不放弃');
  assert.equal(partialJsonString(full.slice(0, 20), 'note'), '');
  assert.equal(partialJsonString(full.slice(0, cut), 'note'), '> [!summary] 摘要\n> 歌手承诺');
  // A cut inside an escape never shows a stray backslash.
  const escape = full.indexOf('\\n');
  assert.equal(partialJsonString(full.slice(0, escape + 1), 'note'), '> [!summary] 摘要');
  assert.equal(partialJsonString(full, 'tldr'), '讲的是承诺。');
});

void test('replies in a code fence or with text around them still parse; one without a note does not', () => {
  assert.equal(parseNoteJson('```json\n' + JSON.stringify(NOTE) + '\n```').tldr, '讲的是承诺。');
  assert.equal(
    parseNoteJson('Here you go: ' + JSON.stringify(NOTE) + ' Done.').tldr,
    '讲的是承诺。',
  );
  assert.throws(() => parseNoteJson('{"tldr":"x"}'), /note/);
  assert.throws(() => parseNoteJson('no json'), /JSON/);
});

test('a string value whose opening quote the model dropped is read, nothing else is guessed', () => {
  // Claude does this to Chinese claims, and does it again when asked to rewrite.
  const reply =
    '{"note":"正文 \\"引语\\": 后面, {不动}","claims":[{"id":"c1","claim":蓝紫等短波光在棱镜中\\"偏折\\"更多","ok":true,"n":-1.5,"x":null},{"claim": 黑洞吸收线","t":[1,2]}]}';
  const note = parseNoteJson(reply) as { note: string; claims: Record<string, unknown>[] };
  assert.equal(note.note, '正文 "引语": 后面, {不动}');
  assert.equal(note.claims[0].claim, '蓝紫等短波光在棱镜中"偏折"更多');
  assert.deepEqual([note.claims[0].ok, note.claims[0].n, note.claims[0].x], [true, -1.5, null]);
  assert.equal(note.claims[1].claim, '黑洞吸收线');
  // A reply cut off half way still fails, so the model is asked again.
  assert.throws(() => parseNoteJson('{"note":"x","claims":[{"claim":蓝紫","a":{}'));
  assert.throws(() => parseNoteJson('{"note":"x","claims":[{"claim":蓝紫等没有结尾}]}'));
});

/** A kit client that records each call and answers with `answer(options)`. */
function clientOf(answer: (options: Omit<CompleteOptions, 'model'>) => string): ChatClient & {
  calls: Omit<CompleteOptions, 'model'>[];
} {
  const calls: Omit<CompleteOptions, 'model'>[] = [];
  return {
    calls,
    complete: async (_slot, options) => {
      calls.push(options);
      const text = answer(options);
      options.onText?.(text);
      return { text };
    },
  };
}

void test('the kit chat sends system text apart, and asks again without JSON mode on a 400', async () => {
  const client = clientOf((options) => {
    if (options.json) throw new AiError('no json mode', 'bad-response', 400);
    return '{"note":"ok"}';
  });
  const chat = kitChat(client, { provider: 'deepseek', model: 'deepseek-flash' }, 'zh');
  const seen: string[] = [];
  const text = await chat(
    [
      { role: 'system', content: 'rules' },
      { role: 'user', content: 'transcript' },
    ],
    true,
    (full) => seen.push(full),
  );
  assert.equal(text, '{"note":"ok"}');
  assert.deepEqual(
    client.calls.map((call) => call.json),
    [true, false],
  );
  assert.equal(client.calls[1].system, 'rules');
  assert.deepEqual(client.calls[1].messages, [{ role: 'user', content: 'transcript' }]);
  assert.equal(client.calls[1].maxTokens, 8192);
  assert.deepEqual(seen, ['{"note":"ok"}']);
});

void test('the kit chat gives long notes room, skips temperature for reasoning models, explains errors', async () => {
  const client = clientOf(() => '{}');
  await kitChat(client, { provider: 'anthropic', model: 'claude-sonnet-5-5' }, 'zh')(
    [],
    true,
    () => undefined,
  );
  await kitChat(client, { provider: 'deepseek', model: 'deepseek-flash' }, 'zh')(
    [],
    true,
    () => undefined,
  );
  assert.deepEqual(
    client.calls.map((call) => [call.maxTokens, call.temperature]),
    [
      [32000, undefined],
      [8192, 0.4],
    ],
  );
  const refused: ChatClient = {
    complete: async () => {
      throw new AiError('rejected', 'auth', 401, 'Invalid key sk-abcdef1234567890', 'DeepSeek');
    },
  };
  await assert.rejects(
    kitChat(refused, { provider: 'deepseek', model: 'm' }, 'zh')([], false, () => undefined),
    (error: Error) => /DeepSeek/.test(error.message) && !error.message.includes('sk-abcdef'),
  );
  const cancelled: ChatClient = {
    complete: async () => {
      throw new AiError('Cancelled', 'aborted');
    },
  };
  await assert.rejects(
    kitChat(cancelled, { provider: 'deepseek', model: 'm' }, 'zh')([], false, () => undefined),
    (error: unknown) => error instanceof AiError && error.kind === 'aborted',
  );
});

void test('a reply that is not JSON is retried once with the parse error, like the backend', async () => {
  const prompts: string[] = [];
  let call = 0;
  const chat = chatOf((messages) => {
    prompts.push(messages[1].content);
    call += 1;
    return call === 1 ? 'Sure! The note is below.' : JSON.stringify(NOTE);
  });
  const stages: string[] = [];
  const json = await generateNote({
    chat,
    segments: [{ id: 'vs-1', start: 8, end: 12, text: 'you know the rules' }],
    language: 'zh',
    metadata: {},
    onProgress: ({ stage }) => stages.push(stage),
  });
  assert.equal(json.note_title, '规则与承诺');
  assert.equal(call, 2);
  assert.match(prompts[0], /VIDEO_NOTE_PROMPT_V6/);
  assert.match(prompts[0], /\[00:08\] \(vs-1\) you know the rules/);
  assert.match(prompts[1], /could not be parsed/);
  assert.ok(stages.includes('回复格式不对，重写一次'));
});

void test('a very long transcript is condensed part by part, keeping the real passage ids', async () => {
  const segments = Array.from({ length: 900 }, (_, i) => ({
    id: `vs-${String(i).padStart(4, '0')}`,
    start: i * 20,
    end: i * 20 + 20,
    text: `passage ${i} `.repeat(10),
  }));
  const parts = chunkSegments(segments);
  assert.ok(parts.length >= 3);
  assert.equal(parts.flat().length, segments.length);
  const known = new Map(segments.map((s) => [s.id, s]));
  let finalPrompt = '';
  const chat = chatOf((messages) => {
    const prompt = messages[1].content;
    if (prompt.includes('VIDEO_NOTE_PROMPT_V6')) {
      finalPrompt = prompt;
      return JSON.stringify(NOTE);
    }
    const first = prompt.match(/\((vs-\d{4})\)/)?.[1] ?? '';
    return `[00:00] (${first}) the main point of this part\nnoise line`;
  });
  const json = await generateNote({
    chat,
    segments,
    language: 'en',
    metadata: {},
    onProgress: () => undefined,
  });
  assert.equal(json.tldr, '讲的是承诺。');
  assert.ok(finalPrompt.length < SINGLE_PASS_CHARS);
  assert.match(finalPrompt, /\(vs-0000\) the main point of this part/);
  assert.equal(parseCondensed('[01:00] (vs-9999) unknown id', known).length, 0);
});

void test('the light tier takes jobs that carry a transcript; links alone go to the backend', () => {
  const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  assert.deepEqual(liteDecision(true, true, { url, transcript: '[00:01] hi' }, 'summary'), {
    lite: true,
  });
  assert.deepEqual(liteDecision(true, true, { transcript: 'pasted' }, 'summary'), { lite: true });
  assert.deepEqual(liteDecision(true, true, { url }, 'summary'), {
    lite: false,
    why: 'no-transcript',
  });
  assert.deepEqual(
    liteDecision(
      true,
      true,
      { url: 'https://www.bilibili.com/video/BV1', transcript: 'x' },
      'summary',
    ),
    { lite: true },
  );
  assert.deepEqual(liteDecision(false, true, { transcript: 'x' }, 'summary'), {
    lite: false,
    why: 'off',
  });
  assert.deepEqual(liteDecision(true, false, { transcript: 'x' }, 'summary'), {
    lite: false,
    why: 'no-key',
  });
  // Transcript only needs no model.
  assert.deepEqual(liteDecision(true, false, { transcript: 'x' }, 'transcript-only'), {
    lite: true,
  });
  assert.deepEqual(liteDecision(true, true, { transcript: 'x' }, 'info-only'), {
    lite: false,
    why: 'mode',
  });
  assert.deepEqual(liteDecision(true, true, { transcript: 'x', localFile: 'a.mp4' }, 'summary'), {
    lite: false,
    why: 'local',
  });
  assert.deepEqual(
    liteDecision(true, true, { transcript: 'x', skipSourceFetch: true }, 'summary'),
    { lite: false, why: 'reprocess' },
  );
});

void test('a light-tier result has the note, the timed transcript and segments the claims can cite', async () => {
  const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  const transcript =
    "[00:01] we're no strangers to love\n[00:25] a full commitment's what I'm thinking of";
  let prompt = '';
  const chat = chatOf((messages) => {
    prompt = messages[1].content;
    const id = prompt.match(/\((vs-[0-9a-f]{8})\) a full/)?.[1];
    const reply = {
      ...NOTE,
      evidence_claims: [
        {
          id: 'claim-1',
          claim: '承诺',
          evidence: [
            { segment_id: id, source: 'speech', quote: "a full commitment's what I'm thinking of" },
          ],
          start: 25,
          confidence: 0.9,
          review_state: 'supported',
        },
      ],
      // A reply cannot name what wrote the note.
      artifact: { backend: 'n8n', model: 'someone-else' },
    };
    return JSON.stringify(reply);
  });
  const live: string[] = [];
  const result = await runLiteJob(
    { chat, model: 'deepseek-flash' },
    { url, transcript },
    'summary',
    'zh',
    (progress) => {
      if (progress.liveText) live.push(progress.liveText);
    },
    undefined,
    { title: 'Never Gonna Give You Up', author: 'Rick Astley', duration: '3:33' },
  );
  assert.match(prompt, /Title: Never Gonna Give You Up/);
  assert.match(prompt, /Author: Rick Astley/);
  assert.equal(result.video_author, 'Rick Astley');
  assert.equal(result.artifact?.backend, 'lite');
  assert.equal(result.artifact?.model, 'deepseek-flash');
  assert.equal(result.video_duration, '3:33');
  assert.equal(result.note_title, '规则与承诺');
  assert.equal(result.tldr, '讲的是承诺。');
  assert.equal(result.video_platform, 'youtube');
  assert.equal(result.transcript_source, 'provided_transcript');
  assert.equal(result.video_transcript, transcript);
  assert.equal(result.video_segments?.length, 2);
  assert.equal(result.video_segments?.[1].start, 25);
  assert.equal(result.video_segments?.[1].timing_quality, 'exact');
  assert.equal(result.evidence_claims?.[0].evidence[0].segment_id, result.video_segments?.[1].id);
  assert.ok(live.length > 3, 'the note appears in steps');
  assert.ok(live[live.length - 1].startsWith('讲的是承诺。'));
});

void test('transcript-only needs no model call', async () => {
  const chat: Chat = async () => {
    throw new Error('should not be called');
  };
  const result = await runLiteJob(
    { chat, model: '' },
    { transcript: 'a pasted transcript without times. It has two sentences.' },
    'transcript-only',
    'en',
    () => undefined,
  );
  assert.equal(result.note, undefined);
  assert.equal(result.video_segments?.[0].timing_quality, 'none');
});

void test('while the queue waits for the backend, light-tier jobs still run', async () => {
  const jobs = new JobStore();
  const ran: string[] = [];
  jobs.setRunner(async (job) => {
    ran.push(job.title);
    return { summary: 'ok' };
  });
  jobs.setHeld(true);
  const base = { mode: 'summary' as const, language: 'zh' as const, useCache: false };
  const backendJob = jobs.enqueue({
    ...base,
    title: 'needs backend',
    input: { url: 'https://b23.tv/x' },
  });
  const liteJob = jobs.enqueue({ ...base, title: 'light', input: { transcript: 'x' }, lite: true });
  assert.equal((await jobs.waitFor(liteJob.id))?.state, 'success');
  assert.deepEqual(ran, ['light']);
  assert.equal(jobs.get(backendJob.id)?.state, 'queued');
  jobs.setHeld(false);
  assert.equal((await jobs.waitFor(backendJob.id))?.state, 'success');
});

void test('the text being written is shown on the job and cleared when it ends', async () => {
  const jobs = new JobStore();
  const seen: (string | undefined)[] = [];
  jobs.subscribe(() => seen.push(jobs.getAll()[0]?.liveText));
  jobs.setRunner(async (_job, report) => {
    report({ liveText: '> [!summary]' });
    return { note: 'done' };
  });
  const job = jobs.enqueue({
    title: 't',
    input: { transcript: 'x' },
    mode: 'summary',
    language: 'zh',
    useCache: false,
    lite: true,
  });
  const finished = await jobs.waitFor(job.id);
  assert.ok(seen.includes('> [!summary]'));
  assert.equal(finished?.liveText, undefined);
});

void test('a reasoning model shows that it is reading before the note starts', async () => {
  // The service reports thinking (no reply text yet), then the note.
  const chat: Chat = async (_messages, _json, onText) => {
    onText('', 28);
    onText('', 55);
    const text = JSON.stringify(NOTE);
    onText(text, 55);
    return text;
  };
  const seen: { stage: string; live?: string }[] = [];
  await generateNote({
    chat,
    segments: [{ id: 'vs-1', start: 0, end: 5, text: 'hello' }],
    language: 'zh',
    metadata: {},
    onProgress: (progress) => seen.push(progress),
  });
  const reading = seen.findIndex((p) => p.stage === '正在读文稿' && p.live === undefined);
  const writing = seen.findIndex((p) => p.stage === '正在写笔记' && !!p.live);
  assert.ok(reading >= 0 && writing > reading);
});

void test('more text for a note on screen updates only that text, not the whole panel', async () => {
  const jobs = new JobStore();
  let redraws = 0;
  const pieces: string[] = [];
  jobs.subscribe(() => (redraws += 1));
  jobs.subscribeLive((_id, text) => pieces.push(text));
  jobs.setRunner(async (_job, report) => {
    report({ stageLabel: '正在写笔记', liveText: 'a' });
    report({ stageLabel: '正在写笔记', liveText: 'ab' });
    report({ stageLabel: '正在写笔记', liveText: 'abc' });
    return { note: 'abc' };
  });
  const before = redraws;
  const job = jobs.enqueue({
    title: 't',
    input: { transcript: 'x' },
    mode: 'summary',
    language: 'zh',
    useCache: false,
    lite: true,
  });
  await jobs.waitFor(job.id);
  assert.deepEqual(pieces, ['ab', 'abc']);
  // enqueue, start, first text, finish: no redraw for the two later pieces.
  assert.equal(redraws - before, 4);
});

void test('the note being written reads as text, not Markdown', () => {
  const md = [
    '> [!summary] 摘要',
    '> 歌手承诺==不放弃==。',
    '',
    '## 要点',
    '- **规则**很重要',
    '| 术语 | 含义 |',
    '| --- | --- |',
    '| 绝缘体 | 不导电 |',
  ].join('\n');
  assert.equal(
    readableLive(md),
    ['摘要', '歌手承诺不放弃。', '', '要点', '- 规则很重要', '术语 · 含义', '绝缘体 · 不导电'].join(
      '\n',
    ),
  );
});

void test('with the light tier ready, a backend that was never set up is not shown as a fault', () => {
  const never = {
    status: 'offline' as const,
    diagnosis: { ok: false, fault: 'not-configured' as const, checkedAt: 0 },
  };
  const down = {
    status: 'offline' as const,
    diagnosis: { ok: false, fault: 'unreachable' as const, checkedAt: 0 },
  };
  assert.equal(statusClass(never, true), 'is-unknown');
  assert.equal(statusWord(never, true), '未安装 · 轻量档可用');
  assert.equal(statusClass(never, false), 'is-offline');
  assert.equal(statusWord(never), '未安装');
  // A backend that is set up but down is still a fault.
  assert.equal(statusClass(down, true), 'is-offline');
});

void test('the settings page gets the status word in English while the panel speaks Japanese', () => {
  const never = {
    status: 'offline' as const,
    diagnosis: { ok: false, fault: 'not-configured' as const, checkedAt: 0 },
  };
  const down = {
    status: 'offline' as const,
    diagnosis: { ok: false, fault: 'unreachable' as const, checkedAt: 0 },
  };
  setInterfaceLanguage('ja');
  try {
    assert.equal(statusWord(never, true), '未設定 · ライトティア利用可');
    assert.equal(statusWord(never, true, 'settings'), 'not set up · light tier ready');
    assert.equal(statusWord(down, false, 'settings'), 'offline');
    assert.equal(
      faultReason(down.diagnosis, 'http://127.0.0.1:5678/webhook/x', 'settings'),
      'the backend is not running',
    );
  } finally {
    setInterfaceLanguage('zh');
  }
  // Chinese settings stay Chinese.
  assert.equal(statusWord(never, true, 'settings'), '未安装 · 轻量档可用');
});

void test('details from the page are kept only when they look like what yt-dlp writes', () => {
  assert.deepEqual(
    pageVideoDetails({
      author: 'Rick Astley',
      duration: '3:33',
      cover: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
    }),
    {
      video_author: 'Rick Astley',
      video_duration: '3:33',
      video_cover: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
    },
  );
  assert.deepEqual(
    pageVideoDetails({ author: 'a\nb', duration: 'soon', cover: 'https://evil.example/x.jpg' }),
    {},
  );
});

test('a bare YouTube or Bilibili link points to the extension only when the light tier could take it', () => {
  const url = 'https://www.youtube.com/watch?v=kBdfcR-8hEY';
  assert.equal(linkWantsPageCapture({ url }, true), true);
  assert.equal(linkWantsPageCapture({ url }, false), false);
  assert.equal(linkWantsPageCapture({ url, transcript: '[00:01] hi' }, true), false);
  assert.equal(linkWantsPageCapture({ url }, true, 'info-only'), false);
  assert.equal(
    linkWantsPageCapture({ url: 'https://www.bilibili.com/video/BV1xx411c7mD' }, true),
    true,
  );
  assert.equal(linkWantsPageCapture({ url: 'https://space.bilibili.com/123' }, true), false);
  assert.equal(linkWantsPageCapture({ localFile: '/a.mp4' }, true), false);
  assert.equal(captureShortcut(true), '⌘⇧S');
  assert.equal(captureShortcut(false), 'Ctrl+Shift+S');
});

test('models that reject temperature are recognised, Claude 5 and later included', () => {
  for (const model of [
    'o3',
    'gpt-5.2',
    'openai/gpt-6.1-sol',
    'claude-opus-5-5',
    'anthropic/claude-sonnet-5-5',
  ]) {
    assert.equal(isReasoningModel(model), true, model);
  }
  for (const model of ['gpt-4o', 'deepseek-chat', 'claude-3-5-sonnet', 'qwen-max']) {
    assert.equal(isReasoningModel(model), false, model);
  }
});
