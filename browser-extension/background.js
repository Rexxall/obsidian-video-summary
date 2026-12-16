/* global chrome, importScripts -- Chrome extension APIs */
// Load the shared single-source core (vendored from @video-summary/shared) BEFORE utils.js,
// which delegates platform detection / URL canonicalization to self.VideoSummaryShared.
importScripts('vendor/shared.global.js', 'utils.js');

const U = self.VideoCaptureUtils;

/** A message in the browser's language; the English fallback covers tests and missing keys. */
function t(key, substitutions = [], fallback = key) {
  return chrome.i18n?.getMessage(key, substitutions) || fallback;
}

function queuedToast(result) {
  return result.added
    ? t('toastQueued', [String(result.count)], `Queued · ${result.count}`)
    : t('toastAlreadyQueued', [], 'Already in the queue');
}
const HISTORY_LIMIT = 80;

function syncGet(keys) {
  return chrome.storage.sync.get(keys);
}

function syncSet(value) {
  return chrome.storage.sync.set(value);
}

function localGet(keys) {
  return chrome.storage.local.get(keys);
}

function localSet(value) {
  return chrome.storage.local.set(value);
}

// Tokens stay on this device; everything else syncs with the browser profile.
const LOCAL_ONLY_SETTINGS = ['obsidianRestToken', 'n8nToken', 'obsidianBridge'];

// Set on this computer when the extension is installed fresh, never on an update. Local, not
// synced: a synced flag would change the defaults of a profile that already has the extension.
const FRESH_INSTALL_KEY = 'freshInstall';

/** The defaults: an update keeps the original ones, a fresh install gets FRESH_INSTALL_DEFAULTS. */
async function getDefaults() {
  const local = await localGet([FRESH_INSTALL_KEY]);
  return local[FRESH_INSTALL_KEY] === true
    ? { ...U.DEFAULT_SETTINGS, ...U.FRESH_INSTALL_DEFAULTS }
    : U.DEFAULT_SETTINGS;
}

async function getSettings() {
  const stored = await syncGet(Object.keys(U.DEFAULT_SETTINGS));
  const local = await localGet(LOCAL_ONLY_SETTINGS);
  // Versions up to 0.2 kept the token in sync storage; move it once.
  if (stored.obsidianRestToken && !local.obsidianRestToken) {
    await localSet({ obsidianRestToken: stored.obsidianRestToken });
    local.obsidianRestToken = stored.obsidianRestToken;
  }
  if (stored.obsidianRestToken !== undefined) {
    await chrome.storage.sync.remove(LOCAL_ONLY_SETTINGS);
    delete stored.obsidianRestToken;
  }
  // The local Codex Worker route was removed; send those captures to n8n instead.
  if (stored.quickAction === 'send-to-codex-worker') {
    stored.quickAction = 'send-to-n8n';
    await chrome.storage.sync.set({ quickAction: 'send-to-n8n' });
  }
  return { ...(await getDefaults()), ...stored, ...local };
}

async function setSettings(settings) {
  const next = { ...(await getDefaults()), ...settings };
  const synced = { ...next };
  for (const key of LOCAL_ONLY_SETTINGS) delete synced[key];
  await syncSet(synced);
  await localSet({
    obsidianRestToken: next.obsidianRestToken || '',
    n8nToken: next.n8nToken || '',
    obsidianBridge: next.obsidianBridge || '',
  });
  return next;
}

async function getQueue() {
  const data = await localGet(['video_queue']);
  return Array.isArray(data.video_queue) ? data.video_queue : [];
}

async function setQueue(queue) {
  await localSet({ video_queue: queue });
  return queue;
}

async function addToQueue(rawItem) {
  const item = normalizeCaptureItem(rawItem);
  const queue = await getQueue();
  const existing = queue.find(
    (queued) =>
      U.cleanVideoUrl(queued.url, { keepTimestamp: false }) ===
      U.cleanVideoUrl(item.url, { keepTimestamp: false }),
  );
  if (!existing) {
    queue.push({ ...item, queuedAt: Date.now() });
    try {
      await setQueue(queue);
    } catch {
      // Storage full: the link is kept without its captions, which are read again when sent.
      queue[queue.length - 1] = { ...queue[queue.length - 1], transcript: '' };
      await setQueue(queue);
    }
  }
  return { added: !existing, count: queue.length, item };
}

async function removeFromQueue(url) {
  const queue = await getQueue();
  const target = U.cleanVideoUrl(url, { keepTimestamp: false });
  const next = queue.filter(
    (item) => U.cleanVideoUrl(item.url, { keepTimestamp: false }) !== target,
  );
  await setQueue(next);
  return next;
}

async function clearQueue() {
  await setQueue([]);
  return [];
}

// A send that stopped only because the vault name was missing; it goes when the name is saved.
const PENDING_KEY = 'pending_send';
const PENDING_TTL_MS = 30 * 60 * 1000;

/**
 * Adds to the waiting send instead of replacing it: each video keeps the operation it was sent
 * with, and a video sent again replaces only its own earlier entry.
 */
// Two sends at once would each read the waiting list and write back their own copy: one at a time.
let pendingLock = Promise.resolve();
function withPendingLock(work) {
  const run = pendingLock.then(work, work);
  pendingLock = run.catch(() => undefined);
  return run;
}

function savePending(operation, items) {
  return withPendingLock(() => savePendingNow(operation, items));
}

async function savePendingNow(operation, items) {
  const current = await getPending();
  const key = (item) => U.cleanVideoUrl(item?.url || '', { keepTimestamp: false });
  const incoming = items.map((item) => ({ ...item, pendingOperation: operation }));
  const keys = new Set(incoming.map(key));
  const kept = (current?.items ?? [])
    .map((item) => ({ ...item, pendingOperation: item.pendingOperation || current.operation }))
    .filter((item) => !keys.has(key(item)));
  await localSet({ [PENDING_KEY]: { operation, items: [...kept, ...incoming], at: Date.now() } });
}

/** The waiting send, or null; one older than half an hour is dropped. */
async function getPending() {
  const pending = (await localGet([PENDING_KEY]))[PENDING_KEY];
  if (!pending) return null;
  const fresh =
    Array.isArray(pending.items) &&
    pending.items.length > 0 &&
    Date.now() - Number(pending.at || 0) < PENDING_TTL_MS;
  if (fresh) return pending;
  await chrome.storage.local.remove(PENDING_KEY);
  return null;
}

async function sendPending() {
  const pending = await withPendingLock(async () => {
    const current = await getPending();
    if (current) await chrome.storage.local.remove(PENDING_KEY);
    return current;
  });
  if (!pending) return [];
  // In the order they were pressed, each with its own operation. One that fails for another
  // reason than the vault name (which waits again by itself) keeps waiting, captions and all.
  const results = [];
  const failed = [];
  for (const entry of pending.items) {
    const { pendingOperation, ...item } = entry;
    const operation = pendingOperation || pending.operation;
    const sent = await transferMany([item], operation, item.sourceTabUrl);
    results.push(...sent);
    if (sent.some((result) => result.status === 'error' && !result.needsVault)) {
      failed.push({ operation, item });
    }
  }
  for (const { operation, item } of failed) await savePending(operation, [item]);
  return results;
}

/** A video that went out another way (the pairing code, a retry) no longer waits. */
function forgetPending(url) {
  return withPendingLock(() => forgetPendingNow(url));
}

async function forgetPendingNow(url) {
  const pending = (await localGet([PENDING_KEY]))[PENDING_KEY];
  if (!pending || !Array.isArray(pending.items)) return;
  const target = U.cleanVideoUrl(url || '', { keepTimestamp: false });
  const items = pending.items.filter(
    (item) => U.cleanVideoUrl(item?.url || '', { keepTimestamp: false }) !== target,
  );
  if (items.length === pending.items.length) return;
  if (items.length) await localSet({ [PENDING_KEY]: { ...pending, items } });
  else await chrome.storage.local.remove(PENDING_KEY);
}

function vaultRequired(obsidianClosed = false) {
  // Paired with the plugin, which did not answer: Obsidian is closed, or its receiver is off or
  // its port taken; not a missing vault name.
  if (obsidianClosed) {
    return new Error(
      t(
        'errOpenObsidian',
        [],
        "Obsidian did not answer. Open it and check Receive in the background in Video Summary's settings, then try again.",
      ),
    );
  }
  const error = new Error(t('errVaultRequired', [], 'Enter your vault name in Settings.'));
  error.needsVault = true;
  return error;
}

async function getHistory() {
  const data = await localGet(['capture_history']);
  return Array.isArray(data.capture_history) ? data.capture_history : [];
}

