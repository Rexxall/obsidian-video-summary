import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const dir = new URL('../browser-extension/', import.meta.url);

function loadBackground({
  sync = {},
  local = {},
  fetchImpl,
  cookies,
  executeScript,
  tabs,
  openPopup,
  timers,
} = {}) {
  const listeners = {};
  const area = (store) => ({
    get: async (keys) =>
      Object.fromEntries(
        (Array.isArray(keys) ? keys : [keys]).filter((k) => k in store).map((k) => [k, store[k]]),
      ),
    set: async (value) => Object.assign(store, value),
    remove: async (keys) => {
      for (const k of [].concat(keys)) delete store[k];
    },
  });
  const event = (name) => ({
    addListener: (fn) => {
      listeners[name] = fn;
    },
  });
  const context = {
    console,
    URL,
    fetch: fetchImpl,
    setTimeout: timers ? (fn) => timers.push(fn) : setTimeout,
    chrome: {
      storage: { sync: area(sync), local: area(local) },
      runtime: {
        onMessage: event('message'),
        onInstalled: event('installed'),
        onStartup: event('startup'),
      },
      commands: { onCommand: event('command') },
      contextMenus: {
        create() {},
        removeAll(cb) {
          cb?.();
        },
        onClicked: event('menu'),
      },
      tabs: tabs || { query: async () => [], create: async () => ({}), update: async () => ({}) },
      action: { openPopup: openPopup || (async () => {}) },
      scripting: { executeScript: executeScript || (async () => []) },
      ...(cookies ? { cookies: { getAll: async () => cookies } } : {}),
    },
  };
  context.self = context;
  context.importScripts = (...files) => {
    for (const file of files) vm.runInContext(readFileSync(new URL(file, dir), 'utf8'), context);
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('background.js', dir), 'utf8'), context);
  const send = (message) => new Promise((resolve) => listeners.message(message, {}, resolve));
  return { send, sync, local, context, listeners };
}

test('extension shared bundle detects supported platforms', () => {
  const context = { console, URL };
  context.self = context;
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('vendor/shared.global.js', dir), 'utf8'), context);
  assert.equal(
    context.VideoSummaryShared.detectPlatform('https://www.youtube.com/watch?v=abc'),
    'youtube',
  );
  assert.equal(context.VideoSummaryShared.isVideoUrl('https://example.com/article'), false);
});

test('an Obsidian REST token saved by older versions moves out of synced storage', async () => {
  const { send, sync, local } = loadBackground({
    sync: { vaultName: 'V', obsidianRestToken: 'secret-token' },
  });
  const state = await send({ type: 'GET_STATE' });
  assert.equal(state.settings.obsidianRestToken, 'secret-token');
  assert.equal(local.obsidianRestToken, 'secret-token');
  assert.ok(!('obsidianRestToken' in sync));
});

test('saving settings keeps the token local', async () => {
  const { send, sync, local } = loadBackground();
  await send({ type: 'SAVE_SETTINGS', settings: { vaultName: 'V', obsidianRestToken: 't2' } });
  assert.ok(!('obsidianRestToken' in sync));
  assert.equal(local.obsidianRestToken, 't2');
  assert.equal(sync.vaultName, 'V');
});

test('REST notes in a subfolder keep their slashes in the URL', async () => {
  const urls = [];
  const fetchImpl = async (url, init) => {
    urls.push(String(url));
    if (init?.method === 'GET') return { ok: false, status: 404, text: async () => '' };
    return { ok: true, status: 204, text: async () => '' };
  };
  const { send } = loadBackground({
    sync: { vaultName: 'V', folder: 'Videos/Inbox' },
    local: { obsidianRestToken: 't' },
    fetchImpl,
  });
  await send({
    type: 'TRANSFER_ITEMS',
    operation: 'create-pending-rest',
    items: [{ url: 'https://www.youtube.com/watch?v=abc', title: 'A talk?' }],
  });
  assert.equal(urls.length, 2);
  assert.match(urls[1], /\/vault\/Videos\/Inbox\/A%20talk_\.md$/);
});

test('a REST note never replaces a note of the same name', async () => {
  // Re-review 2026-12-11: PUT replaced the person's own Media/Talk.md (2.17.0 did the same).
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(`${init.method} ${decodeURIComponent(String(url).split('/vault/')[1])}`);
    if (init.method === 'GET') {
      const taken = String(url).endsWith('/Talk.md');
      return { ok: taken, status: taken ? 200 : 404, text: async () => '' };
    }
    return { ok: true, status: 204, text: async () => '' };
  };
  const { send } = loadBackground({
    sync: { vaultName: 'V', folder: 'Media' },
    local: { obsidianRestToken: 't' },
    fetchImpl,
  });
  await send({
    type: 'TRANSFER_ITEMS',
    operation: 'create-pending-rest',
    items: [{ url: 'https://www.youtube.com/watch?v=abc', title: 'Talk' }],
  });
  assert.equal(
    calls.join(' | '),
    'GET Media/Talk.md | GET Media/Talk (2).md | PUT Media/Talk (2).md',
  );
});

const TOKEN = 'c'.repeat(48);

test('the backend connection code sets address and token, and the token stays local', async () => {
  const { send, sync, local } = loadBackground();
  const context = { console, URL, URLSearchParams };
  context.self = context;
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('vendor/shared.global.js', dir), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('utils.js', dir), 'utf8'), context);
  const U = context.VideoCaptureUtils;
  const code = U.parseConnectionCode(
    `http://127.0.0.1:5690/webhook/obsidian-video-summary#token=${TOKEN}`,
  );
  assert.equal(code.url, 'http://127.0.0.1:5690/webhook/obsidian-video-summary');
  assert.equal(code.token, TOKEN);
  assert.equal(U.parseConnectionCode('http://127.0.0.1:5678/webhook/x#token=short'), null);

  await send({
    type: 'SAVE_SETTINGS',
    settings: { n8nWebhookUrl: code.url, n8nToken: code.token },
  });
  assert.equal(local.n8nToken, TOKEN);
  assert.ok(!('n8nToken' in sync));
  assert.equal(sync.n8nWebhookUrl, code.url);
});

test('syncing Bilibili login posts a cookies.txt to the backend with the token header', async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url: String(url), init });
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, cookies: 2 }) };
  };
  const { send } = loadBackground({
    sync: { n8nWebhookUrl: 'http://127.0.0.1:5690/webhook/obsidian-video-summary' },
    local: { n8nToken: TOKEN },
    fetchImpl,
    cookies: [
      {
        domain: '.bilibili.com',
        hostOnly: false,
        path: '/',
        secure: true,
        httpOnly: true,
        expirationDate: 1893456000.5,
        name: 'SESSDATA',
        value: 'fixture',
      },
      { domain: 'www.bilibili.com', hostOnly: true, path: '/', name: 'buvid3', value: 'v' },
    ],
  });
  const response = await send({ type: 'SYNC_COOKIES', platform: 'bilibili' });
  assert.equal(response.ok, true);
  assert.equal(response.result.count, 2);
  const [request] = requests;
  assert.equal(request.url, 'http://127.0.0.1:5690/webhook/obsidian-video-summary');
  assert.equal(request.init.headers['X-Video-Summary-Token'], TOKEN);
  const body = JSON.parse(request.init.body);
  assert.equal(body.name, 'save-cookies');
  assert.equal(body.metadata.platform, 'bilibili');
  assert.match(
    body.metadata.cookies,
    /^# Netscape HTTP Cookie File\n#HttpOnly_\.bilibili\.com\tTRUE\t\/\tTRUE\t1893456000\tSESSDATA\tfixture\nwww\.bilibili\.com\tFALSE\t\/\tFALSE\t0\tbuvid3\tv\n$/,
  );
});

test('syncing without a Bilibili login explains what to do', async () => {
  const { send } = loadBackground({
    local: { n8nToken: TOKEN },
    fetchImpl: async () => assert.fail('must not post'),
    cookies: [{ domain: '.bilibili.com', name: 'buvid3', value: 'v' }],
  });
  const response = await send({ type: 'SYNC_COOKIES', platform: 'bilibili' });
  assert.equal(response.ok, false);
  assert.match(response.error, /not signed in/);
});

