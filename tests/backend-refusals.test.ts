import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { VideoSummaryAPI } from '../src/api/VideoSummaryAPI';
import { mergedTranscriptPart } from '../src/core/MergedTranscript';
import { RetryUtils } from '../src/utils/RetryUtils';
import { setInterfaceLanguage } from '../src/utils/i18n';
import type { ProcessingMode } from '../src/types';

/**
 * Answers from the backend: refusals (HTTP 400/422 with a reason code, backend/README.md
 * "Calling the webhook directly") and 200 arrays where one step failed beside a result.
 * "Before:" notes say what main (eb98d99) did, or f3f1d97 where that is named.
 */

const originalTransport = VideoSummaryAPI.transport;
afterEach(() => {
  VideoSummaryAPI.transport = originalTransport;
  setInterfaceLanguage('zh');
});

let posts = 0;
function answer(status: number, body: unknown) {
  answerEach([[status, body]]);
}
/** Answers in turn; the last one repeats. Counts every request in `posts`. */
function answerEach(replies: Array<[number, unknown]>) {
  posts = 0;
  VideoSummaryAPI.transport = async () => {
    const [status, body] = replies[Math.min(posts, replies.length - 1)];
    posts += 1;
    return {
      status,
      text: typeof body === 'string' ? body : JSON.stringify(body),
      headers: {},
      json: null,
      arrayBuffer: new ArrayBuffer(0),
    };
  };
}

function memoryAdapter() {
  const files = new Map<string, string>();
  return {
    exists: async (path: string) => files.has(path),
    mkdir: async () => undefined,
    read: async (path: string) => files.get(path) ?? '',
    write: async (path: string, value: string) => void files.set(path, value),
    remove: async (path: string) => void files.delete(path),
  };
}