async function addHistory(entry) {
  const history = await getHistory();
  history.push({ ...entry, at: Date.now() });
  const next = history.slice(-HISTORY_LIMIT);
  await localSet({ capture_history: next });
  return next;
}

async function clearHistory() {
  await localSet({ capture_history: [] });
  return [];
}

function normalizeCaptureItem(item) {
  const title = U.cleanTitle(item?.title || 'Untitled Video');
  const url = U.cleanVideoUrl(item?.url || '', { keepTimestamp: true });
  const timestamp = Number.isFinite(item?.timestamp) ? Math.floor(item.timestamp) : null;
  const timestampUrl =
    timestamp !== null ? U.appendTimestamp(url, timestamp) : item?.timestampUrl || url;
  return {
    title,
    url,
    timestamp,
    timestampUrl,
    platform: U.detectPlatform(url),
    sourceTabUrl: item?.sourceTabUrl || '',
    source: item?.source || 'browser',
    transcript: typeof item?.transcript === 'string' ? item.transcript : '',
    videoAuthor: typeof item?.videoAuthor === 'string' ? item.videoAuthor : '',
    videoDuration: typeof item?.videoDuration === 'string' ? item.videoDuration : '',
    videoCover: typeof item?.videoCover === 'string' ? item.videoCover : '',
    videoFrames: typeof item?.videoFrames === 'string' ? item.videoFrames : '',
    videoStills: typeof item?.videoStills === 'string' ? item.videoStills : '',
  };
}

async function getCurrentTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs[0] ? tabs[0] : null;
}

async function getTimestamp(tabId) {
  if (!tabId) return null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const video = document.querySelector('video');
        return video ? Math.floor(video.currentTime) : null;
      },
    });
    const value = results && results[0] ? results[0].result : null;
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Runs in the YouTube page. Reads the captions the page's own player loaded: the
 * player's caption request carries the page's proof token, which a request from
 * anywhere else does not have, so the text is fetched again from the page with
 * that same request. When the person has captions off, the player is asked to load
 * the track and captions are switched off again afterwards. Nothing else is sent.
 */
async function readPlayerCaptions(videoId) {
  const started = Date.now();
  const player = document.querySelector('#movie_player');
  const response = player && player.getPlayerResponse ? player.getPlayerResponse() : null;
  if (!response || (response.videoDetails && response.videoDetails.videoId !== videoId)) {
    return { ok: false, reason: 'no-player' };
  }
  const renderer = response.captions && response.captions.playerCaptionsTracklistRenderer;
  const tracks = (renderer && renderer.captionTracks) || [];
  if (tracks.length === 0) return { ok: false, reason: 'no-captions' };
  // The spoken language: the automatic captions are always in it. A dubbed video has one
  // automatic track per dubbed language; then the player's mark for the original audio
  // decides. Without automatic captions the mark is all there is (it may follow the
  // viewer's language). Captions a person wrote in the spoken language come first.
  const base = (code) =>
    String(code || '')
      .toLowerCase()
      .split('-')[0];
  const automatic = tracks.filter((t) => t.kind === 'asr');
  const audio = (renderer.audioTracks || [])[renderer.defaultAudioTrackIndex || 0];
  const marked = audio ? tracks[audio.defaultCaptionTrackIndex] : undefined;
  // A dubbed video lists one automatic track per dub, the dubs first. The audio the
  // uploader recorded is marked as the default stream ("en-US.4"); its language picks
  // the automatic track, since the caption mark above is often missing.
  const original = ((response.streamingData && response.streamingData.adaptiveFormats) || [])
    .map((format) => format.audioTrack)
    .find((track) => track && track.audioIsDefault);
  const originalLanguage = base(
    ((original && original.id) || (audio && audio.audioTrackId) || '').split('.')[0],
  );
  const byOriginal = originalLanguage
    ? automatic.find((t) => base(t.languageCode) === originalLanguage)
    : undefined;
  const spoken = automatic.length === 1 ? automatic[0] : byOriginal || marked || automatic[0];
  const written = tracks.filter((t) => t.kind !== 'asr');
  const track =
    (spoken && written.find((t) => base(t.languageCode) === base(spoken.languageCode))) ||
    spoken ||
    written[0];
  const loaded = () =>
    performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => name.includes('/api/timedtext') && name.includes(`v=${videoId}`))
      // Some players sign the request with pot=, others with signature=; both work.
      .sort((a, b) => Number(a.includes('pot=')) - Number(b.includes('pot=')))
      .pop();
  let url = loaded();
  let switchedOn = false;
  let before = {};
  try {
    before = player.getOption('captions', 'track') || {};
  } catch {
    // Captions module not loaded yet: they were off.
  }
  const ask = async () => {
    try {
      player.loadModule('captions');
      // With the track already on, the player would not ask again: turn it off first.
      player.setOption('captions', 'track', {});
      await new Promise((resolve) => setTimeout(resolve, 150));
      player.setOption('captions', 'track', {
        languageCode: track.languageCode,
        ...(track.kind ? { kind: track.kind } : {}),
      });
      switchedOn = true;
    } catch {
      // An older player without this API: nothing to read.
    }
  };
  if (!url) {
    await ask();
    // A player that has only just started may ignore the first request; ask again every 2 s.
    for (let i = 1; i <= 40 && !url; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      url = loaded();
      if (!url && i % 8 === 0) await ask();
    }
  }
  const switchOff = () => {
    if (!switchedOn) return;
    try {
      // Leave the captions as the viewer had them.
      if (before.languageCode) player.setOption('captions', 'track', before);
      else {
        player.setOption('captions', 'track', {});
        player.unloadModule('captions');
      }
    } catch {
      // Leave the player as it is.
    }
  };
  if (!url) {
    switchOff();
    return { ok: false, reason: 'not-loaded', ms: Date.now() - started };
  }
  const fetchText = async (target) => {
    try {
      const reply = await fetch(target, { credentials: 'include' });
      return reply.ok ? await reply.text() : '';
    } catch {
      return '';
    }
  };
  const wanted = new URL(url);
  wanted.searchParams.set('fmt', 'json3');
  wanted.searchParams.delete('tlang');
  wanted.searchParams.set('lang', track.languageCode);
  if (track.kind) wanted.searchParams.set('kind', track.kind);
  else wanted.searchParams.delete('kind');
  let text = await fetchText(wanted.toString());
  if (!text) {
    // The loaded request as it was, in json3.
    const asLoaded = new URL(url);
    asLoaded.searchParams.set('fmt', 'json3');
    text = await fetchText(asLoaded.toString());
  }
  switchOff();
  // YouTube also changes videos without a reload: text read for another video is dropped.
  const now = player.getPlayerResponse ? player.getPlayerResponse() : null;
  if (now && now.videoDetails && now.videoDetails.videoId !== videoId) {
    return { ok: false, reason: 'moved', ms: Date.now() - started };
  }
  const details = response.videoDetails || {};
  return text
    ? {
        ok: true,
        json3: text,
        lang: track.languageCode,
        kind: track.kind || '',
        author: details.author || '',
        lengthSeconds: Number(details.lengthSeconds) || 0,
        covers: ((details.thumbnail && details.thumbnail.thumbnails) || []).map((t) => t.url),
        ms: Date.now() - started,
      }
    : { ok: false, reason: 'empty', ms: Date.now() - started };
}