function loadUtils() {
  const context = { console, URL, URLSearchParams };
  context.self = context;
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('vendor/shared.global.js', dir), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('utils.js', dir), 'utf8'), context);
  return context.VideoCaptureUtils;
}

const fixture = (name) =>
  readFileSync(new URL(`../tests/fixtures/lite/${name}`, import.meta.url), 'utf8');

test('YouTube json3 captions become timed passages, without scroll repeats', () => {
  const U = loadUtils();
  const lines = U.captionTranscriptFromJson3(fixture('captions-auto.json3')).split('\n');
  assert.deepEqual(lines, [
    "[00:01] we're no strangers to love you know the rules & so do I",
    "[00:25] a full commitment's what I'm thinking of",
  ]);
});

test('Japanese captions join without spaces and break at a sentence after 8 seconds', () => {
  const U = loadUtils();
  assert.equal(
    U.captionTranscriptFromJson3(fixture('captions-ja.json3')),
    '[00:00] こんにちは。\n[00:09] 今日は字幕の話をします。まず仕組みから。',
  );
  assert.equal(U.captionTranscriptFromJson3('not json'), '');
  assert.equal(U.captionTranscriptFromJson3('{"events":[]}'), '');
});

test('captions travel with the link: as a link parameter and as note frontmatter', async () => {
  const U = loadUtils();
  const { parse } = await import('yaml');
  const transcript = '[00:01] first line: with a colon\n[00:25] "quoted" # not a comment';
  const item = {
    title: 'Video',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    transcript,
    videoAuthor: 'Rick Astley',
    videoDuration: U.durationString(213),
    videoCover: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
  };
  assert.equal(U.durationString(213), '3:33');
  assert.equal(U.durationString(6980), '1:56:20');
  const uri = U.buildObsidianProcessUri('Vault', item, { defaultMode: 'summary' });
  assert.equal(new URL(uri).searchParams.get('transcript'), transcript);
  // “Send to the plugin” must ask it to process, not only to file the link.
  assert.equal(new URL(uri).searchParams.get('process'), '1');
  assert.equal(new URL(uri).searchParams.has('action'), false);
  const note = U.buildPendingNoteContent(item, { quickAction: 'create-pending-note' });
  const frontmatter = parse(note.split('---\n')[1]);
  assert.equal(frontmatter.provided_transcript, transcript);
  assert.equal(frontmatter.video_author, 'Rick Astley');
  assert.equal(frontmatter.video_duration, '3:33');
  assert.equal(new URL(uri).searchParams.get('duration'), '3:33');
  const plain = U.buildPendingNoteContent({ ...item, transcript: '' }, {});
  assert.equal(plain.includes('provided_transcript'), false);
});

/** Runs the page-side caption reader against a fake YouTube player. */
async function readWithPlayer(response, { loadedLang, signed = false, showing = null } = {}) {
  const source = readFileSync(new URL('background.js', dir), 'utf8');
  const start = source.indexOf('async function readPlayerCaptions');
  const end = source.indexOf('\nfunction youTubeVideoId');
  const entries = [];
  const calls = [];
  const fetched = [];
  // The track the viewer already has on; the player only fetches when the track changes.
  let current = showing || {};
  const player = {
    getPlayerResponse: () => response,
    getOption: () => current,
    loadModule: (name) => calls.push(['loadModule', name]),
    unloadModule: (name) => calls.push(['unloadModule', name]),
    setOption: (module, option, value) => {
      calls.push(['setOption', JSON.stringify(value)]);
      const changed = value.languageCode !== current.languageCode || value.kind !== current.kind;
      current = value;
      // The player fetches the chosen track, signed with a proof token or a signature.
      if (value.languageCode && changed) {
        const proof = signed ? 'signature=SIG' : 'pot=TOKEN';
        entries.push({
          name: `https://www.youtube.com/api/timedtext?v=vid00000001&lang=${loadedLang || value.languageCode}&${proof}&fmt=srv3`,
        });
      }
    },
  };
  const context = {
    URL,
    document: { querySelector: () => player },
    performance: { getEntriesByType: () => entries },
    setTimeout: (fn) => setTimeout(fn, 0),
    fetch: async (url) => {
      fetched.push(url);
      return { ok: true, text: async () => '{"events":[{"tStartMs":0,"segs":[{"utf8":"hi"}]}]}' };
    },
  };
  vm.createContext(context);
  vm.runInContext(`${source.slice(start, end)}; this.read = readPlayerCaptions;`, context);
  const result = await context.read('vid00000001');
  return { result, calls, fetched };
}

const track = (languageCode, kind) => ({
  languageCode,
  ...(kind ? { kind } : {}),
  baseUrl: `https://www.youtube.com/api/timedtext?lang=${languageCode}&exp=xpe`,
});

test('the caption reader picks the spoken language, not the viewer’s', async () => {
  const response = (tracks, audioTracks, defaultAudioTrackIndex = 0) => ({
    videoDetails: { videoId: 'vid00000001' },
    captions: {
      playerCaptionsTracklistRenderer: {
        captionTracks: tracks,
        audioTracks,
        defaultAudioTrackIndex,
      },
    },
  });
  // A written English track beats a Chinese translation the player recommends to a Chinese viewer.
  const en = await readWithPlayer(
    response([track('zh'), track('en'), track('en', 'asr')], [{ defaultCaptionTrackIndex: 0 }]),
  );
  assert.equal(en.result.lang, 'en');
  assert.equal(en.result.kind, '');
  // Dubbed: one automatic track per dub; the mark for the original audio decides.
  const dubbed = await readWithPlayer(
    response(
      [track('pl', 'asr'), track('ja', 'asr'), track('en', 'asr')],
      [{ defaultCaptionTrackIndex: 2 }, { defaultCaptionTrackIndex: 2 }],
      1,
    ),
  );
  assert.equal(dubbed.result.lang, 'en');
  assert.equal(dubbed.result.kind, 'asr');
  // Dubbed, with no caption mark (as YouTube serves K4tpvbkIkL4): the dubs' tracks come
  // first, so the language of the audio stream marked as default decides, not the first track.
  const unmarked = response(
    [track('ar', 'asr'), track('pl', 'asr'), track('en', 'asr')],
    [{ audioTrackId: 'ar.10' }, { audioTrackId: 'en-US.4' }, { audioTrackId: 'pl.10' }],
    0,
  );
  unmarked.streamingData = {
    adaptiveFormats: [
      { audioTrack: { id: 'ar.10', audioIsDefault: false } },
      { audioTrack: { id: 'en-US.4', audioIsDefault: true } },
    ],
  };
  const original = await readWithPlayer(unmarked);
  assert.equal(original.result.lang, 'en');
  // No automatic captions: the marked track.
  const marked = await readWithPlayer(
    response([track('de'), track('en')], [{ defaultCaptionTrackIndex: 1 }]),
  );
  assert.equal(marked.result.lang, 'en');
  const none = await readWithPlayer(response([], []));
  assert.deepEqual({ ...none.result }, { ok: false, reason: 'no-captions' });
});

test('the reader also takes signature-signed requests and refetches a track that was already on', async () => {
  const response = {
    videoDetails: { videoId: 'vid00000001' },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [track('en', 'asr')] } },
  };
  const showing = { languageCode: 'en', kind: 'asr' };
  const { result, calls } = await readWithPlayer(response, { signed: true, showing });
  assert.equal(result.ok, true);
  // The viewer’s captions are left on, as they were.
  assert.deepEqual(calls.at(-1), ['setOption', JSON.stringify(showing)]);
});

test('the reader asks the page’s player for the track, refetches it as json3 and switches captions off again', async () => {
  const { result, calls, fetched } = await readWithPlayer({
    videoDetails: { videoId: 'vid00000001' },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [track('ja', 'asr')] } },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls[0], ['loadModule', 'captions']);
  assert.deepEqual(calls.at(-1), ['unloadModule', 'captions']);
  const url = new URL(fetched[0]);
  assert.equal(url.searchParams.get('fmt'), 'json3');
  assert.equal(url.searchParams.get('pot'), 'TOKEN');
  assert.equal(url.searchParams.get('kind'), 'asr');
  // Another video's player response is never read.
  const other = await readWithPlayer({ videoDetails: { videoId: 'different01' } });
  assert.equal(other.result.reason, 'no-player');
});

