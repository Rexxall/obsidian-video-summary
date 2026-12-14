import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { VideoSummaryAPI } from '../api/VideoSummaryAPI';
import { RetryUtils } from '../utils/RetryUtils';
import { setInterfaceLanguage } from '../utils/i18n';
import type { ProcessingMode } from '../types';

/**
 * Answers from the backend: refusals (HTTP 400/422 with a reason code, backend/README.md
 * "Calling the webhook directly") and 200 arrays where one step failed beside a result.
 */

const originalTransport = VideoSummaryAPI.transport;
afterEach(() => {
  VideoSummaryAPI.transport = originalTransport;
  setInterfaceLanguage('zh');
});

function answer(status: number, body: unknown) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  VideoSummaryAPI.transport = async () => ({
    status,
    text,
    headers: {},
    json: null,
    arrayBuffer: new ArrayBuffer(0),
  });
}

function createApi() {
  const adapter = {
    exists: async () => false,
    mkdir: async () => undefined,
    read: async () => '',
    write: async () => undefined,
    remove: async () => undefined,
  };
  const vault = { configDir: '.obsidian', adapter };
  const api = new VideoSummaryAPI(
    'https://example.invalid/webhook',
    vault as never,
    '.obsidian/plugins/video-summary/data',
  );
  const notices: string[] = [];
  api.onNotice((message) => notices.push(message));
  return { api, notices };
}

const youtube = { url: 'https://www.youtube.com/watch?v=abc123' };

async function failure(
  api: VideoSummaryAPI,
  mode: ProcessingMode = 'summary',
  input = youtube,
): Promise<string> {
  try {
    await api.processVideoSimple(input, mode, 'zh', false);
  } catch (error) {
    return (error as Error).message;
  }
  assert.fail('the request should have failed');
}

/** What every refusal message must hold: no raw HTTP snippet, stable when formatted again. */
function assertPlain(api: VideoSummaryAPI, message: string) {
  assert.doesNotMatch(message, /HTTP 4\d\d|响应片段/);
  assert.equal(api.formatUserFacingError(new Error(message)), message);
  assert.equal(RetryUtils.shouldRetry(new Error(message)), false);
}

async function inEachLanguage(
  run: () => Promise<string>,
): Promise<{ zh: string; en: string; ja: string }> {
  setInterfaceLanguage('zh');
  const zh = await run();
  setInterfaceLanguage('en');
  const en = await run();
  setInterfaceLanguage('ja');
  const ja = await run();
  setInterfaceLanguage('zh');
  return { zh, en, ja };
}

// ---- Refusals: before this change each of these read "HTTP 422 。响应片段: {…}". ----