function youTubeVideoId(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith('youtu.be')) return parsed.pathname.slice(1, 12) || null;
    if (!parsed.hostname.endsWith('youtube.com')) return null;
    if (parsed.pathname === '/watch') return parsed.searchParams.get('v');
    const match = parsed.pathname.match(/^\/(?:shorts|live)\/([^/?#]+)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/**
 * The subtitles of the Bilibili video in this tab, read the way its player reads them: the
 * player API lists the tracks (AI subtitles only for a signed-in viewer), then the chosen
 * track's JSON. Runs in the page, so the page's own sign-in is used and nothing else is sent.
 * The cues come back in YouTube's json3 shape, so one formatter serves both.
 */
async function readBilibiliSubtitles(wantStills = false, expected = null) {
  const started = Date.now();
  // Which video and part the address shows now. A missing ?p= is part 1.
  const here = () => {
    const id = (String(location.pathname || '').match(/\/video\/(BV[0-9A-Za-z]+|av\d+)/i) || [])[1];
    return {
      id: id && /^av/i.test(id) ? id.toLowerCase() : id || '',
      part: Number(new URLSearchParams(location.search).get('p')) || 1,
    };
  };
  const at = here();
  const moved = { ok: false, reason: 'moved' };
  // The video being saved, as it was when saved: another one in this tab now gets nothing.
  if (!at.id || (expected && (expected.id !== at.id || expected.part !== at.part))) return moved;
  const stillHere = () => {
    const now = here();
    return now.id === at.id && now.part === at.part;
  };
  // Bilibili answers HTTP 200 with a code: -412 and -352 are its rate limit and risk check,
  // and asking again only makes them last longer.
  const refused = (code) => {
    if (code === -412 || code === -352) return 'rate-limited';
    if (code === -101) return 'signed-out';
    if ([-403, -404, 62002, 62004, 62012].includes(code)) return 'unavailable';
    return 'failed';
  };
  const ask = async (url) => {
    let reply;
    try {
      reply = await fetch(url, { credentials: 'include' });
    } catch {
      return { error: 'failed' };
    }
    if (reply.status === 412) return { error: 'rate-limited' };
    if (!reply.ok) return { error: 'failed' };
    let body;
    try {
      body = await reply.json();
    } catch {
      return { error: 'failed' };
    }
    if (!body || body.code !== 0) return { error: refused(body && body.code) };
    return { data: body.data || {} };
  };
  const state = window.__INITIAL_STATE__ || {};
  // __INITIAL_STATE__ describes the video the page first loaded. Clicking another video
  // changes the address without a reload and leaves it on the old one, so the video in the
  // address is looked up when the two differ.
  const isHere = (data) =>
    !!data && (/^av/.test(at.id) ? `av${data.aid}` === at.id : data.bvid === at.id);
  let video = state.videoData || {};
  if (!isHere(video)) {
    const query = /^av/.test(at.id) ? `aid=${at.id.slice(2)}` : `bvid=${at.id}`;
    const answer = await ask(`https://api.bilibili.com/x/web-interface/view?${query}`);
    if (answer.error) return { ok: false, reason: answer.error };
    if (!stillHere()) return moved;
    if (!isHere(answer.data)) return { ok: false, reason: 'no-player' };
    video = answer.data;
  }
  const pages = Array.isArray(video.pages) ? video.pages : [];
  // The part in the address, never an older one from the page's state; a part the video does
  // not list gets no subtitles rather than another part's.
  const page = pages.length ? pages.find((item) => item.page === at.part) : at.part === 1 && {};
  if (!page) return { ok: false, reason: 'no-part' };
  const cid = page.cid || (pages.length ? 0 : video.cid);
  if (!video.bvid || !cid) return { ok: false, reason: 'no-player' };
  const duration = Number(page.duration || video.duration) || 0;
  const machine = (track) => String(track.lan || '').startsWith('ai-');
  // The older player API (x/player/v2) now and then lists another video's subtitles; the
  // signed one does not. A track that runs well past the video's length is still put back.
  let body = [];
  let track = null;
  for (let attempt = 0; attempt < 3 && body.length === 0; attempt += 1) {
    const answer = await ask(
      `https://api.bilibili.com/x/player/wbi/v2?bvid=${encodeURIComponent(video.bvid)}&cid=${encodeURIComponent(cid)}`,
    );
    if (answer.error) return { ok: false, reason: answer.error };
    const info = answer.data;
    const tracks = (info.subtitle && info.subtitle.subtitles) || [];
    if (tracks.length === 0) {
      return { ok: false, reason: info.login_mid ? 'no-captions' : 'signed-out' };
    }
    // Subtitles a person uploaded first, then the AI ones recognised from the audio
    // (ai_type 0), not the AI translations.
    track =
      tracks.find((item) => !machine(item)) ||
      tracks.find((item) => machine(item) && !item.ai_type) ||
      tracks[0];
    let url = String(track.subtitle_url || '');
    if (url.startsWith('//')) url = `https:${url}`;
    if (url.startsWith('http:')) url = `https:${url.slice(5)}`;
    try {
      const data = await (await fetch(url)).json();
      body = Array.isArray(data && data.body) ? data.body : [];
    } catch {
      return { ok: false, reason: 'failed' };
    }
    const last = body.length ? Number(body[body.length - 1].to) : 0;
    if (duration && last > duration + 15) body = [];
  }
  if (body.length === 0) return { ok: false, reason: 'empty' };
  if (!stillHere()) return moved;
  const events = body.map((cue) => ({
    tStartMs: Math.round(Number(cue.from) * 1000),
    dDurationMs: Math.round((Number(cue.to) - Number(cue.from)) * 1000),
    segs: [{ utf8: String(cue.content || '') }],
  }));
  // Three frames for the note, cut later by the plugin from Bilibili's preview sheets: the page
  // asks for the sheets with its own sign-in, the plugin downloads only the pictures.
  const frames = [];
  try {
    // The sheet API now and then answers without its time index (about one call in five);
    // without it no frame can be placed, so it is asked again.
    let data = {};
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const shot = await (
        await fetch(
          `https://api.bilibili.com/x/player/videoshot?bvid=${encodeURIComponent(video.bvid)}&cid=${encodeURIComponent(cid)}&index=1`,
          { credentials: 'include' },
        )
      ).json();
      data = (shot && shot.data) || {};
      if (Array.isArray(data.index) && data.index.length > 1) break;
    }
    const sheets = Array.isArray(data.image) ? data.image : [];
    const times = Array.isArray(data.index) ? data.index.slice(1) : [];
    const cols = Number(data.img_x_len) || 10;
    const per = cols * (Number(data.img_y_len) || 10);
    const w = Number(data.img_x_size) || 0;
    const h = Number(data.img_y_size) || 0;
    if (sheets.length && times.length && w && h && duration) {
      for (const share of [0.25, 0.5, 0.75]) {
        const second = duration * share;
        let best = 0;
        times.forEach((t, i) => {
          if (Math.abs(t - second) < Math.abs(times[best] - second)) best = i;
        });
        const sheet = sheets[Math.floor(best / per)];
        if (!sheet) continue;
        const cell = best % per;
        frames.push({
          u: String(sheet).startsWith('//') ? `https:${sheet}` : String(sheet),
          x: (cell % cols) * w,
          y: Math.floor(cell / cols) * h,
          w,
          h,
          t: times[best],
        });
      }
    }
  } catch {
    // No frames: the note has the cover only.
  }
  // The same three moments at the video's own resolution, for background sending (the
  // obsidian:// link cannot carry pictures). A hidden player on this page decodes the few
  // seconds around each moment from the stream the page already lists; the video being
  // watched is not touched. Any failure leaves the preview-sheet frames above.
  let stills = [];
  if (wantStills && frames.length) {
    try {
      stills = await Promise.race([
        grabStills(frames.map((frame) => frame.t)),
        new Promise((resolve) => setTimeout(() => resolve([]), 20000)),
      ]);
    } catch {
      stills = [];
    }
  }
  async function grabStills(seconds) {
    // The streams this part lists, at the quality the person's sign-in allows. __playinfo__ is
    // the part the page first loaded; after moving to another part it still describes that one,
    // so it is used only when its addresses carry this part's cid.
    const own = (list) =>
      (list || []).filter((item) =>
        String(item.baseUrl || item.base_url || '').includes(`/${cid}-`),
      );
    let listed = own(
      window.__playinfo__ &&
        window.__playinfo__.data &&
        window.__playinfo__.data.dash &&
        window.__playinfo__.data.dash.video,
    );
    if (!listed.length) {
      const reply = await (
        await fetch(
          `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(video.bvid)}&cid=${encodeURIComponent(cid)}&fnval=16&fourk=0`,
          { credentials: 'include' },
        )
      ).json();
      listed = own(reply && reply.data && reply.data.dash && reply.data.dash.video);
    }
    const streams = listed
      .filter(
        (item) =>
          /^avc1/.test(item.codecs || '') &&
          Number(item.width) <= 1920 &&
          window.MediaSource &&
          MediaSource.isTypeSupported(`video/mp4; codecs="${item.codecs}"`),
      )
      .sort((a, b) => b.width - a.width);
    const stream = streams[0];
    const base = stream && (stream.segment_base || stream.SegmentBase);
    const src = stream && (stream.baseUrl || stream.base_url);
    if (!base || !src || !/^https:\/\//.test(src)) return [];
    const range = async (from, to) =>
      new Uint8Array(
        await (await fetch(src, { headers: { Range: `bytes=${from}-${to}` } })).arrayBuffer(),
      );
    const [i0, i1] = String(base.initialization).split('-').map(Number);
    const [x0, x1] = String(base.index_range).split('-').map(Number);
    const init = await range(i0, i1);
    const sidx = await range(x0, x1);
    // The sidx box: where each few seconds of the stream sit in the file.
    const view = new DataView(sidx.buffer);
    if (String.fromCharCode(...sidx.slice(4, 8)) !== 'sidx') return [];
    let at = 8;
    const version = view.getUint8(at);
    at += 8;
    const scale = view.getUint32(at);
    at += 4;
    let first;
    let start;
    if (version === 0) {
      start = view.getUint32(at);
      first = view.getUint32(at + 4);
      at += 8;
    } else {
      start = Number(view.getBigUint64(at));
      first = Number(view.getBigUint64(at + 8));
      at += 16;
    }
    at += 2;
    const count = view.getUint16(at);
    at += 2;
    let offset = x1 + 1 + first;
    let time = start / scale;
    const pieces = [];
    for (let i = 0; i < count; i += 1) {
      const size = view.getUint32(at) & 0x7fffffff;
      const length = view.getUint32(at + 4) / scale;
      pieces.push({ from: offset, to: offset + size - 1, t0: time, t1: time + length });
      offset += size;
      time += length;
      at += 12;
    }
    const out = [];
    for (const second of seconds) {
      const piece =
        pieces.find((item) => second >= item.t0 && second < item.t1) || pieces[pieces.length - 1];
      if (!piece || piece.to - piece.from > 12e6) continue;
      const data = await range(piece.from, piece.to);
      const player = document.createElement('video');
      player.muted = true;
      player.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px';
      document.body.appendChild(player);
      const source = new MediaSource();
      const objectUrl = URL.createObjectURL(source);
      player.src = objectUrl;
      try {
        await new Promise((resolve) =>
          source.addEventListener('sourceopen', resolve, { once: true }),
        );
        const buffer = source.addSourceBuffer(`video/mp4; codecs="${stream.codecs}"`);
        const append = (bytes) =>
          new Promise((resolve, reject) => {
            buffer.addEventListener('updateend', resolve, { once: true });
            buffer.addEventListener('error', reject, { once: true });
            buffer.appendBuffer(bytes);
          });
        await append(init);
        await append(data);
        const target = Math.min(Math.max(second, piece.t0 + 0.05), piece.t1 - 0.05);
        player.currentTime = target;
        await new Promise((resolve) => player.addEventListener('seeked', resolve, { once: true }));
        await new Promise((resolve) => setTimeout(resolve, 80));
        const canvas = document.createElement('canvas');
        canvas.width = player.videoWidth;
        canvas.height = player.videoHeight;
        if (!canvas.width || !canvas.height) continue;
        canvas.getContext('2d').drawImage(player, 0, 0);
        const jpeg = canvas.toDataURL('image/jpeg', 0.9);
        out.push({ t: Math.round(target), d: jpeg.slice(jpeg.indexOf(',') + 1) });
      } finally {
        player.remove();
        URL.revokeObjectURL(objectUrl);
      }
    }
    return out;
  }
  // Frames take seconds: a video changed meanwhile makes all of this the wrong one's.
  if (!stillHere()) return moved;
  let cover = String(video.pic || '');
  if (cover.startsWith('//')) cover = `https:${cover}`;
  if (cover.startsWith('http:')) cover = `https:${cover.slice(5)}`;
  return {
    ok: true,
    json3: JSON.stringify({ events }),
    lang: String(track.lan || ''),
    kind: machine(track) ? 'asr' : '',
    author: (video.owner && video.owner.name) || '',
    lengthSeconds: duration,
    cover,
    frames,
    stills,
    ms: Date.now() - started,
  };
}

function bilibiliVideoId(url) {
  try {
    const parsed = new URL(url);
    if (!/(^|\.)bilibili\.com$/.test(parsed.hostname)) return null;
    const match = parsed.pathname.match(
      // Signed-out visitors are redirected to /zh-Hans/video/…, /en/video/… and the like.
      /^\/(?:[a-z]{2}(?:-[A-Za-z]{2,4})?\/)?video\/(BV[0-9A-Za-z]+|av\d+)/,
    );
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/** The transcript of the Bilibili video in this tab; '' when there is none. */
async function getBilibiliTranscript(tab, wantStills = false, expected = null) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: readBilibiliSubtitles,
      args: [wantStills, expected],
    });
    const result = results && results[0] ? results[0].result : null;
    if (!result || !result.ok) return { transcript: '', reason: result?.reason || 'failed' };
    const transcript = U.captionTranscriptFromJson3(result.json3);
    const video = {
      videoAuthor: result.author || '',
      videoDuration: result.lengthSeconds ? U.durationString(result.lengthSeconds) : '',
      ...(result.cover ? { videoCover: result.cover } : {}),
      ...(result.frames && result.frames.length
        ? { videoFrames: JSON.stringify(result.frames) }
        : {}),
      ...(result.stills && result.stills.length
        ? { videoStills: JSON.stringify(result.stills) }
        : {}),
    };
    return transcript
      ? { transcript, video, lang: result.lang, kind: result.kind, ms: result.ms }
      : { transcript: '', reason: 'empty' };
  } catch {
    return { transcript: '', reason: 'failed' };
  }
}

/**
 * The transcript of the video in this tab (YouTube or Bilibili); '' when there is none.
 * Bilibili frames at full size are taken only when they can travel: background sending.
 */
/**
 * The video and part a saved address stands for, as the Bilibili reader compares them: a
 * missing ?p= is part 1.
 */
function bilibiliIdentity(url) {
  const id = bilibiliVideoId(url);
  if (!id) return null;
  let part = 1;
  try {
    part = Number(new URL(url).searchParams.get('p')) || 1;
  } catch {
    part = 1;
  }
  return { id: /^av/i.test(id) ? id.toLowerCase() : id, part };
}

/**
 * `forUrl`: the address of the video being saved. Its captions are read only while the tab
 * still shows that video; one the tab moved on to is not read for it.
 */
async function getPageTranscript(tab, settings = {}, forUrl = '') {
  const wantStills =
    settings.sendInBackground === true && !!U.parseBridgeCode(settings.obsidianBridge);
  const url = forUrl || tab?.url || '';
  if (tab?.id && bilibiliVideoId(url))
    return getBilibiliTranscript(tab, wantStills, bilibiliIdentity(url));
  return getYouTubeTranscript(tab, url);
}

/** The transcript of the YouTube video in this tab, from its player; '' when there is none. */
async function getYouTubeTranscript(tab, forUrl = '') {
  const videoId = youTubeVideoId(forUrl || tab?.url || '');
  if (!tab?.id || !videoId) return { transcript: '', reason: 'not-youtube' };
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: readPlayerCaptions,
      args: [videoId],
    });
    const result = results && results[0] ? results[0].result : null;
    if (!result || !result.ok) return { transcript: '', reason: result?.reason || 'failed' };
    const transcript = U.captionTranscriptFromJson3(result.json3);
    // What the backend would read with yt-dlp: uploader, duration_string, thumbnail.
    const video = {
      videoAuthor: result.author || '',
      videoDuration: result.lengthSeconds ? U.durationString(result.lengthSeconds) : '',
      videoCover: `https://i.ytimg.com/vi/${videoId}/${youTubeCoverSize(result.covers)}.jpg`,
    };
    return transcript
      ? { transcript, video, lang: result.lang, kind: result.kind, ms: result.ms }
      : { transcript: '', reason: 'empty' };
  } catch {
    return { transcript: '', reason: 'failed' };
  }
}