test('the extension asks for site access only when a setting sends there', () => {
  const U = loadUtils();
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  // Installing asks for no access to every site; this computer is covered.
  assert.equal(
    manifest.host_permissions.some((p) => p.includes('*/*') && !/localhost|127\.0\.0\.1/.test(p)),
    false,
  );
  assert.equal(manifest.permissions.includes('tabs'), false);
  // Nothing is granted at install; even this computer is asked for when a setting needs it.
  assert.deepEqual(manifest.host_permissions, []);
  assert.equal(U.backendOriginPattern('http://127.0.0.1:5678/webhook/x'), 'http://127.0.0.1/*');
  assert.equal(U.backendOriginPattern('http://localhost:5678/webhook/x'), 'http://localhost/*');
  assert.deepEqual([...U.neededOrigins({ ...U.DEFAULT_SETTINGS })], []);
  const code = `vsb1.27183.${'a'.repeat(48)}`;
  const paired = U.neededOrigins({
    ...U.DEFAULT_SETTINGS,
    sendInBackground: true,
    obsidianBridge: code,
  });
  assert.deepEqual([...paired], ['http://127.0.0.1/*']);
  // A pairing code alone asks for nothing: the background route is off until it is switched on.
  assert.deepEqual([...U.neededOrigins({ ...U.DEFAULT_SETTINGS, obsidianBridge: code })], []);
  assert.equal(
    U.backendOriginPattern('https://n8n.example.org/webhook/x'),
    'https://n8n.example.org/*',
  );
  assert.equal(U.backendOriginPattern('not a url'), null);
});

test('Bilibili subtitles come from the signed player API, and a track longer than the video is fetched again', async () => {
  const source = readFileSync(new URL('background.js', dir), 'utf8');
  const start = source.indexOf('async function readBilibiliSubtitles');
  const end = source.indexOf('function bilibiliVideoId');
  const asked = [];
  let served = 0;
  let shots = 0;
  const cues = (n, last) =>
    Array.from({ length: n }, (_, i) => ({
      from: (i * last) / n,
      to: ((i + 1) * last) / n,
      content: `line ${i}`,
    }));
  const context = vm.createContext({
    URLSearchParams,
    location: { pathname: '/video/BV1Jgf6YvE8e/', search: '?p=2' },
    window: {
      __INITIAL_STATE__: {
        videoData: {
          bvid: 'BV1Jgf6YvE8e',
          pic: 'http://i0.hdslb.com/cover.jpg',
          owner: { name: 'up' },
          pages: [
            { page: 1, cid: 11, duration: 100 },
            { page: 2, cid: 22, duration: 300 },
          ],
        },
      },
    },
    fetch: async (url) => {
      asked.push(String(url));
      if (String(url).includes('/x/player/videoshot')) {
        shots += 1;
        // The first answer comes without its time index, as Bilibili's sometimes does.
        const index = shots === 1 ? [] : Array.from({ length: 301 }, (_, i) => i);
        return {
          json: async () => ({
            data: {
              image: [
                '//bimp.hdslb.com/videoshotpvhdboss/x-0001.jpg',
                '//bimp.hdslb.com/videoshotpvhdboss/x-0002.jpg',
                '//bimp.hdslb.com/videoshotpvhdboss/x-0003.jpg',
                '//bimp.hdslb.com/videoshotpvhdboss/x-0004.jpg',
              ],
              index,
              img_x_len: 10,
              img_y_len: 10,
              img_x_size: 480,
              img_y_size: 270,
            },
          }),
        };
      }
      if (String(url).includes('/x/player/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            code: 0,
            data: {
              login_mid: 1,
              subtitle: {
                subtitles: [
                  { lan: 'ai-en', ai_type: 1, subtitle_url: '//sub/translated.json' },
                  { lan: 'ai-zh', ai_type: 0, subtitle_url: '//sub/zh.json' },
                ],
              },
            },
          }),
        };
      }
      served += 1;
      // The first answer is another video's track, far longer than this part.
      return { json: async () => ({ body: served === 1 ? cues(5, 900) : cues(4, 298) }) };
    },
  });
  vm.runInContext(`${source.slice(start, end)}; this.read = readBilibiliSubtitles;`, context);
  const result = await context.read();
  assert.equal(result.ok, true);
  assert.equal(result.lang, 'ai-zh');
  assert.equal(result.kind, 'asr');
  assert.equal(result.lengthSeconds, 300);
  assert.equal(result.cover, 'https://i0.hdslb.com/cover.jpg');
  assert.equal(JSON.parse(result.json3).events.length, 4);
  assert.ok(asked.every((url) => !url.includes('/x/player/v2') || url.includes('/wbi/')));
  assert.ok(asked.some((url) => url.includes('cid=22')));
  assert.ok(asked.includes('https://sub/zh.json'));
  // Three frames at a quarter, a half and three quarters, after asking the sheets again.
  assert.equal(shots, 2);
  // The frames come from the script's own context: compared as JSON across the boundary.
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(result.frames.map((frame) => [frame.t, frame.u.slice(-8), frame.x, frame.y])),
    ),
    [
      [75, '0001.jpg', 4 * 480, 7 * 270],
      [150, '0002.jpg', 9 * 480, 4 * 270],
      [225, '0003.jpg', 4 * 480, 2 * 270],
    ],
  );
});

test('with a pairing code, a capture goes to the plugin in the background', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), token: init.headers['X-Video-Summary-Token'] });
    return { ok: true, status: 202, text: async () => '{"ok":true}' };
  };
  const code = `vsb1.27183.${'c'.repeat(48)}`;
  const { send } = loadBackground({
    sync: { vaultName: 'V', sendCaptions: false, sendInBackground: true },
    local: { obsidianBridge: code },
    fetchImpl,
  });
  const response = await send({
    type: 'TRANSFER_ITEMS',
    items: [{ url: 'https://www.youtube.com/watch?v=abc', title: 'A talk' }],
    operation: 'process-via-plugin',
  });
  assert.equal(response.results[0].status, 'success');
  assert.equal(response.results[0].background, true);
  assert.equal(calls[0].url, 'http://127.0.0.1:27183/video-summary/capture');
  assert.equal(calls[0].token, 'c'.repeat(48));
  assert.equal(calls[0].body.process, '1');
  assert.equal(calls[0].body.url, 'https://www.youtube.com/watch?v=abc');
});

test('full-size Bilibili frames travel only over the background channel, never in a link', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return { ok: true, status: 202, text: async () => '{"ok":true}' };
  };
  const { send } = loadBackground({
    sync: { vaultName: 'V', sendCaptions: true, sendInBackground: true },
    local: { obsidianBridge: `vsb1.27183.${'c'.repeat(48)}` },
    fetchImpl,
  });
  const stills = JSON.stringify([{ t: 120, d: '/9j/AAAA' }]);
  const item = {
    url: 'https://www.bilibili.com/video/BV19ixG64Eg2',
    title: 'A talk',
    transcript: '[00:01] hi',
    videoStills: stills,
  };
  await send({ type: 'TRANSFER_ITEMS', items: [item], operation: 'process-via-plugin' });
  assert.equal(calls[0].frame_images, stills);
  assert.doesNotMatch(loadUtils().buildObsidianProcessUri('V', item, {}), /frame_images|9j/);
});

test('when Obsidian does not answer, the capture falls back to the obsidian:// link', async () => {
  const fetchImpl = async () => {
    throw new TypeError('Failed to fetch');
  };
  const { send } = loadBackground({
    sync: { vaultName: 'V', sendCaptions: false, sendInBackground: true },
    local: { obsidianBridge: `vsb1.27183.${'c'.repeat(48)}` },
    fetchImpl,
  });
  const response = await send({
    type: 'TRANSFER_ITEMS',
    items: [{ url: 'https://www.youtube.com/watch?v=abc', title: 'A talk' }],
    operation: 'create-pending-note',
  });
  // The test browser has no tab to open the link from: reaching that step is the fallback.
  assert.notEqual(response.results[0].background, true);
  assert.match(response.results[0].error, /Go to a web page/);
});

