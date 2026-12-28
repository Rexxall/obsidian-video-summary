import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { VideoSummaryAPI } from '../src/api/VideoSummaryAPI';
import { JobStore } from '../src/core/JobStore';
import { diagnoseSource } from '../src/core/SourceHealth';

function friendly(raw: string): string {
  const vault = { configDir: '.obsidian', adapter: {} };
  const api = new VideoSummaryAPI(
    'https://example.invalid/webhook',
    vault as never,
    '.obsidian/plugins/video-summary/data',
  );
  return api.formatUserFacingError(new Error(raw));
}

// The card reads the message the job stored, which is the friendly text, not yt-dlp's stderr.
void test('each cause gets its own next step, and a route that cannot work is not retried', () => {
  const douyin = diagnoseSource(
    friendly('ERROR: [Douyin] 1: Fresh cookies (not necessarily logged in) are needed'),
    { isLink: true },
  );
  // Fresh cookies from a browser fix it: sync the login, then retry.
  assert.equal(douyin?.problem, 'login');
  assert.equal(douyin?.retryUseless, false);
  assert.equal(douyin?.canPaste, true);

  for (const raw of [
    'WECHAT_CHANNELS_VIDEO: the video in this article is a Channels (视频号) video',
    'WECHAT_NO_VIDEO: this WeChat article has no uploaded video',
    'ERROR: [twitter] 1234567890: No video could be found in this tweet',
  ]) {
    const nothing = diagnoseSource(friendly(raw), { isLink: true });
    assert.equal(nothing?.problem, 'blocked', raw);
    assert.equal(nothing?.retryUseless, true, raw);
  }
  assert.equal(
    diagnoseSource(friendly('ERROR: [twitter] 1234567890: NSFW tweet requires authentication'), {
      isLink: true,
    })?.problem,
    'login',
  );
  assert.equal(
    diagnoseSource(friendly('WECHAT_VERIFY: WeChat asked for a verification'), { isLink: true })
      ?.problem,
    'rate-limit',
  );

  const youtube = diagnoseSource(
    friendly("ERROR: [youtube] x: Sign in to confirm you're not a bot."),
    { isLink: true },
  );
  assert.equal(youtube?.problem, 'rate-limit');
  assert.equal(
    diagnoseSource('HTTP 429 Too Many Requests', { isLink: true })?.problem,
    'rate-limit',
  );

  const bilibili = diagnoseSource(
    friendly(
      'ERROR: [BiliBili] BV1: Unable to download webpage: HTTP Error 412: Precondition Failed',
    ),
    { isLink: true },
  );
  assert.equal(bilibili?.problem, 'login');
  assert.equal(bilibili?.retryUseless, false);

  // Bilibili's own 567 (not a standard HTTP status) comes through yt-dlp without the site name.
  const bilibili567 = diagnoseSource(
    friendly(
      'yt-dlp failed with exit code 1: ERROR: \r[download] Got error: HTTP Error 567: Unknown Status. Giving up after 10 retries',
    ),
    { isLink: true, url: 'https://www.bilibili.com/video/BV1xx411c7mD' },
  );
  assert.equal(bilibili567?.problem, 'login');
  assert.equal(bilibili567?.canPaste, true);
  // The same code from anywhere else is not a sign-in problem.
  const custom567 = diagnoseSource('Custom workflow: model API returned HTTP Error 567', {
    isLink: true,
    url: 'https://www.youtube.com/watch?v=abc',
  });
  assert.equal(custom567, null);
});

void test('no subtitles: speech-to-text decides whether the problem is the key or the video', () => {
  const off = diagnoseSource('No subtitles found for this video', {
    isLink: true,
    speechConfigured: false,
  });
  assert.equal(off?.problem, 'speech-off');
  assert.equal(off?.speech, 'off');

  const on = diagnoseSource('No subtitles found for this video', {
    isLink: true,
    speechConfigured: true,
  });
  assert.equal(on?.problem, 'no-subtitles');
  assert.equal(on?.speech, 'on');

  const unknown = diagnoseSource('没有字幕', { isLink: true });
  assert.equal(unknown?.speech, 'unknown');
  assert.equal(unknown?.retryUseless, true);
});

void test('a local file cannot take a pasted transcript, the backend being down is not a source problem', () => {
  const local = diagnoseSource('Speech to text failed: SiliconFlow 401', { isLink: false });
  assert.equal(local?.problem, 'speech-off');
  assert.equal(local?.canPaste, false);

  const down = diagnoseSource(friendly('Failed to fetch'), { isLink: true });
  assert.equal(down?.problem, 'backend');
  assert.equal(down?.canPaste, false);

  assert.equal(diagnoseSource('The model returned invalid JSON', { isLink: true }), null);
});

void test('a pasted transcript finishes the same job and keeps its link as the source', async () => {
  const jobs = new JobStore();
  const inputs: Array<Record<string, unknown>> = [];
  jobs.setRunner(async (job) => {
    inputs.push({ ...job.input, useCache: job.useCache });
    if (!job.input.transcript) throw new Error('No subtitles found for this video');
    return { summary: 'done' };
  });

  const job = jobs.enqueue({
    title: 'A video without subtitles',
    input: { url: 'https://www.youtube.com/watch?v=abc' },
    mode: 'summary',
    language: 'zh',
    useCache: true,
    notePath: 'Videos/A video.md',
  });
  assert.equal((await jobs.waitFor(job.id))?.state, 'error');

  jobs.retryWithTranscript(job.id, '  the words of the video  ');
  const done = await jobs.waitFor(job.id);

  assert.equal(done?.id, job.id);
  assert.equal(done?.state, 'success');
  assert.equal(done?.notePath, 'Videos/A video.md');
  assert.equal(jobs.getAll().length, 1);
  assert.deepEqual(inputs[1], {
    url: undefined,
    localFile: undefined,
    localFiles: undefined,
    sourceUrl: 'https://www.youtube.com/watch?v=abc',
    transcript: 'the words of the video',
    useCache: false,
  });
});