/**
 * The largest cover the player lists. Videos uploaded below 720p have no maxresdefault: that
 * address answers 404. Without a list, maxresdefault, which the plugin steps down from.
 */
function youTubeCoverSize(covers) {
  const list = Array.isArray(covers) ? covers : [];
  if (list.length === 0) return 'maxresdefault';
  return (
    ['maxresdefault', 'sddefault', 'hqdefault'].find((size) =>
      list.some((url) => typeof url === 'string' && url.includes(`/${size}.`)),
    ) || 'hqdefault'
  );
}

/** Operations that put the video into Obsidian, where the captions can be used. */
const CAPTION_OPERATIONS = ['create-pending-note', 'process-via-plugin', 'create-pending-rest'];

/** The given tab (where a shortcut was pressed), else the one in front now. */
async function getCurrentTabCapture(pressedOn = null) {
  const tab = pressedOn?.url ? pressedOn : await getCurrentTab();
  if (!tab || !tab.url) return null;
  const timestamp = await getTimestamp(tab.id);
  return normalizeCaptureItem({
    title: tab.title,
    url: timestamp !== null ? U.appendTimestamp(tab.url, timestamp) : tab.url,
    timestamp,
    sourceTabUrl: tab.url,
    source: 'current-tab',
  });
}

async function showToast(tabId, message) {
  if (!tabId) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (msg) => {
        const existing = document.getElementById('__obsidian_video_capture_toast');
        if (existing) existing.remove();
        const toast = document.createElement('div');
        toast.id = '__obsidian_video_capture_toast';
        toast.setAttribute('role', 'status');
        toast.textContent = msg;
        const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        Object.assign(toast.style, {
          position: 'fixed',
          left: '50%',
          bottom: '28px',
          zIndex: 2147483647,
          maxWidth: 'min(420px, calc(100vw - 32px))',
          padding: '10px 18px',
          borderRadius: '999px',
          background: dark ? 'rgba(44,44,46,.92)' : 'rgba(255,255,255,.92)',
          color: dark ? '#f5f5f7' : '#1d1d1f',
          boxShadow: dark
            ? '0 0 0 .5px rgba(255,255,255,.14), 0 8px 28px rgba(0,0,0,.45)'
            : '0 0 0 .5px rgba(0,0,0,.12), 0 8px 28px rgba(0,0,0,.16)',
          backdropFilter: 'blur(20px) saturate(170%)',
          WebkitBackdropFilter: 'blur(20px) saturate(170%)',
          font: '500 13px/18px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
          letterSpacing: '0',
          textAlign: 'center',
          transform: 'translateX(-50%)',
          pointerEvents: 'none',
        });
        document.documentElement.appendChild(toast);
        const ease = 'cubic-bezier(0.16, 1, 0.3, 1)';
        if (!still) {
          toast.animate(
            [
              { opacity: 0, transform: 'translate(-50%, 8px) scale(.98)' },
              { opacity: 1, transform: 'translate(-50%, 0) scale(1)' },
            ],
            { duration: 180, easing: ease },
          );
        }
        window.setTimeout(() => {
          toast
            .animate([{ opacity: 1 }, { opacity: 0 }], {
              duration: still ? 1 : 180,
              easing: 'ease-out',
              fill: 'forwards',
            })
            .finished.then(() => toast.remove());
        }, 2000);
      },
      args: [message],
    });
  } catch {
    // Some internal browser pages cannot be scripted.
  }
}