test('a right-clicked thumbnail sends the video it links to, not the page', async () => {
  const { context } = loadBackground({
    executeScript: async () => [{ result: 'Steve Jobs at 27: How to Think Differently' }],
  });
  const home = { id: 1, url: 'https://www.youtube.com/?t=0' };
  const linked = await context.linkedVideoCapture(
    { linkUrl: 'https://www.youtube.com/watch?v=abcdefghijk&pp=xyz' },
    home,
  );
  assert.match(linked.url, /watch\?v=abcdefghijk/);
  assert.equal(linked.title, 'Steve Jobs at 27: How to Think Differently');
  assert.equal(linked.source, 'context-link');
  // A link to the page's own video, or to something that is not a video, leaves the page in charge.
  const watch = { id: 1, url: 'https://www.youtube.com/watch?v=abcdefghijk' };
  assert.equal(
    await context.linkedVideoCapture(
      { linkUrl: 'https://www.youtube.com/watch?v=abcdefghijk&t=5' },
      watch,
    ),
    null,
  );
  assert.equal(
    await context.linkedVideoCapture({ linkUrl: 'https://www.youtube.com/feed/history' }, home),
    null,
  );
  assert.equal(await context.linkedVideoCapture({}, home), null);
});

test('captions of a right-clicked video are read in a muted background tab that is closed after', async () => {
  const calls = [];
  const json3 = JSON.stringify({
    events: [{ tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'stay hungry' }] }],
  });
  const { context } = loadBackground({
    tabs: {
      create: async (spec) => (
        calls.push(['create', spec.url, spec.active]),
        { id: 9, url: spec.url }
      ),
      update: async (id, spec) => (calls.push(['update', id, spec.muted]), {}),
      get: async (id) => ({ id, status: 'complete' }),
      remove: async (id) => calls.push(['remove', id]),
      query: async () => [],
    },
    executeScript: async ({ target }) => [
      {
        result: {
          ok: true,
          json3,
          lang: 'en',
          kind: 'asr',
          author: 'Stanford',
          lengthSeconds: 900,
          tab: target.tabId,
        },
      },
    ],
  });
  const url = 'https://www.youtube.com/watch?v=UF8uR6Z6KLc';
  const captions = await context.captionsInBackgroundTab(url, {}, Promise.resolve(true));
  assert.match(captions.transcript, /stay hungry/);
  assert.equal(captions.video.videoAuthor, 'Stanford');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['create', url, false],
    ['update', 9, true],
    ['remove', 9],
  ]);
  // Without access to the site nothing is opened: the link goes on its own.
  calls.length = 0;
  const denied = await context.captionsInBackgroundTab(url, {}, Promise.resolve(false));
  assert.equal(denied.transcript, '');
  assert.equal(calls.length, 0);
});

test('a queued video sent without captions has them read in a background tab first', async () => {
  const json3 = JSON.stringify({
    events: [{ tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'stay hungry' }] }],
  });
  const opened = [];
  const loaded = loadBackground({
    sync: { vaultName: 'V' },
    tabs: {
      create: async (spec) => (opened.push(spec.url), { id: 9, url: spec.url }),
      update: async () => ({}),
      get: async (id) => ({ id, status: 'complete' }),
      remove: async () => {},
      query: async () => [],
    },
    executeScript: async () => [{ result: { ok: true, json3, lang: 'en', kind: 'asr' } }],
  });
  const url = 'https://www.youtube.com/watch?v=UF8uR6Z6KLc';
  // Access granted in the popup: the captions are read and travel with the link.
  loaded.context.chrome.permissions = { contains: async () => true };
  const sent = [];
  loaded.context.transferOne = async (item) => (sent.push(item), { status: 'success' });
  await loaded.send({
    type: 'TRANSFER_ITEMS',
    items: [{ url, title: 'Queued' }],
    operation: 'create-pending-note',
  });
  assert.deepEqual(opened, [url]);
  assert.match(sent[0].transcript, /stay hungry/);
  // Not granted: nothing is opened and the link goes on its own, as before.
  opened.length = 0;
  sent.length = 0;
  loaded.context.chrome.permissions = { contains: async () => false };
  await loaded.send({
    type: 'TRANSFER_ITEMS',
    items: [{ url, title: 'Queued' }],
    operation: 'create-pending-note',
  });
  assert.deepEqual(opened, []);
  assert.ok(!sent[0].transcript);
  // A video that already has its captions, or a list-file append, never opens a tab.
  loaded.context.chrome.permissions = { contains: async () => true };
  await loaded.send({
    type: 'TRANSFER_ITEMS',
    items: [{ url, title: 'Queued', transcript: 'kept' }],
    operation: 'create-pending-note',
  });
  await loaded.send({ type: 'TRANSFER_ITEMS', items: [{ url }], operation: 'append-link' });
  assert.deepEqual(opened, []);
});

test('a video queued on its own page keeps its captions', async () => {
  const json3 = JSON.stringify({
    events: [{ tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'stay hungry' }] }],
  });
  const url = 'https://www.youtube.com/watch?v=UF8uR6Z6KLc';
  const { send, local } = loadBackground({
    tabs: {
      query: async () => [{ id: 3, url, title: 'Talk' }],
      create: async () => ({}),
      update: async () => ({}),
    },
    executeScript: async () => [{ result: { ok: true, json3, lang: 'en', kind: 'asr' } }],
  });
  await send({ type: 'QUEUE_ADD_MANY', items: [{ url, title: 'Talk', source: 'current-tab' }] });
  assert.match(local.video_queue[0].transcript, /stay hungry/);
  // A link queued from elsewhere is kept as a link; its captions are read when it is sent.
  await send({
    type: 'QUEUE_ADD_MANY',
    items: [{ url: 'https://www.youtube.com/watch?v=abcdefghijk', source: 'page-scan' }],
  });
  assert.equal(local.video_queue[1].transcript, '');
});

test('a fresh install summarizes with the main button; an update keeps the old default', async () => {
  const fresh = loadBackground();
  await fresh.listeners.installed({ reason: 'install' });
  const freshState = await fresh.send({ type: 'GET_STATE' });
  assert.equal(freshState.settings.quickAction, 'process-via-plugin');
  // Kept on this computer only: a synced flag would change other computers' defaults.
  assert.equal(fresh.local.freshInstall, true);
  assert.deepEqual(Object.keys(fresh.sync), []);
  assert.ok(!('freshInstall' in freshState.settings));
  // Saving keeps it, even when the request leaves the main button out.
  await fresh.send({ type: 'SAVE_SETTINGS', settings: { vaultName: 'V' } });
  assert.equal(fresh.sync.quickAction, 'process-via-plugin');

  const updated = loadBackground();
  await updated.listeners.installed({ reason: 'update', previousVersion: '0.10.0' });
  const updatedState = await updated.send({ type: 'GET_STATE' });
  assert.equal(updatedState.settings.quickAction, 'create-pending-note');
  assert.ok(!('freshInstall' in updated.local));
});

test('a stored main button wins over the fresh-install default, synced ones included', async () => {
  const { send, listeners, sync } = loadBackground({
    sync: { vaultName: 'V', quickAction: 'create-pending-note' },
  });
  await listeners.installed({ reason: 'install' });
  const state = await send({ type: 'GET_STATE' });
  assert.equal(state.settings.quickAction, 'create-pending-note');
  assert.equal(sync.quickAction, 'create-pending-note');
});