void test('unsupported_link names the site, or asks for a video page when the site is known', async () => {
  const { api } = createApi();
  answer(422, {
    ok: false,
    code: 'unsupported_link',
    error: 'Video URL hostname is not allowed: example.com',
    host: 'example.com',
  });
  const site = await inEachLanguage(() => failure(api));
  assert.match(site.zh, /example\.com/);
  assert.match(site.zh, /不支持/);
  assert.match(site.en, /example\.com.*not supported/);
  assert.match(site.ja, /example\.com.*対応していません/);
  for (const message of Object.values(site)) assertPlain(api, message);

  answer(422, {
    ok: false,
    code: 'unsupported_link',
    error: 'Bilibili URL must point to one video',
    host: 'space.bilibili.com',
    platform: 'bilibili',
  });
  const page = await inEachLanguage(() => failure(api));
  assert.match(page.zh, /B 站.*单条视频/);
  assert.match(page.en, /Bilibili link.*one video/);
  assert.match(page.ja, /bilibili.*動画 1 本のページ/);
  for (const message of Object.values(page)) assertPlain(api, message);

  answer(422, {
    ok: false,
    code: 'unsupported_link',
    error: 'X URL must point to one post (/status/<id>)',
    host: 'x.com',
    platform: 'x',
  });
  assert.match(await failure(api), /\/status\//);
});

void test('invalid_link says what is wrong with the link', async () => {
  const { api } = createApi();
  answer(400, {
    ok: false,
    code: 'invalid_link',
    error: 'Video URL must use HTTPS without credentials or a custom port',
    host: 'www.youtube.com',
  });
  const said = await inEachLanguage(() => failure(api));
  assert.match(said.zh, /https:\/\/.*端口/);
  assert.match(said.en, /https:\/\/.*port/);
  assert.match(said.ja, /https:\/\/.*ポート番号/);
  for (const message of Object.values(said)) assertPlain(api, message);
});

void test('short_link_failed asks for the full link from the address bar', async () => {
  const { api } = createApi();
  answer(422, {
    ok: false,
    code: 'short_link_failed',
    error: 'Short link did not reach a video page',
    host: 'b23.tv',
  });
  const said = await inEachLanguage(() =>
    failure(api, 'summary', { url: 'https://b23.tv/AbC123' }),
  );
  assert.match(said.zh, /短链.*地址栏/);
  assert.match(said.en, /short link.*address bar/);
  assert.match(said.ja, /短縮リンク.*アドレスバー/);
  for (const message of Object.values(said)) assertPlain(api, message);
});

void test('needs_cookies points to the sign-in the plugin or extension has for that platform', async () => {
  const { api } = createApi();
  const wall = (platform: string) =>
    answer(422, {
      ok: false,
      code: 'needs_cookies',
      error: `ERROR: [${platform}] 1: Fresh cookies (not necessarily logged in) are needed`,
      platform,
    });

  wall('bilibili');
  const bilibili = await inEachLanguage(() => failure(api));
  assert.match(bilibili.zh, /哔哩哔哩登录.*扫码登录/);
  assert.match(bilibili.en, /Scan to log in/);
  assert.match(bilibili.ja, /Scan to log in/);
  for (const message of Object.values(bilibili)) assertPlain(api, message);

  wall('douyin');
  const douyin = await inEachLanguage(() => failure(api));
  assert.match(douyin.zh, /抖音登录 · 同步/);
  assert.match(douyin.en, /Douyin sign-in · Sync/);
  assert.match(douyin.ja, /Douyin ログイン.*同期/);
  for (const message of Object.values(douyin)) assertPlain(api, message);

  wall('x');
  const x = await inEachLanguage(() => failure(api));
  assert.match(x.zh, /X 登录 · 同步/);
  assert.match(x.en, /X sign-in · Sync/);
  assert.match(x.ja, /X ログイン.*同期/);

  // No sign-in entry exists for these: the cookies folder in settings is the way, and nothing
  // pretends there is a sync button.
  for (const platform of ['youtube', 'tiktok', 'xiaohongshu']) {
    wall(platform);
    const said = await inEachLanguage(() => failure(api));
    assert.match(said.zh, new RegExp(`${platform}_cookies\\.txt.*Cookies 管理`));
    assert.match(said.en, new RegExp(`${platform}_cookies\\.txt`));
    assert.match(said.ja, new RegExp(`${platform}_cookies\\.txt`));
    for (const message of Object.values(said)) {
      assert.doesNotMatch(message, /登录 · 同步|sign-in · Sync|「同期」|扫码登录|Scan to log in/);
      assertPlain(api, message);
    }
  }
});

void test('missing_input says there was neither a link nor a transcript', async () => {
  const { api } = createApi();
  answer(400, {
    ok: false,
    code: 'missing_input',
    error: 'Send link, provided_transcript, local_file or output',
  });
  const said = await inEachLanguage(() => failure(api));
  assert.match(said.zh, /链接.*文稿/);
  assert.match(said.en, /link.*transcript/);
  assert.match(said.ja, /リンク.*文字起こし/);
  for (const message of Object.values(said)) assertPlain(api, message);
});

void test('an unknown reason code shows the backend error text, not an HTTP snippet', async () => {
  const { api } = createApi();
  answer(422, { ok: false, code: 'something_new', error: 'The backend says no for a new reason' });
  assert.equal(await failure(api), 'The backend says no for a new reason');

  // The old text-matched hints still apply to that text, and only once.
  answer(422, {
    ok: false,
    code: 'something_new',
    error: 'X URL must point to one post (/status/<id>)',
  });
  const message = await failure(api);
  assert.match(message, /这个 X 链接不是一条帖子/);
  assert.equal(message.match(/X 链接/g)?.length, 1);
});

// Unchanged before and after: a 4xx the plugin cannot read keeps today's message word for word.
void test('a 4xx without a readable reason code reads exactly as before', async () => {
  const { api } = createApi();
  answer(422, '<html>Unprocessable</html>');
  assert.equal(await failure(api), 'HTTP 422 。响应片段: <html>Unprocessable</html>');

  answer(422, { message: 'Workflow could not be started' });
  assert.equal(
    await failure(api),
    'HTTP 422 。响应片段: {"message":"Workflow could not be started"}',
  );

  answer(400, { ok: false, error: 'no code here' });
  assert.equal(await failure(api), 'HTTP 400 。响应片段: {"ok":false,"error":"no code here"}');

  // ok is not false: not a refusal.
  answer(422, { ok: true, code: 'unsupported_link', error: 'x' });
  assert.match(await failure(api), /^HTTP 422 。响应片段: /);
});

// ---- A step that failed beside a result (HTTP 200 array) ----

const summaryItem = {
  summary: 'A short summary',
  note: '> [!summary] Summary\n> Body',
  video_transcript: '[00:00] hello',
  video_title: 'From the model',
};

void test('a summary with one failed side step is kept, and the failure becomes a notice', async () => {
  const { api, notices } = createApi();
  // Before this change this request failed with the side step's error.
  answer(200, [
    summaryItem,
    {
      error: 'ERROR: [Douyin] 1: Fresh cookies (not necessarily logged in) are needed',
      error_code: 'needs_cookies',
      error_platform: 'douyin',
      video_transcript: '',
    },
  ]);
  const result = await api.processVideoSimple(youtube, 'summary', 'zh', false);
  assert.equal(result.summary, 'A short summary');
  assert.equal(result.video_title, 'From the model');
  assert.equal(notices.length, 1);
  assert.match(notices[0], /总结拿到了/);
  assert.match(notices[0], /抖音登录 · 同步/);

  // Transcript-only: a transcript is what the mode needs, so it counts.
  answer(200, [
    { video_transcript: '[00:00] hello' },
    { error: 'ERROR: [youtube] abc123: Video unavailable', link: youtube.url },
  ]);
  const transcript = await api.processVideoSimple(youtube, 'transcript-only', 'zh', false);
  assert.equal(transcript.video_transcript, '[00:00] hello');
  assert.equal(notices.length, 2);
  assert.match(notices[1], /文稿拿到了.*Video unavailable/);
});

// Unchanged: with nothing usable, the error item still fails the request with its own text.
void test('an answer with only errors fails exactly as before', async () => {
  const { api, notices } = createApi();
  const raw = 'ERROR: [youtube] abc123: Video unavailable';
  answer(200, [{ error: raw, video_transcript: '' }]);
  assert.equal(await failure(api), api.formatUserFacingError(new Error(raw)));

  // Video details next to the error are not a result.
  answer(200, [
    { video_title: 'A title', video_author: 'An author', link: youtube.url },
    { error: raw, video_transcript: '' },
  ]);
  assert.equal(await failure(api), raw);

  // A summary that is the workflow's own error message is not a result.
  answer(200, [
    { summary: 'Error: 模型多次调用失败', video_transcript: '[00:00] hello' },
    { error: raw, video_transcript: '' },
  ]);
  assert.equal(await failure(api), raw);

  // A summary job that only got a transcript has not got what it needs.
  answer(200, [{ video_transcript: '[00:00] hello' }, { error: raw }]);
  assert.equal(await failure(api), raw);

  // A result carried by the failing item itself does not count.
  answer(200, [{ ...summaryItem, error: raw }]);
  assert.equal(await failure(api), raw);

  // One object (not an array) with an error is not a partial answer.
  answer(200, { ...summaryItem, error: raw });
  assert.equal(await failure(api), raw);
  assert.equal(notices.length, 0);
});

// The old backend (parent commit 5aa3093): its error items, alone or beside video details, still
// fail; its video-details error beside a summary no longer sinks the summary.
void test('old backend answers: real failures still fail, a summary with a details error is kept', async () => {
  const parent = JSON.parse(
    readFileSync(
      join(process.cwd(), 'tests/fixtures/backend-responses/parent-5aa3093.json'),
      'utf8',
    ),
  ) as {
    parsedMetadata: Record<string, Record<string, string>>;
    errorItems: Record<string, Record<string, string>>;
  };
  const details = parent.parsedMetadata['https://www.youtube.com/watch?v=abc123&t=5'];
  const { api, notices } = createApi();

  for (const [name, item] of Object.entries(parent.errorItems)) {
    for (const mode of ['summary', 'transcript-only'] as const) {
      answer(200, [details, item]);
      assert.equal(
        await failure(api, mode),
        api.formatUserFacingError(new Error(item.error)),
        `${name} in ${mode}`,
      );
      answer(200, [item]);
      assert.equal(
        await failure(api, mode),
        api.formatUserFacingError(new Error(item.error)),
        `${name} alone in ${mode}`,
      );
    }
  }
  assert.equal(notices.length, 0);

  // Code: Parse Metadata's own error shape when yt-dlp printed no title.
  answer(200, [summaryItem, { error: '无法读取视频元数据', link: details.link }]);
  const result = await api.processVideoSimple(youtube, 'summary', 'zh', false);
  assert.equal(result.summary, 'A short summary');
  assert.equal(notices.length, 1);
  assert.match(notices[0], /无法读取视频元数据/);

  // Old backend, no partial failure: unchanged.
  answer(200, [summaryItem, details]);
  const whole = await api.processVideoSimple(youtube, 'summary', 'zh', false);
  assert.equal(whole.video_author, 'An author');
  assert.equal(notices.length, 1);
});

void test('a result with a failed side step is not cached, so the next run asks the backend again', async () => {
  const files = new Map<string, string>();
  const adapter = {
    exists: async (path: string) => files.has(path),
    mkdir: async () => undefined,
    read: async (path: string) => files.get(path) ?? '',
    write: async (path: string, value: string) => void files.set(path, value),
    remove: async (path: string) => void files.delete(path),
  };
  const api = new VideoSummaryAPI(
    'https://example.invalid/webhook',
    { configDir: '.obsidian', adapter } as never,
    '.obsidian/plugins/video-summary/data',
  );
  let requests = 0;
  const replies: unknown[] = [
    [summaryItem, { error: '无法读取视频元数据' }],
    [summaryItem, { video_title: 'A title', video_author: 'An author' }],
  ];
  VideoSummaryAPI.transport = async () => ({
    status: 200,
    text: JSON.stringify(replies[Math.min(requests++, replies.length - 1)]),
    headers: {},
    json: null,
    arrayBuffer: new ArrayBuffer(0),
  });
  await api.processVideo('note', youtube, 'summary', 'zh', true);
  const second = await api.processVideo('note', youtube, 'summary', 'zh', true);
  assert.equal(requests, 2);
  assert.equal(second.video_author, 'An author');
  await api.processVideo('note', youtube, 'summary', 'zh', true);
  assert.equal(requests, 2);
});