/** How long a hand-off tab may stay open before it is closed (Chrome closes it itself once
 * Obsidian has taken the link). */
const HANDOFF_TAB_MS = 3000;

/**
 * Opens an obsidian:// link: 'opened' when it was clicked in the page in front, 'requested'
 * when it went through a hand-off tab, where nothing confirms that Obsidian took it.
 * `handoffTab`: only the popup's lists (queue, page scan) may use one.
 */
async function openObsidianUri(uri, sourceTabUrl, { handoffTab = false } = {}) {
  const tab = await getCurrentTab();
  const wrongPage = () =>
    new Error(
      t('errPendingPage', [], 'Return to the original video page and save again to retry.'),
    );
  const cannotOpen = () =>
    new Error(
      t(
        'errNoTabForObsidian',
        [],
        'Obsidian cannot be opened from this page. Go to a web page and try again.',
      ),
    );
  const expected = sourceTabUrl && U.cleanVideoUrl(sourceTabUrl, { keepTimestamp: false });
  if (expected) {
    if (!tab?.id || U.cleanVideoUrl(tab.url, { keepTimestamp: false }) !== expected)
      throw wrongPage();
    // The injected function runs in the tab's isolated world, outside the service worker.
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['vendor/shared.global.js', 'utils.js'],
    });
    if (!(await clickLinkInTab(tab.id, uri, expected))) throw wrongPage();
    return 'opened';
  }
  let clicked = false;
  if (tab?.id) {
    try {
      clicked = await clickLinkInTab(tab.id, uri, null);
    } catch {
      // Pages no extension may script: about:blank, chrome://, the Web Store, PDFs, and tabs
      // the extension was not invoked on.
    }
  }
  if (clicked) return 'opened';
  if (!handoffTab) throw cannotOpen();
  // A queued video does not depend on the page in front. The page the person is using is
  // left alone: a background tab of the extension's own takes the link.
  let opened = null;
  try {
    opened = await chrome.tabs.create({ url: uri, active: false });
  } catch {
    opened = null;
  }
  if (!opened?.id) throw cannotOpen();
  setTimeout(() => {
    chrome.tabs.remove(opened.id).catch(() => undefined);
  }, HANDOFF_TAB_MS);
  return 'requested';
}

/** Click a link in the tab's page; false if the page is no longer the expected video. */
async function clickLinkInTab(tabId, uri, expected) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: (targetUri, expectedUrl) => {
      // The tab can navigate between query and execution.
      if (
        expectedUrl &&
        self.VideoCaptureUtils?.cleanVideoUrl(location.href, { keepTimestamp: false }) !==
          expectedUrl
      )
        return false;
      const link = document.createElement('a');
      link.href = targetUri;
      document.body.appendChild(link);
      link.click();
      link.remove();
      return true;
    },
    args: [uri, expected || null],
  });
  return Boolean(results[0]?.result);
}

function backendHeaders(settings) {
  return settings.n8nToken ? { 'X-Video-Summary-Token': settings.n8nToken } : {};
}

async function postJson(url, payload, headers = {}) {
  if (!url)
    throw new Error(t('errNoEndpoint', [], 'Paste the backend connection code in Settings first.'));
  const response = await self.fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let body = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Plain text response is fine.
  }
  if (!response.ok) {
    throw new Error(
      `HTTP ${response.status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`,
    );
  }
  return body;
}

async function putObsidianRestNote(settings, item) {
  if (!settings.obsidianRestToken)
    throw new Error(t('errRestToken', [], 'Enter the Obsidian REST token in Settings → Advanced.'));
  const protocol = settings.obsidianRestProtocol || 'https';
  const port = settings.obsidianRestPort || 27123;
  const title = U.sanitizeFilename(U.cleanTitle(item.title));
  const base = U.buildObsidianFilePath(settings.folder, title);
  const urlOf = (path) =>
    `${protocol}://127.0.0.1:${port}/vault/${path.split('/').map(encodeURIComponent).join('/')}`;
  const auth = { Authorization: `Bearer ${settings.obsidianRestToken}` };
  // PUT replaces a note: a name already taken gets " (2)", " (3)"… so nothing is overwritten.
  let filePath = `${base}.md`;
  for (let n = 2; ; n += 1) {
    const probe = await self.fetch(urlOf(filePath), { method: 'GET', headers: auth });
    if (probe.status === 404) break;
    if (!probe.ok) throw new Error(`Obsidian REST HTTP ${probe.status}`);
    if (n > 50) throw new Error(`Obsidian REST: ${base}.md and 49 numbered copies already exist`);
    filePath = `${base} (${n}).md`;
  }
  const url = urlOf(filePath);
  const response = await self.fetch(url, {
    method: 'PUT',
    headers: { ...auth, 'Content-Type': 'text/markdown' },
    body: U.buildPendingNoteContent(item, settings),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Obsidian REST HTTP ${response.status}: ${text}`);
  return { filePath, response: text };
}

/**
 * Hand a video to the Obsidian plugin over 127.0.0.1, so Obsidian is not brought forward.
 * 'sent'; 'closed' when nothing answers; 'skipped' without a pairing code or with an older
 * plugin. Unless sent, the link is used.
 */
async function sendToPluginInBackground(settings, item, { process }) {
  if (settings.sendInBackground !== true) return 'skipped';
  const bridge = U.parseBridgeCode(settings.obsidianBridge);
  if (!bridge) return 'skipped';
  // Without this the request fails like a closed Obsidian, and the obsidian:// link that
  // follows opens whichever vault has that name, not the one paired here.
  const allowed = chrome.permissions?.contains
    ? await chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] }).catch(() => true)
    : true;
  if (!allowed) {
    throw new Error(
      t(
        'errBridgePermission',
        [],
        'Background sending is not allowed yet. Open Settings in this extension and click Save to allow it.',
      ),
    );
  }
  let response;
  try {
    response = await self.fetch(`http://127.0.0.1:${bridge.port}/video-summary/capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Video-Summary-Token': bridge.token },
      body: JSON.stringify({
        ...Object.fromEntries(U.pluginCaptureParams(item, settings, { process })),
        // Full-size Bilibili frames: too large for an obsidian:// link, fine for this request.
        ...(item.transcript && item.videoStills ? { frame_images: item.videoStills } : {}),
      }),
    });
  } catch {
    return 'closed';
  }
  if (response.status === 401) {
    throw new Error(
      t(
        'errBridgeCode',
        [],
        'The Obsidian pairing code does not match. Copy it again from Video Summary settings in Obsidian.',
      ),
    );
  }
  if (response.status === 404) return 'skipped';
  if (!response.ok) throw new Error(`Obsidian HTTP ${response.status}`);
  return 'sent';
}