test('without a vault name the send waits and goes as soon as the name is saved', async () => {
  const { send, local } = loadBackground({ sync: { sendCaptions: false } });
  const item = { url: 'https://www.youtube.com/watch?v=abc', title: 'A talk' };
  const first = await send({
    type: 'TRANSFER_ITEMS',
    items: [item],
    operation: 'process-via-plugin',
  });
  assert.equal(first.results[0].status, 'error');
  assert.equal(first.results[0].needsVault, true);
  assert.equal(local.pending_send.operation, 'process-via-plugin');
  assert.equal(local.pending_send.items[0].url, item.url);
  const state = await send({ type: 'GET_STATE' });
  assert.deepEqual(JSON.parse(JSON.stringify(state.pending)), { count: 1 });

  await send({ type: 'SAVE_SETTINGS', settings: { vaultName: 'V' } });
  const sent = await send({ type: 'SEND_PENDING' });
  // The test browser has no tab to open the link from: reaching that step is the send.
  assert.equal(sent.results.length, 1);
  assert.match(sent.results[0].error, /Go to a web page/);
  assert.notEqual(sent.results[0].needsVault, true);
  // That send failed, so the video keeps waiting with what was read, for the next try.
  assert.equal(local.pending_send.items.length, 1);
  assert.equal((await send({ type: 'GET_STATE' })).pending.count, 1);
});

test('a waiting send expires after half an hour', async () => {
  const item = { url: 'https://www.youtube.com/watch?v=abc', title: 'A talk' };
  const { send, local } = loadBackground({
    local: {
      pending_send: { operation: 'process-via-plugin', items: [item], at: Date.now() - 31 * 60e3 },
    },
  });
  assert.equal((await send({ type: 'GET_STATE' })).pending, null);
  const sent = await send({ type: 'SEND_PENDING' });
  assert.deepEqual(JSON.parse(JSON.stringify(sent.results)), []);
  assert.ok(!local.pending_send);
});

test('the shortcut without a vault name opens Settings on the vault field instead of failing', async () => {
  const toasts = [];
  let opened = 0;
  const tab = { id: 3, url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'A talk' };
  const { listeners, local } = loadBackground({
    sync: { sendCaptions: false },
    tabs: { query: async () => [tab], create: async () => ({}), update: async () => ({}) },
    executeScript: async ({ args }) => {
      if (args && typeof args[0] === 'string') toasts.push(args[0]);
      return [];
    },
    openPopup: async () => {
      opened += 1;
    },
  });
  await listeners.installed({ reason: 'install' });
  listeners.command('capture_current_video');
  for (let i = 0; i < 50 && opened === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.equal(opened, 1);
  assert.equal(local.target_tab, 'settings');
  assert.equal(local.pending_send.operation, 'process-via-plugin');
  assert.match(local.pending_send.items[0].url, /abcdefghijk/);
  assert.match(toasts.at(-1), /vault name/i);
});

test('every locale has the same message keys', () => {
  const keys = (locale) =>
    Object.keys(
      JSON.parse(readFileSync(new URL(`_locales/${locale}/messages.json`, dir), 'utf8')),
    ).sort();
  const en = keys('en');
  for (const locale of ['zh_CN', 'ja']) assert.deepEqual(keys(locale), en, locale);
});

test('a waiting video that goes out another way is not sent again when the name is saved', async () => {
  const item = { url: 'https://www.youtube.com/watch?v=abc', title: 'A talk' };
  const other = { url: 'https://www.youtube.com/watch?v=xyz', title: 'Another' };
  const { send, local } = loadBackground({
    sync: { sendInBackground: true, sendCaptions: false },
    local: {
      obsidianBridge: 'vsb1.27125.abcdefghijklmnop',
      pending_send: { operation: 'process-via-plugin', items: [item, other], at: Date.now() },
    },
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{}' }),
  });
  const result = await send({
    type: 'TRANSFER_ITEMS',
    items: [{ ...item, url: `${item.url}&t=42` }],
    operation: 'process-via-plugin',
  });
  assert.equal(result.results[0].status, 'success');
  assert.deepEqual(
    local.pending_send.items.map((entry) => entry.url),
    [other.url],
  );
});

test('with a pairing code and Obsidian closed, the send asks to open Obsidian, not for a vault name', async () => {
  const { send, local } = loadBackground({
    sync: { sendInBackground: true, sendCaptions: false },
    local: { obsidianBridge: `vsb1.27183.${'c'.repeat(48)}` },
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  const response = await send({
    type: 'TRANSFER_ITEMS',
    items: [{ url: 'https://www.youtube.com/watch?v=abc', title: 'A talk' }],
    operation: 'process-via-plugin',
  });
  assert.equal(response.results[0].status, 'error');
  assert.notEqual(response.results[0].needsVault, true);
  assert.match(response.results[0].error, /Obsidian did not answer\. Open it/);
  assert.match(response.results[0].error, /Receive in the background/);
  assert.doesNotMatch(response.results[0].error, /vault/i);
  assert.ok(!local.pending_send);
});

test('the shortcut with a pairing code and Obsidian closed says to open Obsidian on the page', async () => {
  const toasts = [];
  let opened = 0;
  const tab = { id: 3, url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'A talk' };
  const { listeners, local } = loadBackground({
    sync: { sendInBackground: true, sendCaptions: false, quickAction: 'process-via-plugin' },
    local: { obsidianBridge: `vsb1.27183.${'c'.repeat(48)}` },
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
    tabs: { query: async () => [tab], create: async () => ({}), update: async () => ({}) },
    executeScript: async ({ args }) => {
      if (args && typeof args[0] === 'string') toasts.push(args[0]);
      return [];
    },
    openPopup: async () => {
      opened += 1;
    },
  });
  listeners.command('capture_current_video');
  for (let i = 0; i < 50 && !toasts.some((text) => /Obsidian/.test(text)); i += 1)
    await new Promise((r) => setTimeout(r, 10));
  assert.match(toasts.at(-1), /Obsidian did not answer/);
  assert.doesNotMatch(toasts.at(-1), /vault/i);
  assert.equal(opened, 0);
  assert.ok(!local.pending_send);
  assert.notEqual(local.target_tab, 'settings');
});

test('a send that waited for the vault name keeps the captions it read', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return { ok: true, status: 202, text: async () => '{"ok":true}' };
  };
  const item = {
    url: 'https://www.youtube.com/watch?v=abcdefghijk',
    title: 'A talk',
    transcript: '[0:00] hello and welcome',
  };
  const { send, local } = loadBackground({
    sync: { vaultName: 'V', sendInBackground: true },
    local: {
      obsidianBridge: `vsb1.27183.${'c'.repeat(48)}`,
      pending_send: { operation: 'process-via-plugin', items: [item], at: Date.now() },
    },
    fetchImpl,
  });
  const sent = await send({ type: 'SEND_PENDING' });
  assert.equal(sent.results[0].status, 'success');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].process, '1');
  assert.equal(calls[0].transcript, item.transcript);
  assert.ok(!local.pending_send);
});