function createApi(secret = '') {
  const api = new VideoSummaryAPI(
    'https://example.invalid/webhook',
    { configDir: '.obsidian', adapter: memoryAdapter() } as never,
    '.obsidian/plugins/video-summary/data',
    undefined,
    secret ? { headerName: 'X-Video-Summary-Token', secret } : undefined,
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

// ---- Refusals. Before: each of these read "HTTP 422 。响应片段: {…}". ----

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

// Review item 5. Before (f3f1d97): both were posted twice, because the message held "timeout".
void test('a refusal is never retried, whatever words its message holds', async () => {
  const { api } = createApi();
  const run = () =>
    RetryUtils.withSmartRetry(
      () => api.processVideo('note', youtube, 'summary', 'zh', false),
      1,
      0,
    );

  answer(422, {
    ok: false,
    code: 'unsupported_link',
    error: 'Video URL hostname is not allowed: timeout.example',
    host: 'timeout.example',
  });
  await assert.rejects(run(), /timeout\.example/);
  assert.equal(posts, 1);

  answer(422, { ok: false, code: 'something_new', error: 'upstream timeout' });
  await assert.rejects(run(), /upstream timeout/);
  assert.equal(posts, 1);

  // A passing problem is still retried, as before.
  answer(503, 'Service Unavailable');
  await assert.rejects(run());
  assert.equal(posts, 2);
});

// Review item 3. Before (f3f1d97): the secret was shown in the first two.
void test('host and platform values cannot carry the webhook secret into a message', async () => {
  const { api } = createApi('DemoSecret123');
  answer(422, {
    ok: false,
    code: 'unsupported_link',
    error: 'denied',
    host: 'DemoSecret123.example',
  });
  assert.doesNotMatch(await failure(api), /demosecret123/i);

  answer(422, { ok: false, code: 'needs_cookies', error: 'denied', platform: 'DemoSecret123' });
  const wall = await failure(api);
  assert.doesNotMatch(wall, /demosecret123/i);
  assert.match(wall, /这个网站要登录/);

  // A host that is not a host name is left out.
  answer(422, { ok: false, code: 'unsupported_link', error: 'denied', host: 'a b/<c>' });
  assert.doesNotMatch(await failure(api), /a b|<c>/);
});

// ---- A side step that failed beside a result (HTTP 200 array) ----

const summaryItem = {
  summary: 'A short summary',
  note: '> [!summary] Summary\n> Body',
  video_transcript: '[00:00] hello',
  video_title: 'From the model',
};
/** Code: Parse Metadata's error when yt-dlp printed no title and no stderr, after Set: Metadata. */
const detailsFailure = {
  error: '无法读取视频元数据',
  link: youtube.url,
  video_title: '',
  video_author: '',
  video_duration: '',
};

void test('a summary or transcript beside the video-details failure is kept, with a notice', async () => {
  const { api, notices } = createApi();
  // Before: this request failed with "无法读取视频元数据".
  answer(200, [summaryItem, detailsFailure]);
  const result = await api.processVideoSimple(youtube, 'summary', 'zh', false);
  assert.equal(result.summary, 'A short summary');
  // The failed item's empty fields do not overwrite the summary's.
  assert.equal(result.video_title, 'From the model');
  assert.equal(notices.length, 1);
  assert.match(notices[0], /总结拿到了.*视频的信息/);

  // The shape without Set: Metadata's empty fields counts too.
  answer(200, [{ video_transcript: '[00:00] hello' }, { error: '无法读取视频元数据', link: '' }]);
  const transcript = await api.processVideoSimple(youtube, 'transcript-only', 'zh', false);
  assert.equal(transcript.video_transcript, '[00:00] hello');
  assert.equal(notices.length, 2);
  assert.match(notices[1], /文稿拿到了/);
});

// Review items 1 and 4. Before (f3f1d97) the first, fifth and sixth were written as successes.
void test('any error not known to be the video-details step fails the request as before', async () => {
  const { api, notices } = createApi();
  const unavailable = 'ERROR: [youtube] abc123: Video unavailable';
  const cases: Array<[string, unknown[], ProcessingMode]> = [
    [
      'download failure beside an old note',
      [{ note: '上次的总结' }, { error: unavailable, video_transcript: '' }],
      'summary',
    ],
    [
      'two content items',
      [
        { summary: 'Error: model failed', note: '旧总结' },
        { summary: '新总结' },
        { error: '无法读取视频元数据', link: youtube.url },
      ],
      'summary',
    ],
    ['only an error', [{ error: unavailable, video_transcript: '' }], 'summary'],
    [
      'video details beside an error',
      [{ video_title: 'A title', link: youtube.url }, { error: unavailable }],
      'summary',
    ],
    [
      'a login wall from a newer backend (details or download, cannot tell)',
      [
        summaryItem,
        {
          error: 'ERROR: [Douyin] 1: Fresh cookies (not necessarily logged in) are needed',
          error_code: 'needs_cookies',
          error_platform: 'douyin',
          video_transcript: '',
        },
      ],
      'summary',
    ],
    [
      'an error item that also carries fields',
      [
        { summary: '完整摘要' },
        { error: '封面获取失败', video_author: '作者', video_transcript: '[00:00] 完整文稿' },
      ],
      'summary',
    ],
    [
      'the details step with yt-dlp stderr as its message',
      [summaryItem, { error: 'WARNING: something', link: youtube.url }],
      'summary',
    ],
    [
      'the details message on an item with a transcript field',
      [summaryItem, { ...detailsFailure, video_transcript: '' }],
      'summary',
    ],
    [
      'a workflow error summary beside the details failure',
      [{ summary: 'Error: 模型多次调用失败', video_transcript: '[00:00] hello' }, detailsFailure],
      'summary',
    ],
    [
      'a summary job that only got a transcript',
      [{ video_transcript: '[00:00] hello' }, detailsFailure],
      'summary',
    ],
    [
      'video details only, in transcript-only',
      [{ video_title: 'A title' }, detailsFailure],
      'transcript-only',
    ],
    ['the result inside the failing item', [{ ...summaryItem, error: unavailable }], 'summary'],
  ];
  for (const [name, reply, mode] of cases) {
    answer(200, reply);
    await assert.rejects(api.processVideoSimple(youtube, mode, 'zh', false), Error, name);
  }
  // One object (not an array) with an error is not a partial answer.
  answer(200, { ...summaryItem, error: unavailable });
  assert.equal(await failure(api), unavailable);
  assert.equal(notices.length, 0);
});

// Review item 2. Before: a wrapped summary beside a download failure was a silent success,
// cached, so the second run sent nothing.
void test('wrapped items: errors still fail, the details failure still gives a notice, nothing is cached', async () => {
  for (const key of ['data', 'result', 'output', 'response']) {
    const { api, notices } = createApi();
    answer(200, [{ [key]: { summary: '摘要' } }, { error: 'Video unavailable' }]);
    await assert.rejects(
      api.processVideo('note', youtube, 'summary', 'zh', true),
      /Video unavailable/,
      key,
    );
    await assert.rejects(api.processVideo('note', youtube, 'summary', 'zh', true), Error, key);
    assert.equal(posts, 2, key);

    answer(200, [{ [key]: { summary: '摘要' } }, detailsFailure]);
    assert.equal((await api.processVideo('note', youtube, 'summary', 'zh', true)).summary, '摘要');
    await api.processVideo('note', youtube, 'summary', 'zh', true);
    assert.equal(posts, 2, key);
    assert.equal(notices.length, 2, key);

    // An error inside the wrapper fails, as it always did.
    answer(200, [{ [key]: { summary: '摘要', error: 'inner' } }]);
    await assert.rejects(api.processVideo('note', youtube, 'summary', 'zh', false), /inner/);
  }
});

// The old backend (parent commit 5aa3093): its error items, alone, beside video details or
// beside a summary, fail exactly as before.
void test('old backend answers: real failures still fail, a summary with the details error is kept', async () => {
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
      for (const reply of [[details, item], [item], [summaryItem, item]]) {
        answer(200, reply);
        assert.equal(
          await failure(api, mode),
          api.formatUserFacingError(new Error(item.error)),
          `${name} in ${mode}`,
        );
      }
    }
  }
  assert.equal(notices.length, 0);

  answer(200, [summaryItem, details, detailsFailure]);
  const result = await api.processVideoSimple(youtube, 'summary', 'zh', false);
  assert.equal(result.summary, 'A short summary');
  assert.equal(notices.length, 1);

  // Old backend, no failure: unchanged.
  answer(200, [summaryItem, details]);
  const whole = await api.processVideoSimple(youtube, 'summary', 'zh', false);
  assert.equal(whole.video_author, 'An author');
  assert.equal(notices.length, 1);
});