/** 'requested': the link went to a hand-off tab; nothing confirms that Obsidian took it. */
async function linkSent(operation, item, how) {
  const status = how === 'requested' ? 'requested' : 'success';
  await addHistory({ operation, title: item.title, url: item.url, status });
  return { operation, status, title: item.title };
}

async function transferOne(rawItem, operation, settings, sourceTabUrl, open = {}) {
  const item = normalizeCaptureItem(rawItem);
  if (settings.sendCaptions === false) {
    item.transcript = '';
    item.videoFrames = '';
    item.videoStills = '';
    item.videoCover = '';
  }
  const actionForPayload = operation === 'append-link' ? 'append-link' : 'process';

  let bridge = 'skipped';
  if (operation === 'create-pending-note' || operation === 'process-via-plugin') {
    const process = operation === 'process-via-plugin';
    bridge = await sendToPluginInBackground(settings, item, { process });
    if (bridge === 'sent') {
      await addHistory({ operation, title: item.title, url: item.url, status: 'success' });
      return { operation, status: 'success', title: item.title, background: true };
    }
  }
  if (operation === 'create-pending-note') {
    if (!settings.vaultName) throw vaultRequired(bridge === 'closed');
    const uri = U.buildObsidianNewUri(settings.vaultName, settings.folder, item, settings);
    return linkSent(operation, item, await openObsidianUri(uri, sourceTabUrl, open));
  }
  if (operation === 'process-via-plugin') {
    if (!settings.vaultName) throw vaultRequired(bridge === 'closed');
    const uri = U.buildObsidianProcessUri(settings.vaultName, item, settings);
    return linkSent(operation, item, await openObsidianUri(uri, sourceTabUrl, open));
  }

  if (operation === 'create-pending-rest') {
    const response = await putObsidianRestNote(settings, item);
    await addHistory({ operation, title: item.title, url: item.url, status: 'success' });
    return { operation, status: 'success', title: item.title, response };
  }

  if (operation === 'append-link') {
    if (!settings.vaultName || !settings.appendPath) {
      throw new Error(
        t('errAppendRequired', [], 'Enter the vault name and the list file in Settings.'),
      );
    }
    const uri = U.buildObsidianAppendUri(settings.vaultName, settings.appendPath, item);
    return linkSent(operation, item, await openObsidianUri(uri, sourceTabUrl, open));
  }

  if (operation === 'send-to-n8n') {
    const payload =
      settings.webhookFormat === 'legacy'
        ? U.buildLegacyBridgePayload(item, settings, actionForPayload)
        : U.buildUnifiedPayload(item, settings, actionForPayload);
    const response = await postJson(settings.n8nWebhookUrl, payload, backendHeaders(settings));
    const failed = U.backendError(response);
    if (failed) throw new Error(failed);
    await addHistory({ operation, title: item.title, url: item.url, status: 'success' });
    return { operation, status: 'success', title: item.title, response };
  }

  throw new Error(`Unknown operation: ${operation}`);
}

const COOKIE_SITES = {
  bilibili: { domain: 'bilibili.com', login: 'SESSDATA' },
  // X shows videos only to signed-in viewers, and Douyin often asks for a fresh login.
  x: { domain: 'x.com', login: 'auth_token' },
  douyin: { domain: 'douyin.com', login: 'sessionid' },
};

/** Send this browser's login cookies for one site to the user's own backend, for yt-dlp. */
async function syncCookies(platform) {
  const site = COOKIE_SITES[platform];
  if (!site) throw new Error('Unsupported site.');
  const settings = await getSettings();
  if (!settings.n8nToken)
    throw new Error(
      t('errNoBackendCode', [], 'Paste the backend connection code in Settings and save first.'),
    );
  if (!chrome.cookies)
    throw new Error(
      t(
        'errNoCookiePerm',
        [],
        'Cookie access was not allowed. Press the button again and allow it.',
      ),
    );
  const cookies = await chrome.cookies.getAll({ domain: site.domain });
  if (!cookies.some((cookie) => cookie.name === site.login)) {
    throw new Error(
      t(
        'errNotLoggedIn',
        [site.domain],
        `This browser is not signed in to ${site.domain}. Sign in at ${site.domain}, then sync.`,
      ),
    );
  }
  const body = await postJson(
    settings.n8nWebhookUrl,
    { name: 'save-cookies', metadata: { platform, cookies: U.buildNetscapeCookies(cookies) } },
    backendHeaders(settings),
  );
  return { count: Number(body?.cookies) || cookies.length };
}

async function transferMany(items, operation, sourceTabUrl, open = {}) {
  const settings = await getSettings();
  const results = [];
  const waiting = [];
  for (const original of items) {
    let item = original;
    try {
      // The popup's "current video" button: bring the captions of the page it came from.
      if (
        settings.sendCaptions !== false &&
        CAPTION_OPERATIONS.includes(operation) &&
        item?.source === 'current-tab' &&
        !item.transcript
      ) {
        const tab = await getCurrentTab();
        if (tab?.url && tab.url === item.sourceTabUrl) {
          const captions = await getPageTranscript(tab, settings, item.url);
          if (captions.transcript) {
            item = { ...item, transcript: captions.transcript, ...captions.video };
          }
        }
      } else if (
        settings.sendCaptions !== false &&
        CAPTION_OPERATIONS.includes(operation) &&
        !item?.transcript &&
        captionOrigin(item?.url)
      ) {
        // A queued or listed video that is not open: its captions are read in a background
        // tab, so the light tier can take it and it does not wait for a backend. Without
        // captions (or access to the site) the link goes on its own, as before.
        const captions = await captionsInBackgroundTab(
          item.url,
          settings,
          hasCaptionAccess(item.url),
        );
        if (captions.transcript) {
          item = { ...item, transcript: captions.transcript, ...captions.video };
        }
      }
      const result = await transferOne(item, operation, settings, sourceTabUrl, open);
      if (result.status === 'success') await forgetPending(item?.url);
      results.push(result);
    } catch (error) {
      const normalized = normalizeCaptureItem(item);
      await addHistory({
        operation,
        title: normalized.title,
        url: normalized.url,
        status: 'error',
        error: error.message,
      });
      if (error.needsVault) waiting.push(item);
      results.push({
        operation,
        status: 'error',
        title: normalized.title,
        error: error.message,
        ...(error.needsVault ? { needsVault: true } : {}),
      });
    }
  }
  if (waiting.length) await savePending(operation, waiting);
  return results;
}

async function scanVideosInTab(tabId) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const videos = [];
      const seen = new Set();

      const normalizeCandidateUrl = (rawUrl) => {
        try {
          const u = new URL(rawUrl, location.href);
          let path = u.pathname.replace(/\/$/, '');
          if (
            u.hostname.includes('bilibili') &&
            u.searchParams.get('bvid') &&
            !/\/video\/BV/i.test(path)
          ) {
            path = `/video/${u.searchParams.get('bvid')}`;
          }
          const params = [];
          if (u.searchParams.has('v')) params.push(`v=${u.searchParams.get('v')}`);
          if (u.searchParams.has('p')) params.push(`p=${u.searchParams.get('p')}`);
          if (u.searchParams.has('t')) params.push(`t=${u.searchParams.get('t')}`);
          return `${u.origin}${path}${params.length ? `?${params.join('&')}` : ''}`;
        } catch {
          return '';
        }
      };

      const add = (rawTitle, rawUrl) => {
        const title = String(rawTitle || '')
          .replace(/\s+/g, ' ')
          .trim();
        const url = normalizeCandidateUrl(rawUrl);
        if (!title || !url || seen.has(url)) return;
        if (title.length < 2) return;
        if (/^\d{1,4}\s*(个视频|videos?)$/i.test(title)) return;
        if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(title)) return;
        if (/^[\d:./\s万]+$/.test(title)) return;
        seen.add(url);
        videos.push({ title, url, checked: true, source: 'page-scan' });
      };

      if (location.hostname.includes('youtube')) {
        document.querySelectorAll('#video-title, a#video-title-link').forEach((el) => {
          const title = el.textContent || el.getAttribute('title') || el.getAttribute('aria-label');
          const link = el.closest('a') || el.querySelector('a');
          if (link?.href?.includes('/watch')) add(title, link.href);
        });
        document.querySelectorAll("a[href*='/watch?v='], a[href*='youtu.be/']").forEach((a) => {
          const title = a.getAttribute('title') || a.textContent || a.getAttribute('aria-label');
          add(title, a.href);
        });
      } else if (location.hostname.includes('bilibili')) {
        const selectors = [
          '.bili-video-card__info--tit',
          'h3.title',
          '.video-card-reco .title',
          '.video-card-common .title',
        ];
        document.querySelectorAll(selectors.join(',')).forEach((el) => {
          const title = el.textContent || el.getAttribute('title');
          const link =
            el.closest('a') ||
            el
              .closest('.bili-video-card, .video-card-reco, .video-card-common')
              ?.querySelector("a[href*='/video/BV'], a[href*='bvid=']");
          if (link?.href) add(title, link.href);
        });
        document.querySelectorAll("a[href*='/video/BV'], a[href*='bvid=']").forEach((a) => {
          const img = a.querySelector('img');
          const title = a.getAttribute('title') || img?.alt || a.textContent;
          add(title, a.href);
        });
      } else {
        document.querySelectorAll('a[href]').forEach((a) => {
          const href = a.href || '';
          if (
            !/(youtube\.com\/watch|youtu\.be\/|bilibili\.com\/video\/|douyin\.com|tiktok\.com)/i.test(
              href,
            )
          )
            return;
          const title = a.getAttribute('title') || a.textContent || a.getAttribute('aria-label');
          add(title, href);
        });
      }

      return videos.slice(0, 80);
    },
  });
  const raw = results && results[0] ? results[0].result : [];
  return Array.isArray(raw) ? raw.map(normalizeCaptureItem) : [];
}