test('two videos sent before the vault name is saved both go once it is saved', async () => {
  // Review 2026-12-11 #9: the second press replaced the first waiting video.
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    return { ok: true, status: 202, text: async () => '{"ok":true}' };
  };
  const { send, local } = loadBackground({ sync: { sendCaptions: false }, fetchImpl });
  const a = { url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', title: 'A' };
  const b = { url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb', title: 'B' };
  await send({ type: 'TRANSFER_ITEMS', items: [a], operation: 'process-via-plugin' });
  await send({ type: 'TRANSFER_ITEMS', items: [b], operation: 'create-pending-note' });
  assert.equal(local.pending_send.items.map((item) => item.url).join(' '), `${a.url} ${b.url}`);
  const state = await send({ type: 'GET_STATE' });
  assert.equal(state.pending.count, 2);
  await send({ type: 'SAVE_SETTINGS', settings: { vaultName: 'V' } });
  const sent = await send({ type: 'SEND_PENDING' });
  assert.equal(sent.results.length, 2);
  assert.equal(
    sent.results.map((result) => result.operation).join(' '),
    'process-via-plugin create-pending-note',
  );
  // The test browser cannot open the obsidian:// link, so both stay waiting, each with its action.
  assert.equal(
    local.pending_send.items.map((item) => item.pendingOperation).join(' '),
    'process-via-plugin create-pending-note',
  );
});

test('a send that worked leaves nothing waiting', async () => {
  const fetchImpl = async () => ({ ok: true, status: 202, text: async () => '{"ok":true}' });
  const item = { url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'A talk' };
  const { send, local } = loadBackground({
    sync: { vaultName: 'V', sendInBackground: true },
    local: {
      obsidianBridge: `vsb1.27183.${'c'.repeat(48)}`,
      pending_send: { operation: 'process-via-plugin', items: [item], at: Date.now() },
    },
    fetchImpl,
  });
  await send({ type: 'SEND_PENDING' });
  assert.ok(!local.pending_send);
});

test('two sends at the same moment both wait', async () => {
  // Re-review 2026-12-11: overlapping sends kept only B.
  const { send, local } = loadBackground({ sync: { sendCaptions: false } });
  const a = { url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', title: 'A' };
  const b = { url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb', title: 'B' };
  await Promise.all([
    send({ type: 'TRANSFER_ITEMS', items: [a], operation: 'process-via-plugin' }),
    send({ type: 'TRANSFER_ITEMS', items: [b], operation: 'process-via-plugin' }),
  ]);
  assert.equal(local.pending_send.items.length, 2);
});

test('the shortcut sends the tab it was pressed on, even when another tab is in front by then', async () => {
  // Re-review 2026-12-11: B's link with A's captions after switching tabs right after ⌘⇧S.
  const a = { id: 3, url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', title: 'A' };
  const b = { id: 4, url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb', title: 'B' };
  let opened = 0;
  const { listeners, local } = loadBackground({
    sync: { sendCaptions: false, quickAction: 'process-via-plugin' },
    tabs: { query: async () => [b], create: async () => ({}), update: async () => ({}) },
    openPopup: async () => {
      opened += 1;
    },
  });
  listeners.command('capture_current_video', a);
  for (let i = 0; i < 50 && opened === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.match(local.pending_send.items[0].url, /aaaaaaaaaaa/);
  assert.equal(local.pending_send.items[0].title, 'A');
});

function pendingUri(item, tabUrl) {
  const tab = { id: 3, url: tabUrl };
  const links = [];
  const page = {
    URL,
    location: { href: tabUrl },
    document: {
      createElement: () => ({ click() {}, remove() {} }),
      body: { appendChild: (link) => links.push(link.href) },
    },
  };
  page.self = page;
  vm.createContext(page);
  let injections = 0;
  const { send, local } = loadBackground({
    sync: { vaultName: 'V', sendInBackground: false },
    local: { pending_send: { operation: 'process-via-plugin', items: [item], at: Date.now() } },
    tabs: { query: async () => [tab] },
    executeScript: async ({ files, func, args }) => {
      injections++;
      if (files) {
        for (const file of files) vm.runInContext(readFileSync(new URL(file, dir), 'utf8'), page);
        return [];
      }
      page.args = args;
      return [{ result: vm.runInContext(`(${func})(...args)`, page) }];
    },
  });
  return {
    tab,
    page,
    links,
    local,
    injections: () => injections,
    retry: async () => (await send({ type: 'SEND_PENDING' })).results[0],
  };
}

test('pending URIs wait for the same video through navigation and ignore &t=95s', async () => {
  const url = 'https://www.youtube.com/watch?v=abcdefghijk';
  const item = { url, sourceTabUrl: url + '&t=2', transcript: 'private words' };
  const { tab, page, links, local, injections, retry } = pendingUri(item, url + 'x');
  assert.match((await retry()).error, /video page/i);
  assert.equal(injections(), 0);
  assert.equal(local.pending_send.items[0].transcript, item.transcript);
  tab.url = url + '&t=95s';
  assert.equal((await retry()).status, 'error');
  assert.ok(injections() > 0);
  assert.equal(links.length, 0);
  assert.equal(local.pending_send.items.length, 1);
  page.location.href = url + '&t=96s';
  assert.equal((await retry()).status, 'success');
  assert.match(links[0], /^obsidian:.*transcript=/);
  assert.ok(!local.pending_send);
});

test('pending Bilibili URIs ignore tracking but keep the same part', async () => {
  const url = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2';
  const item = { url, sourceTabUrl: url + '&spm_id_from=333' };
  const { tab, page, links, injections, retry } = pendingUri(item, url.replace('p=2', 'p=3'));
  assert.equal((await retry()).status, 'error');
  assert.equal(injections(), 0);
  tab.url = url + '&vd_source=abc';
  assert.equal((await retry()).status, 'error');
  assert.equal(links.length, 0);
  page.location.href = url + '&vd_source=xyz&spm_id_from=444';
  assert.equal((await retry()).status, 'success');
  assert.equal(links.length, 1);
});

test('pending page-scan URIs need no source tab URL', async () => {
  const item = { url: 'https://www.youtube.com/watch?v=abcdefghijk', source: 'page-scan' };
  const { retry, links, local, injections } = pendingUri(item, 'https://example.org/list');
  assert.equal((await retry()).status, 'success');
  assert.equal(injections(), 1);
  assert.match(links[0], /^obsidian:/);
  assert.ok(!local.pending_send);
});

test('pending sends drop cached captions and frames when captions are off', async () => {
  const url = 'https://www.youtube.com/watch?v=abcdefghijk';
  const item = {
    url,
    sourceTabUrl: url,
    transcript: 'privatewords',
    videoFrames: 'privateframes',
    videoStills: 'privatestills',
    videoCover: 'privatecover',
  };
  for (const background of [true, false]) {
    let payload;
    const { send } = loadBackground({
      sync: { vaultName: 'V', sendInBackground: background, sendCaptions: false },
      local: {
        obsidianBridge: `vsb1.27183.${'c'.repeat(48)}`,
        pending_send: { operation: 'process-via-plugin', items: [item], at: Date.now() },
      },
      tabs: { query: async () => [{ id: 1, url }] },
      executeScript: async ({ files, args }) => {
        if (files) return [];
        payload = args[0];
        return [{ result: true }];
      },
      fetchImpl: async (_, init) => {
        payload = init.body;
        return { ok: true, status: 202 };
      },
    });
    assert.equal((await send({ type: 'SEND_PENDING' })).results[0].status, 'success');
    assert.match(payload, /abcdefghijk/);
    assert.doesNotMatch(payload, /private|transcript|frame_images/);
  }
});

test('a Bilibili address with a language prefix is still the same video', () => {
  const { context } = loadBackground();
  for (const prefix of ['', '/zh-Hans', '/en', '/zh-Hant']) {
    const url = `https://www.bilibili.com${prefix}/video/BV1Jgf6YvE8e/?p=2&vd_source=x`;
    assert.equal(context.bilibiliVideoId(url), 'BV1Jgf6YvE8e', url);
    assert.equal(
      context.VideoCaptureUtils.cleanVideoUrl(url, { keepTimestamp: false }),
      'https://www.bilibili.com/video/BV1Jgf6YvE8e?p=2',
      url,
    );
  }
  assert.equal(context.bilibiliVideoId('https://www.bilibili.com/en/'), null);
  assert.equal(context.bilibiliVideoId('https://space.bilibili.com/zh/video/'), null);
});

/** A front tab the extension may not script, as about:blank and chrome:// pages are. */
function unscriptableFront(front, extra = {}) {
  const calls = { create: [], update: [], remove: [] };
  const timers = [];
  const loaded = loadBackground({
    sync: { vaultName: 'V', appendPath: 'Lists/Watch.md', sendInBackground: false },
    tabs: {
      query: async () => [{ id: 7, url: front }],
      create: async (props) => {
        calls.create.push(props);
        return { id: 99 };
      },
      update: async (...args) => calls.update.push(args),
      remove: async (id) => calls.remove.push(id),
    },
    executeScript: async () => {
      throw new Error('Cannot access a chrome:// URL');
    },
    timers,
    ...extra,
  });
  return { ...loaded, calls, timers };
}

test('a queue send behind an unscriptable page asks a background tab of its own to open Obsidian', async () => {
  const items = [{ url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'Queued' }];
  for (const front of ['about:blank', 'chrome://newtab/', undefined]) {
    for (const operation of ['create-pending-note', 'process-via-plugin', 'append-link']) {
      const { send, calls, timers } = unscriptableFront(front);
      const [result] = (await send({ type: 'TRANSFER_ITEMS', items, operation })).results;
      // Handed over, not confirmed: the popup says it was asked for.
      assert.equal(result.status, 'requested', `${front} ${operation}: ${result.error}`);
      // The page in front is never navigated; the hand-off tab opens behind it.
      assert.equal(calls.update.length, 0);
      assert.equal(calls.create.length, 1);
      assert.equal(calls.create[0].active, false);
      assert.match(calls.create[0].url, /^obsidian:\/\/.*abcdefghijk/);
      // …and is closed afterwards, if Chrome has not closed it already.
      assert.equal(timers.length, 1);
      timers[0]();
      assert.deepEqual(calls.remove, [99]);
    }
  }
});

test('the shortcut and waiting sends never use a hand-off tab', async () => {
  const url = 'https://www.youtube.com/watch?v=abcdefghijk';
  const { send, calls, context } = unscriptableFront('chrome://newtab/', {
    local: {
      pending_send: {
        operation: 'process-via-plugin',
        items: [{ url, source: 'page-scan' }],
        at: Date.now(),
      },
    },
  });
  const [pending] = (await send({ type: 'SEND_PENDING' })).results;
  assert.equal(pending.status, 'error');
  assert.match(pending.error, /Go to a web page/);
  await assert.rejects(context.runQuickAction({ id: 7, url: 'chrome://newtab/' }), /web page/);
  assert.equal(calls.create.length, 0);
  assert.equal(calls.update.length, 0);
});

test('a queued video with nowhere to open Obsidian gets a readable error', async () => {
  const { send } = loadBackground({
    sync: { vaultName: 'V', sendInBackground: false },
    tabs: { query: async () => [], create: async () => ({}) },
  });
  const [result] = (
    await send({
      type: 'TRANSFER_ITEMS',
      items: [{ url: 'https://www.youtube.com/watch?v=abcdefghijk' }],
      operation: 'process-via-plugin',
    })
  ).results;
  assert.equal(result.status, 'error');
  assert.match(result.error, /Go to a web page/);
});

test('the video page check never falls back to opening the link elsewhere', async () => {
  const url = 'https://www.youtube.com/watch?v=abcdefghijk';
  const opened = [];
  const { send } = loadBackground({
    sync: { vaultName: 'V', sendInBackground: false },
    local: {
      pending_send: {
        operation: 'process-via-plugin',
        items: [{ url, sourceTabUrl: url }],
        at: Date.now(),
      },
    },
    tabs: {
      query: async () => [{ id: 1, url }],
      update: async (...args) => opened.push(args),
      create: async (...args) => opened.push(args),
    },
    executeScript: async ({ files }) => (files ? [] : [{ result: false }]),
  });
  assert.match((await send({ type: 'SEND_PENDING' })).results[0].error, /video page/i);
  assert.equal(opened.length, 0);
});

test('after clicking to another Bilibili video, subtitles are read for the new one', async () => {
  const source = readFileSync(new URL('background.js', dir), 'utf8');
  const start = source.indexOf('async function readBilibiliSubtitles');
  const end = source.indexOf('function bilibiliVideoId');
  const read = (viewData) => {
    const asked = [];
    const context = vm.createContext({
      URLSearchParams,
      // The page loaded BVold, then moved to BVnew in place: the state still describes BVold.
      location: { pathname: '/zh-Hans/video/BV1new11111/', search: '?spm_id_from=333' },
      window: {
        __INITIAL_STATE__: {
          p: 3,
          videoData: {
            bvid: 'BV1old11111',
            cid: 11,
            pic: '//old/cover.jpg',
            owner: { name: 'old' },
            pages: [{ page: 1, cid: 11, duration: 100 }],
          },
        },
      },
      fetch: async (url) => {
        asked.push(String(url));
        if (String(url).includes('/x/web-interface/view')) {
          if (!viewData) throw new TypeError('Failed to fetch');
          return { ok: true, status: 200, json: async () => ({ code: 0, data: viewData }) };
        }
        if (String(url).includes('/x/player/wbi/v2')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              code: 0,
              data: { login_mid: 1, subtitle: { subtitles: [{ lan: 'zh', subtitle_url: '//s' }] } },
            }),
          };
        }
        if (String(url).includes('/x/player/videoshot')) return { json: async () => ({}) };
        return { json: async () => ({ body: [{ from: 0, to: 5, content: 'new words' }] }) };
      },
    });
    vm.runInContext(`${source.slice(start, end)}; this.read = readBilibiliSubtitles;`, context);
    return { asked, result: context.read() };
  };

  const fresh = read({
    bvid: 'BV1new11111',
    cid: 77,
    pic: '//new/cover.jpg',
    owner: { name: 'new' },
    pages: [{ page: 1, cid: 77, duration: 60 }],
  });
  const result = await fresh.result;
  assert.equal(result.ok, true);
  assert.equal(result.author, 'new');
  assert.equal(result.cover, 'https://new/cover.jpg');
  assert.equal(result.lengthSeconds, 60);
  assert.ok(fresh.asked.some((url) => url.includes('view?bvid=BV1new11111')));
  assert.ok(fresh.asked.some((url) => url.includes('bvid=BV1new11111&cid=77')));
  assert.ok(fresh.asked.every((url) => !url.includes('BV1old11111') && !url.includes('cid=11')));

  // Without the new video's details nothing is read, rather than the old video's subtitles.
  const offline = read(null);
  assert.equal((await offline.result).reason, 'failed');
  assert.ok(offline.asked.every((url) => !url.includes('/x/player/')));
});

test('the English Bilibili site suffix is taken off titles too', () => {
  const U = loadUtils();
  assert.equal(U.cleanTitle('[Cover] Cat Addiction PV_Bilibili'), '[Cover] Cat Addiction PV');
  assert.equal(U.cleanTitle('猫中毒_哔哩哔哩_bilibili'), '猫中毒');
});

/**
 * The Bilibili reader in a page whose address the test moves. `answer(url)` gives the reply to
 * each request; it may return a promise the test holds back.
 */
function bilibiliReader({ pathname, search = '', state = {}, answer }) {
  const source = readFileSync(new URL('background.js', dir), 'utf8');
  const start = source.indexOf('async function readBilibiliSubtitles');
  const end = source.indexOf('function bilibiliVideoId');
  const asked = [];
  const location = { pathname, search };
  const json = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  const context = vm.createContext({
    URLSearchParams,
    location,
    window: { __INITIAL_STATE__: state },
    fetch: async (url) => {
      asked.push(String(url));
      return answer(String(url), json);
    },
  });
  vm.runInContext(`${source.slice(start, end)}; this.read = readBilibiliSubtitles;`, context);
  return { asked, location, read: (expected) => context.read(false, expected) };
}

const twoParts = {
  bvid: 'BV1two11111',
  aid: 1,
  owner: { name: 'up' },
  pages: [
    { page: 1, cid: 101, duration: 60 },
    { page: 2, cid: 102, duration: 60 },
  ],
};
const subtitleAnswer = (url, json) => {
  if (url.includes('/x/player/wbi/v2'))
    return json({
      code: 0,
      data: { login_mid: 1, subtitle: { subtitles: [{ lan: 'zh', subtitle_url: '//s' }] } },
    });
  if (url.includes('/x/player/videoshot')) return json({});
  return json({ body: [{ from: 0, to: 5, content: 'words' }] });
};

test('a Bilibili tab that moved on before reading gets no subtitles for the saved video', async () => {
  // Saved on BV1two11111 part 2; by the time the reader runs the tab shows another video.
  const { asked, read } = bilibiliReader({
    pathname: '/video/BV1other1111/',
    state: { videoData: { ...twoParts, bvid: 'BV1other1111' } },
    answer: subtitleAnswer,
  });
  assert.equal((await read({ id: 'BV1two11111', part: 2 })).reason, 'moved');
  assert.equal(asked.length, 0);
});

test('a Bilibili tab that moves on while the video is looked up drops the answer', async () => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const { asked, location, read } = bilibiliReader({
    pathname: '/zh-Hans/video/BV1two11111/',
    search: '?p=2',
    state: { videoData: { bvid: 'BV1first111', pages: [{ page: 1, cid: 9 }] } },
    answer: (url, json) =>
      url.includes('/x/web-interface/view')
        ? held.then(() => json({ code: 0, data: twoParts }))
        : subtitleAnswer(url, json),
  });
  const reading = read({ id: 'BV1two11111', part: 2 });
  // The person clicks to another video while the lookup is out.
  location.pathname = '/zh-Hans/video/BV1third111/';
  location.search = '';
  release();
  assert.equal((await reading).reason, 'moved');
  assert.ok(asked.every((url) => !url.includes('/x/player/')));
});

test('a Bilibili part change while the subtitles load drops them', async () => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const { location, read } = bilibiliReader({
    pathname: '/video/BV1two11111/',
    search: '?p=2',
    state: { videoData: twoParts },
    answer: (url, json) =>
      url.includes('/x/player/wbi/v2')
        ? held.then(() => subtitleAnswer(url, json))
        : subtitleAnswer(url, json),
  });
  const reading = read({ id: 'BV1two11111', part: 2 });
  await new Promise((resolve) => setImmediate(resolve));
  location.search = '';
  release();
  assert.equal((await reading).reason, 'moved');
});

test('Bilibili part 1 without ?p= is part 1, and a part the video lacks gets nothing', async () => {
  // The page was opened on part 2, then moved in place to part 1, whose address has no ?p=.
  const back = bilibiliReader({
    pathname: '/video/BV1two11111/',
    state: { p: 2, videoData: twoParts },
    answer: subtitleAnswer,
  });
  assert.equal((await back.read({ id: 'BV1two11111', part: 1 })).ok, true);
  assert.ok(back.asked.some((url) => url.includes('cid=101')));
  assert.ok(back.asked.every((url) => !url.includes('cid=102')));

  const missing = bilibiliReader({
    pathname: '/video/BV1two11111/',
    search: '?p=3',
    state: { videoData: twoParts },
    answer: subtitleAnswer,
  });
  assert.equal((await missing.read({ id: 'BV1two11111', part: 3 })).reason, 'no-part');
  assert.equal(missing.asked.length, 0);
});

test('Bilibili refusals are told apart and a rate limit is not asked again', async () => {
  const cases = [
    { view: { code: -412 }, reason: 'rate-limited' },
    { view: { code: -352 }, reason: 'rate-limited' },
    { view: { code: -404 }, reason: 'unavailable' },
    { viewStatus: 412, reason: 'rate-limited' },
    { player: { code: -412 }, reason: 'rate-limited' },
    { player: { code: -101 }, reason: 'signed-out' },
    { player: { code: 62002 }, reason: 'unavailable' },
  ];
  for (const c of cases) {
    const { asked, read } = bilibiliReader({
      pathname: '/video/BV1two11111/',
      state: c.player ? { videoData: twoParts } : { videoData: { bvid: 'BV1first111' } },
      answer: (url, json) => {
        if (url.includes('/x/web-interface/view'))
          return json(c.view || { code: 0, data: twoParts }, c.viewStatus || 200);
        if (url.includes('/x/player/wbi/v2')) return json(c.player);
        return subtitleAnswer(url, json);
      },
    });
    const result = await read({ id: 'BV1two11111', part: 1 });
    assert.equal(result.reason, c.reason, JSON.stringify(c));
    // One request to the API that refused, none after it.
    assert.equal(asked.length, 1, JSON.stringify({ c, asked }));
  }
});

test('the caption reader is told which video is being saved, not only the tab', async () => {
  const seen = [];
  const { context } = loadBackground({
    executeScript: async ({ args }) => {
      seen.push(args);
      return [{ result: { ok: false, reason: 'moved' } }];
    },
  });
  const tab = { id: 1, url: 'https://www.bilibili.com/video/BV1other1111/' };
  const result = await context.getPageTranscript(
    tab,
    {},
    'https://www.bilibili.com/en/video/BV1two11111/?p=2&t=5',
  );
  assert.equal(result.reason, 'moved');
  assert.deepEqual(JSON.parse(JSON.stringify(seen[0][1])), { id: 'BV1two11111', part: 2 });
  await context.getPageTranscript(
    { id: 1, url: 'https://www.youtube.com/watch?v=zzzzzzzzzzz' },
    {},
    'https://www.youtube.com/watch?v=abcdefghijk',
  );
  assert.deepEqual(JSON.parse(JSON.stringify(seen[1])), ['abcdefghijk']);
});

test('settings save as typed: unfinished fields keep their saved value until the field is left', () => {
  const U = loadUtils();
  const current = {
    ...U.DEFAULT_SETTINGS,
    obsidianBridge: '',
    n8nWebhookUrl: 'http://127.0.0.1:5678/webhook/old',
    n8nToken: 'old-token',
    obsidianRestPort: 27123,
  };
  const form = {
    vaultName: '  My Vault ',
    folder: 'Videos',
    appendPath: '',
    quickAction: 'queue',
    sendCaptions: true,
    obsidianBridge: 'half-typed',
    sendInBackground: false,
    backend: 'http://127.0.0.1:99',
    webhookFormat: 'unified',
    defaultMode: 'summary',
    defaultLanguage: 'zh',
    obsidianRestProtocol: 'https',
    obsidianRestPort: '0',
    obsidianRestToken: '',
  };

  const typing = U.settingsFromForm(form, current);
  assert.equal(typing.settings.vaultName, 'My Vault');
  assert.equal(typing.settings.quickAction, 'queue');
  assert.equal(typing.settings.obsidianBridge, '');
  assert.equal(typing.settings.n8nWebhookUrl, 'http://127.0.0.1:5678/webhook/old');
  assert.equal(typing.settings.n8nToken, 'old-token');
  assert.equal(typing.settings.obsidianRestPort, 27123);
  assert.equal(typing.backendChanged, false);

  assert.deepEqual({ ...U.settingsFromForm(form, current, { final: true }) }, { error: 'bridge' });

  const left = U.settingsFromForm({ ...form, obsidianBridge: '' }, current, { final: true });
  assert.equal(left.settings.n8nWebhookUrl, 'http://127.0.0.1:99');
  assert.equal(left.settings.n8nToken, 'old-token');
  assert.equal(left.backendChanged, true);

  const empty = U.settingsFromForm({ ...form, obsidianBridge: '', backend: '' }, current, {
    final: true,
  });
  assert.equal(empty.settings.n8nWebhookUrl, 'http://127.0.0.1:5678/webhook/old');
  assert.equal(empty.backendChanged, false);
});

test('a pairing code emptied while typing stays saved until the field is left', () => {
  const U = loadUtils();
  const current = { obsidianBridge: 'saved-code', n8nWebhookUrl: '', n8nToken: '' };
  const form = { obsidianBridge: '', backend: '' };
  assert.equal(U.settingsFromForm(form, current).settings.obsidianBridge, 'saved-code');
  assert.equal(U.settingsFromForm(form, current, { final: true }).settings.obsidianBridge, '');
});

test('a 200 answer that carries an error is a failed send', () => {
  const U = loadUtils();
  assert.equal(
    U.backendError({ error: ' Authorization failed ', video_transcript: '' }),
    'Authorization failed',
  );
  assert.equal(U.backendError([{ error: 'yt-dlp failed' }]), 'yt-dlp failed');
  assert.equal(U.backendError({ note: 'ok', error: '' }), '');
  assert.equal(U.backendError({ note: 'ok' }), '');
  assert.equal(U.backendError('accepted'), '');
  assert.equal(U.backendError(null), '');
});

test('the settings page has no Save button and saves on input and change', () => {
  const html = readFileSync(new URL('popup.html', dir), 'utf8');
  const popup = readFileSync(new URL('popup.js', dir), 'utf8');
  assert.doesNotMatch(html, /btn-save-settings/);
  assert.match(popup, /addEventListener\('change', \(\) => saveSettings\(true\)\)/);
  assert.match(popup, /setTimeout\(\(\) => saveSettings\(false\), 400\)/);
  assert.match(popup, /addEventListener\('pagehide'/);
});

test('the queue view sends only the ticked entries', () => {
  const popup = readFileSync(new URL('popup.js', dir), 'utf8');
  assert.match(popup, /state\.queue\.filter\(\(item\) => !state\.queueSkipped\.has\(item\.url\)\)/);
  assert.match(popup, /all \? t\('sendAll'\) : t\('sendSelected'\)/);
  assert.match(popup, /button\.disabled = chosen === 0/);
});