// Review item 6. Before (f3f1d97): the third run returned the old cached summary without asking.
void test('a details failure drops the older cached result, and each run sends one request', async () => {
  const { api } = createApi();
  answerEach([
    [200, [{ ...summaryItem, summary: 'Old summary' }]],
    [200, [{ ...summaryItem, summary: 'New summary' }, detailsFailure]],
    [200, [{ ...summaryItem, summary: 'Newest summary' }]],
  ]);
  assert.equal(
    (await api.processVideo('note', youtube, 'summary', 'zh', true)).summary,
    'Old summary',
  );
  assert.equal(
    (await api.processVideo('note', youtube, 'summary', 'zh', false)).summary,
    'New summary',
  );
  assert.equal(posts, 2);
  assert.equal(
    (await api.processVideo('note', youtube, 'summary', 'zh', true)).summary,
    'Newest summary',
  );
  assert.equal(posts, 3);
  // The full result is cached again.
  await api.processVideo('note', youtube, 'summary', 'zh', true);
  assert.equal(posts, 3);
});

// Review item 4, the merged summary of several files. Before: a file without transcript text
// was skipped (main.ts), so the summary was written from the others.
void test('a file without transcript text stops a merged summary', () => {
  assert.match(
    mergedTranscriptPart('a.mp4', { video_transcript: '[00:00] one' }, 0, 2),
    /FILE START: a\.mp4 ===\n\[00:00\] one/,
  );
  const segmentsOnly = {
    video_segments: [{ id: 's1', start: 0, end: 1, text: '第一份文稿', source: 'transcript' }],
  } as never;
  assert.throws(() => mergedTranscriptPart('a.mp4', segmentsOnly, 0, 2), /1\/2.*a\.mp4/);
  assert.throws(() => mergedTranscriptPart('b.mp4', { video_transcript: ' ' }, 1, 2), /2\/2/);
});

// Review item 7.
void test('the connection test explains a refusal; other failures read exactly as before', async () => {
  const { api } = createApi();
  answer(422, {
    ok: false,
    code: 'missing_input',
    error: 'Send link, provided_transcript, local_file or output',
  });
  setInterfaceLanguage('zh');
  const zh = await api.testConnection();
  setInterfaceLanguage('en');
  const en = await api.testConnection();
  setInterfaceLanguage('ja');
  const ja = await api.testConnection();
  setInterfaceLanguage('zh');
  // Before: error "HTTP 422 。响应片段: {…}" and the raw body as bodySnippet.
  assert.match(zh.error || '', /测试分支.*重新导入或更新/);
  assert.match(en.error || '', /test branch.*import or update/);
  assert.match(ja.error || '', /テスト用の分岐.*読み込み直す/);
  for (const result of [zh, en, ja]) {
    assert.equal(result.success, false);
    assert.equal(result.status, 422);
    assert.equal(result.bodySnippet, undefined);
    assert.doesNotMatch(result.error || '', /响应片段|HTTP 422/);
  }

  answer(422, { ok: false, code: 'unsupported_link', error: 'no', host: 'example.com' });
  assert.match((await api.testConnection()).error || '', /不支持 example\.com/);

  // Unchanged: an old backend's 4xx.
  answer(422, '<html>Unprocessable</html>');
  const old = await api.testConnection();
  assert.equal(old.success, false);
  assert.equal(old.status, 422);
  assert.equal(old.error, 'HTTP 422 。响应片段: <html>Unprocessable</html>');
  assert.equal(old.bodySnippet, '<html>Unprocessable</html>');
  assert.equal(
    old.hint,
    '打开 Obsidian 设置里的调试模式，然后查看 n8n Execution 日志定位失败节点。',
  );
});