async function addSelectedLinkToQueue(tab) {
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const hovered = document.querySelector('a:hover');
      if (hovered?.href) {
        return { url: hovered.href, title: hovered.textContent || hovered.title || 'Linked Video' };
      }
      const active = document.activeElement;
      if (active?.tagName === 'A' && active.href) {
        return { url: active.href, title: active.textContent || active.title || 'Linked Video' };
      }
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const anchor = selection.anchorNode;
        const element = anchor?.nodeType === Node.TEXT_NODE ? anchor.parentElement : anchor;
        const link = element?.closest ? element.closest('a') : null;
        if (link?.href)
          return { url: link.href, title: link.textContent || link.title || 'Linked Video' };
        const match = selection.toString().match(/https?:\/\/[^\s)]+/);
        if (match) return { url: match[0], title: 'Selected Link' };
      }
      return null;
    },
  });
  const found = results && results[0] ? results[0].result : null;
  if (!found?.url)
    return { added: false, count: (await getQueue()).length, error: 'No selected link found.' };
  return addToQueue({ ...found, source: 'selected-link', sourceTabUrl: tab.url });
}

async function copyTimestampMarkdown(tab) {
  const capture = await getCurrentTabCapture();
  if (!capture) throw new Error('No current tab to copy.');
  const text = U.buildMarkdownLink(capture);
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (value) => navigator.clipboard.writeText(value),
    args: [text],
  });
  await showToast(tab.id, t('toastCopied', [], 'Timestamped link copied'));
  return text;
}

/**
 * The video a right-clicked link points to, when it is not the page's own video: a thumbnail on
 * a home page, a search result or a sidebar. Its title is read from the link on the page.
 */
async function linkedVideoCapture(info, tab) {
  const link = info?.linkUrl || '';
  // YouTube and Bilibili links count only when they name a video (not a channel or the feed).
  const site = /(^|\.)(youtube\.com|youtu\.be|bilibili\.com)$/i;
  let host = '';
  try {
    host = new URL(link).hostname;
  } catch {
    return null;
  }
  const isVideo = site.test(host)
    ? !!(youTubeVideoId(link) || bilibiliVideoId(link))
    : U.isVideoUrl(link);
  if (!isVideo) return null;
  const plain = (url) => U.cleanVideoUrl(url || '', { keepTimestamp: false });
  if (plain(link) === plain(tab?.url)) return null;
  let title = '';
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [link],
      func: (href) => {
        const target = new URL(href, location.href);
        const same = (a) => {
          try {
            const url = new URL(a.href, location.href);
            return (
              url.pathname === target.pathname && url.search.includes(target.search.slice(1, 14))
            );
          } catch {
            return false;
          }
        };
        const names = Array.from(document.querySelectorAll('a[href]'))
          .filter(same)
          .map(
            (a) => a.getAttribute('title') || a.getAttribute('aria-label') || a.textContent || '',
          )
          .map((text) => text.replace(/\s+/g, ' ').trim())
          .filter((text) => text.length > 1 && !/^\d{1,2}(:\d{2}){1,2}$/.test(text));
        return names.sort((a, b) => b.length - a.length)[0] || '';
      },
    });
    title = (results && results[0] && results[0].result) || '';
  } catch {
    title = '';
  }
  return normalizeCaptureItem({
    title: title.slice(0, 200),
    url: link,
    sourceTabUrl: tab?.url || '',
    source: 'context-link',
  });
}

function safeHost(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The site whose pages carry this video's captions, or '' for a link that has none to read. */
function captionOrigin(link) {
  if (!link || !(youTubeVideoId(link) || bilibiliVideoId(link))) return '';
  return /bilibili\.com/i.test(safeHost(link))
    ? 'https://www.bilibili.com/*'
    : 'https://www.youtube.com/*';
}

/** Access to that site was granted earlier (in the popup, when the send was clicked). */
async function hasCaptionAccess(link) {
  const origin = captionOrigin(link);
  if (!origin || !chrome.permissions?.contains) return false;
  try {
    return await chrome.permissions.contains({ origins: [origin] });
  } catch {
    return false;
  }
}

/**
 * Captions read on the video's own page, for a video queued there: kept with the link so the
 * light tier can summarize it later without a backend. Nothing changes when there are none.
 */
async function withPageCaptions(item, tab, settings) {
  if (settings.sendCaptions === false || item.transcript || !tab?.id) return item;
  const plain = (url) => U.cleanVideoUrl(url || '', { keepTimestamp: false });
  if (plain(tab.url) !== plain(item.url)) return item;
  const captions = await getPageTranscript(tab, settings, item.url);
  return captions.transcript
    ? { ...item, transcript: captions.transcript, ...captions.video }
    : item;
}

/**
 * Asks for access to the site a right-clicked video link is on, so its captions can be read in
 * a background tab. Called first thing in the click handler: Chrome shows the question only
 * while the click still counts as the person's action. Already granted: answers true at once.
 */
function linkAccess(info) {
  const origin = captionOrigin(info?.linkUrl || '');
  if (!origin) return Promise.resolve(false);
  try {
    return chrome.permissions.request({ origins: [origin] }).catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

/**
 * Captions of a video that is not open: it is opened in a muted background tab, its player
 * is read the same way as on a page you are watching, and the tab is closed. Reading another
 * tab needs access to that site: `access` is the answer to asking for it (see linkAccess).
 */
async function captionsInBackgroundTab(url, settings, access) {
  try {
    if (!(await access)) return { transcript: '', reason: 'no-access' };
  } catch {
    return { transcript: '', reason: 'no-access' };
  }
  let opened = null;
  try {
    opened = await chrome.tabs.create({ url, active: false });
    await chrome.tabs.update(opened.id, { muted: true }).catch(() => undefined);
    for (let i = 0; i < 50; i += 1) {
      const current = await chrome.tabs.get(opened.id);
      if (current.status === 'complete') break;
      await sleep(300);
    }
    // The player may still be starting: a page without one yet is asked again.
    let captions = { transcript: '', reason: 'failed' };
    for (let attempt = 0; attempt < 4; attempt += 1) {
      captions = await getPageTranscript({ ...opened, url }, settings, url);
      if (captions.transcript || !['no-player', 'failed'].includes(captions.reason)) break;
      await sleep(1500);
    }
    return captions;
  } catch {
    return { transcript: '', reason: 'failed' };
  } finally {
    if (opened?.id) chrome.tabs.remove(opened.id).catch(() => undefined);
  }
}

async function runQuickAction(tab, info, access = Promise.resolve(false)) {
  const settings = await getSettings();
  // A right-clicked thumbnail sends its own video, its captions read in a background tab.
  const linked = await linkedVideoCapture(info, tab);
  // The tab the shortcut or menu was used on, so its link and its captions belong together.
  const capture = linked || (await getCurrentTabCapture(tab));
  if (!capture) throw new Error('No current tab to capture.');
  // A YouTube or Bilibili page that is not a video (home, a channel, search) has nothing to send.
  if (!linked && /(^|\.)(youtube\.com|bilibili\.com)$/i.test(safeHost(capture.url))) {
    if (!youTubeVideoId(capture.url) && !bilibiliVideoId(capture.url)) {
      throw new Error(
        t(
          'errNoVideoHere',
          [],
          'This page is not a video. Right-click a video thumbnail and choose Send this video.',
        ),
      );
    }
  }
  const wantCaptions =
    settings.sendCaptions !== false &&
    (CAPTION_OPERATIONS.includes(settings.quickAction) || settings.quickAction === 'queue');
  if (wantCaptions && linked) {
    await showToast(tab.id, t('toastReadingCaptions', [], 'Reading the captions…'));
    const captions = await captionsInBackgroundTab(linked.url, settings, access);
    if (captions.transcript)
      Object.assign(capture, { transcript: captions.transcript }, captions.video);
  } else if (wantCaptions) {
    const captions = await getPageTranscript(tab, settings, capture.url);
    if (captions.transcript)
      Object.assign(capture, { transcript: captions.transcript }, captions.video);
  }
  if (settings.quickAction === 'queue') {
    const result = await addToQueue(capture);
    await showToast(tab.id, queuedToast(result));
    return result;
  }
  let result;
  try {
    result = await transferOne(capture, settings.quickAction, settings);
  } catch (error) {
    if (!error.needsVault) throw error;
    // The first press without a vault name: open Settings on that field, send once it is saved.
    await savePending(settings.quickAction, [capture]);
    await localSet({ target_tab: 'settings' });
    await showToast(
      tab.id,
      t('toastNeedsVault', [], 'Enter your vault name in the extension to send this video.'),
    );
    chrome.action.openPopup().catch(() => {});
    return { operation: settings.quickAction, status: 'needs-vault', title: capture.title };
  }
  if (result.status === 'success') await forgetPending(capture.url);
  await showToast(
    tab.id,
    result.status !== 'success'
      ? t('toastFailed', [], 'Not sent. Open the extension to see why.')
      : capture.transcript
        ? t('toastSentCaptions', [], 'Sent with captions')
        : t('toastSent', [], 'Sent'),
  );
  return result;
}

async function createContextMenus() {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: 'capture-current',
    title: t('menuCapture', [], 'Quick capture current page'),
    // On a link too: a thumbnail on a home page sends the video it links to.
    contexts: ['page', 'video', 'link'],
  });
  chrome.contextMenus.create({
    id: 'append-current',
    title: t('menuAppend', [], 'Append current page'),
    contexts: ['page', 'video'],
  });
  chrome.contextMenus.create({
    id: 'queue-current',
    title: t('menuQueue', [], 'Add current page to queue'),
    contexts: ['page', 'video'],
  });
  chrome.contextMenus.create({
    id: 'queue-link',
    title: t('menuQueueLink', [], 'Add link to queue'),
    contexts: ['link'],
  });
  chrome.contextMenus.create({
    id: 'copy-timestamp',
    title: t('menuCopy', [], 'Copy timestamp link'),
    contexts: ['page', 'video'],
  });
}

chrome.runtime.onInstalled.addListener((details) => {
  createContextMenus().catch(console.error);
  // 'install' only on a first install in this profile; updates report 'update'.
  if (details?.reason === 'install') return localSet({ [FRESH_INSTALL_KEY]: true });
  return undefined;
});

chrome.runtime.onStartup.addListener(() => {
  createContextMenus().catch(console.error);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Before anything awaits: see linkAccess.
  const access = info.menuItemId === 'capture-current' ? linkAccess(info) : Promise.resolve(false);
  (async () => {
    if (!tab?.id) return;
    if (info.menuItemId === 'capture-current') {
      await runQuickAction(tab, info, access);
    } else if (info.menuItemId === 'append-current') {
      const capture = await getCurrentTabCapture(tab);
      await transferMany([capture], 'append-link');
      await showToast(tab.id, t('toastAppended', [], 'Appended to your list'));
    } else if (info.menuItemId === 'queue-current') {
      const capture = await getCurrentTabCapture(tab);
      const result = await addToQueue(capture);
      await showToast(tab.id, queuedToast(result));
    } else if (info.menuItemId === 'queue-link' && info.linkUrl) {
      const result = await addToQueue({
        title: 'Linked Video',
        url: info.linkUrl,
        source: 'context-link',
        sourceTabUrl: tab.url,
      });
      await showToast(tab.id, queuedToast(result));
    } else if (info.menuItemId === 'copy-timestamp') {
      await copyTimestampMarkdown(tab);
    }
  })().catch((error) =>
    showToast(tab?.id, t('toastError', [error.message], `Video Summary Capture: ${error.message}`)),
  );
});

chrome.commands.onCommand.addListener((command, pressedOn) => {
  let tab = null;
  (async () => {
    // Chrome passes the tab the shortcut was pressed on; the front tab may have changed since.
    tab = pressedOn?.url ? pressedOn : await getCurrentTab();
    if (!tab) return;
    if (command === 'capture_current_video') {
      await runQuickAction(tab);
    } else if (command === 'append_current_video') {
      const capture = await getCurrentTabCapture(tab);
      await transferMany([capture], 'append-link');
      await showToast(tab.id, t('toastAppended', [], 'Appended to your list'));
    } else if (command === 'queue_current_video') {
      const capture = await getCurrentTabCapture(tab);
      const result = await addToQueue(await withPageCaptions(capture, tab, await getSettings()));
      await localSet({ target_tab: 'queue' });
      await showToast(tab.id, queuedToast(result));
      chrome.action.openPopup().catch(() => {});
    } else if (command === 'open_batch_view') {
      await localSet({ target_tab: 'batch' });
      chrome.action.openPopup().catch(() => {});
    } else if (command === 'copy_timestamp_link') {
      await copyTimestampMarkdown(tab);
    } else if (command === 'queue_selected_link') {
      const result = await addSelectedLinkToQueue(tab);
      await showToast(
        tab.id,
        result.added ? `Queued (${result.count})` : result.error || 'Already queued',
      );
    }
  })().catch((error) => {
    console.error('[Obsidian Video Capture]', error);
    // The shortcut has no popup to show the reason in: say it on the page.
    if (command === 'capture_current_video' && tab?.id) {
      showToast(
        tab.id,
        t('toastError', [error.message], `Video Summary Capture: ${error.message}`),
      );
    }
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'GET_STATE': {
        sendResponse({
          ok: true,
          settings: await getSettings(),
          queue: await getQueue(),
          history: await getHistory(),
          current: await getCurrentTabCapture(),
          targetTab: (await localGet(['target_tab'])).target_tab || '',
          pending: await getPending().then((p) => (p ? { count: p.items.length } : null)),
        });
        await localSet({ target_tab: '' });
        return;
      }
      case 'SEND_PENDING':
        sendResponse({ ok: true, results: await sendPending() });
        return;
      case 'SYNC_COOKIES':
        sendResponse({ ok: true, result: await syncCookies(message.platform) });
        return;
      case 'SAVE_SETTINGS':
        sendResponse({ ok: true, settings: await setSettings(message.settings || {}) });
        return;
      case 'SCAN_CURRENT_PAGE': {
        const tab = await getCurrentTab();
        if (!tab?.id) throw new Error('No current tab.');
        sendResponse({ ok: true, items: await scanVideosInTab(tab.id) });
        return;
      }
      case 'TRANSFER_ITEMS':
        sendResponse({
          ok: true,
          // From the popup's lists: a page in front that cannot take the link is not needed.
          results: await transferMany(message.items || [], message.operation, undefined, {
            handoffTab: true,
          }),
        });
        return;
      case 'QUEUE_ADD':
        sendResponse({ ok: true, result: await addToQueue(message.item) });
        return;
      case 'QUEUE_ADD_MANY': {
        const results = [];
        const settings = await getSettings();
        const tab = await getCurrentTab();
        for (const item of message.items || []) {
          // The video open in front keeps its captions; others are read when they are sent.
          const withCaptions =
            item?.source === 'current-tab' ? await withPageCaptions(item, tab, settings) : item;
          results.push(await addToQueue(withCaptions));
        }
        sendResponse({ ok: true, results, queue: await getQueue() });
        return;
      }
      case 'QUEUE_REMOVE':
        sendResponse({ ok: true, queue: await removeFromQueue(message.url) });
        return;
      case 'QUEUE_CLEAR':
        sendResponse({ ok: true, queue: await clearQueue() });
        return;
      case 'HISTORY_CLEAR':
        sendResponse({ ok: true, history: await clearHistory() });
        return;
      case 'COPY_TIMESTAMP_LINK': {
        const tab = await getCurrentTab();
        if (!tab?.id) throw new Error('No current tab.');
        sendResponse({ ok: true, text: await copyTimestampMarkdown(tab) });
        return;
      }
      default:
        sendResponse({ ok: false, error: 'Unknown message type.' });
    }
  })().catch((error) => {
    sendResponse({ ok: false, error: error.message });
  });
  return true;
});
