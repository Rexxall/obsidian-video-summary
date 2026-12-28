import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CAPTURE_STORE_URL,
  type SavedSetupState,
  type TurnedAway,
  backendEverWorked,
  backendNeverSetUp,
  asksForModel,
  awayAfterSubmit,
  describeTurnedAway,
  installUnfinished,
  localFilesField,
  mergeTurnedAway,
  noBackendActions,
  nothingInstalled,
  overlayInset,
  pastePlan,
  revealOffset,
  routeJob,
  setupFactsOf,
  withoutCaptured,
} from '../src/core/NoBackendPaths';
import { setInterfaceLanguage, tr } from '../src/utils/i18n';

void test('a backend counts as never set up only with no connection, no backend folder and the light tier on', () => {
  const fresh = { liteEnabled: true, hasBackend: false, backendDir: '' };
  assert.equal(backendNeverSetUp(fresh), true);
  assert.equal(backendNeverSetUp({ ...fresh, backendDir: '   ' }), true);
  // A connection code or a changed address: an existing backend that may be off or installing.
  assert.equal(backendNeverSetUp({ ...fresh, hasBackend: true }), false);
  // A backend folder written by the installer or adopted from the start script.
  assert.equal(backendNeverSetUp({ ...fresh, backendDir: '/srv/vs-backend' }), false);
  // The light tier switched off is a stored choice for the backend: keep the old path.
  assert.equal(backendNeverSetUp({ ...fresh, liteEnabled: false }), false);
});

void test('saved settings of every shape keep the old path unless nothing points at a backend', () => {
  const never = (saved: SavedSetupState, hasBackend = false) =>
    backendNeverSetUp(setupFactsOf(saved, hasBackend));
  // A fresh install: defaults, no records.
  const fresh: SavedSetupState = {
    liteTierEnabled: true,
    backendDirPath: '',
    preflightCheckEnabled: true,
    history: [],
    webhookHistory: [],
  };
  assert.equal(never(fresh), true);
  // Saved by 2.12.5: no liteTierEnabled or backendDirPath key at all, check before processing on.
  assert.equal(never({ preflightCheckEnabled: true, history: [], webhookHistory: [] }), true);
  // A connection code (hasBackend), a backend folder, the light tier off.
  assert.equal(never(fresh, true), false);
  assert.equal(never({ ...fresh, backendDirPath: '/srv/vs-backend' }), false);
  assert.equal(never({ ...fresh, liteTierEnabled: false }), false);
  // Check before processing off: 2.17.0 sent links straight to the default address, and it worked.
  assert.equal(never({ ...fresh, preflightCheckEnabled: false }), false);
  assert.equal(never({ preflightCheckEnabled: false }), false);
  // A backend result kept from an earlier job.
  assert.equal(never({ ...fresh, webhookHistory: [{ timestamp: 1 }] }), false);
  // An info-only run finished: only the backend does those.
  assert.equal(never({ ...fresh, history: [{ result: 'success', mode: 'info-only' }] }), false);
  // Light-tier runs and failures are no sign of a backend.
  assert.equal(
    never({
      ...fresh,
      history: [
        { result: 'success', mode: 'summary' },
        { result: 'error', mode: 'info-only' },
      ],
    }),
    true,
  );
});

void test('backend records are read defensively from damaged saves', () => {
  assert.equal(backendEverWorked({}), false);
  assert.equal(
    backendEverWorked({ history: [null as unknown as { result?: string }], webhookHistory: [] }),
    false,
  );
});

void test('turned-away inputs say what kind they are and whether the extension can send them', () => {
  const yt = describeTurnedAway(
    [{ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
    'summary',
  );
  assert.deepEqual(
    { ...yt },
    {
      count: 1,
      local: false,
      capture: true,
      youtube: true,
      urls: ['https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
      files: [],
    },
  );

  const bili = describeTurnedAway(
    [{ url: 'https://www.bilibili.com/video/BV1xx411c7mD' }],
    'summary',
  );
  assert.equal(bili.capture, true);
  assert.equal(bili.youtube, false);

  const other = describeTurnedAway(
    [{ url: 'https://www.tiktok.com/@someone/video/7300000000000000000' }],
    'summary',
  );
  assert.equal(other.capture, false);
  assert.equal(other.local, false);

  const file = describeTurnedAway([{ localFile: 'lecture-01.mp4' }], 'summary');
  assert.equal(file.local, true);
  assert.equal(file.capture, false);
  assert.deepEqual(file.urls, []);

  // Info-only never goes to the light tier, so the extension cannot help there.
  const info = describeTurnedAway([{ url: 'https://youtu.be/dQw4w9WgXcQ' }], 'info-only');
  assert.equal(info.capture, false);

  // Transcript-only needs no summary model, so the card does not ask for one.
  const plain = describeTurnedAway([{ url: 'https://youtu.be/dQw4w9WgXcQ' }], 'transcript-only');
  assert.equal(plain.modelFree, true);
  assert.equal(yt.modelFree, undefined);
});

void test('the card offers at most three actions, the extension first wherever it can send the video', () => {
  const yt = describeTurnedAway([{ url: 'https://youtu.be/dQw4w9WgXcQ' }], 'summary');
  assert.deepEqual(noBackendActions(yt, true), ['extension', 'paste', 'backend']);
  assert.deepEqual(noBackendActions(yt, false), ['extension', 'model', 'backend']);

  const other = describeTurnedAway(
    [{ url: 'https://www.tiktok.com/@someone/video/7300000000000000000' }],
    'summary',
  );
  assert.deepEqual(noBackendActions(other, true), ['paste', 'backend']);
  assert.deepEqual(noBackendActions(other, false), ['model', 'paste', 'backend']);

  const file = describeTurnedAway([{ localFile: 'a.mp4' }], 'summary');
  assert.deepEqual(noBackendActions(file, true), ['paste', 'backend']);

  // Info-only needs the backend whatever model there is.
  const info = describeTurnedAway([{ url: 'https://youtu.be/dQw4w9WgXcQ' }], 'info-only');
  assert.deepEqual(noBackendActions(info, false), ['backend']);
});

void test('the extension link is its store page', () => {
  assert.match(CAPTURE_STORE_URL, /^https:\/\/chromewebstore\.google\.com\/detail\//);
});

void test('tr gives Japanese only where a string has it, and English otherwise', () => {
  try {
    setInterfaceLanguage('ja');
    assert.equal(tr('中', 'en', '日'), '日');
    assert.equal(tr('中', 'en'), 'en');
    setInterfaceLanguage('en');
    assert.equal(tr('中', 'en', '日'), 'en');
    setInterfaceLanguage('zh-TW');
    assert.equal(tr('中', 'en', '日'), '中');
  } finally {
    setInterfaceLanguage('zh');
  }
});

void test('a job goes to the light tier, the backend, a model wait, or is not queued', () => {
  // A backend was set up: whatever the light tier does not take goes there, as before.
  assert.equal(routeJob({ lite: true }, false), 'lite');
  assert.equal(routeJob({ lite: false, why: 'no-key' }, false), 'backend');
  assert.equal(routeJob({ lite: false, why: 'no-transcript' }, false), 'backend');
  // No backend ever set up: a transcript waits for a model, the rest are not queued.
  assert.equal(routeJob({ lite: true }, true), 'lite');
  assert.equal(routeJob({ lite: false, why: 'no-key' }, true), 'model');
  for (const why of ['no-transcript', 'local', 'mode', 'reprocess'] as const) {
    assert.equal(routeJob({ lite: false, why }, true), 'away', why);
  }
});

void test('turned-away local files keep their names, to be put back in the box', () => {
  const mixed = describeTurnedAway(
    [
      { localFile: 'lecture-01.mp4' },
      { url: 'https://www.tiktok.com/@someone/video/7300000000000000000' },
    ],
    'summary',
  );
  assert.deepEqual(mixed.files, ['lecture-01.mp4']);
  assert.deepEqual(mixed.urls, ['https://www.tiktok.com/@someone/video/7300000000000000000']);
});

void test('a note run from the library or the extension is not offered the paste box', () => {
  const yt = describeTurnedAway([{ url: 'https://youtu.be/dQw4w9WgXcQ' }], 'summary', {
    fromNote: true,
  });
  assert.equal(yt.fromNote, true);
  assert.deepEqual(noBackendActions(yt, true), ['extension', 'backend']);
  assert.deepEqual(noBackendActions(yt, false), ['extension', 'model', 'backend']);

  const other = describeTurnedAway(
    [{ url: 'https://www.tiktok.com/@someone/video/7300000000000000000' }],
    'summary',
    {
      fromNote: true,
    },
  );
  assert.deepEqual(noBackendActions(other, true), ['backend']);
  assert.deepEqual(noBackendActions(other, false), ['backend']);

  const file = describeTurnedAway([{ localFile: 'a.mp4' }], 'summary', { fromNote: true });
  assert.deepEqual(noBackendActions(file, false), ['backend']);
});

void test('notes turned away one after another add up on one card', () => {
  const a = describeTurnedAway(
    [{ url: 'https://www.tiktok.com/@someone/video/7300000000000000000' }],
    'summary',
    {
      fromNote: true,
    },
  );
  const b = describeTurnedAway([{ url: 'https://youtu.be/dQw4w9WgXcQ' }], 'summary', {
    fromNote: true,
  });
  const c = describeTurnedAway([{ localFile: 'a.mp4' }], 'summary', { fromNote: true });
  const all = mergeTurnedAway(mergeTurnedAway(a, b), c);
  assert.equal(all.count, 3);
  assert.equal(all.capture, true);
  assert.equal(all.youtube, true);
  assert.equal(all.local, true);
  assert.equal(all.fromNote, true);
  assert.deepEqual(all.urls, [
    'https://www.tiktok.com/@someone/video/7300000000000000000',
    'https://youtu.be/dQw4w9WgXcQ',
  ]);
  assert.deepEqual(all.files, ['a.mp4']);
  assert.equal(all.infoOnly, undefined);
});

void test('the same note turned away twice in a row counts once', () => {
  const a = describeTurnedAway(
    [{ url: 'https://www.tiktok.com/@someone/video/7300000000000000000' }],
    'summary',
    {
      fromNote: true,
    },
  );
  const again = mergeTurnedAway(a, a);
  assert.equal(again.count, 1);
  assert.deepEqual(again.urls, ['https://www.tiktok.com/@someone/video/7300000000000000000']);
  const file = describeTurnedAway([{ localFile: 'a.mp4' }], 'summary', { fromNote: true });
  assert.equal(mergeTurnedAway(mergeTurnedAway(a, file), file).count, 2);
});

void test('turned-away files go back into the one-line field, comma separated, once each', () => {
  const away = describeTurnedAway(
    [
      { url: 'https://vimeo.com/1', localFile: 'a.mp4' },
      { url: 'https://vimeo.com/2', localFile: 'a.mp4' },
      { localFile: 'b.mp4' },
    ],
    'summary',
  );
  assert.equal(localFilesField(away), 'a.mp4, b.mp4');
  assert.equal(localFilesField(null), '');
});

void test('only a card that offers Choose a model waits for one', () => {
  const link = describeTurnedAway([{ url: 'https://youtu.be/dQw4w9WgXcQ' }], 'summary');
  assert.equal(asksForModel(link), true);
  // Transcript-only needs no summary model, so its card never offers one.
  const modelFree = describeTurnedAway(
    [{ url: 'https://youtu.be/dQw4w9WgXcQ' }],
    'transcript-only',
  );
  assert.equal(asksForModel(modelFree), false);
  const other = describeTurnedAway([{ url: 'https://vimeo.com/1' }], 'summary', { fromNote: true });
  assert.equal(asksForModel(other), false);
});

void test('a page not read for want of a model asks for one, not for a backend', () => {
  const page = describeTurnedAway([{ url: 'https://example.com/post' }], 'summary', {
    pagesUnread: true,
  });
  assert.equal(page.page, true);
  assert.equal(page.unsupported, undefined);
  assert.deepEqual(noBackendActions(page, false), ['model']);
  assert.deepEqual(noBackendActions(page, true), ['model']);
  assert.equal(asksForModel(page), true);
  // A media file on such a site is not a page: the light tier would not read it either.
  const media = describeTurnedAway([{ url: 'https://example.com/a.mp4' }], 'summary', {
    pagesUnread: true,
  });
  assert.equal(media.page, undefined);
  assert.equal(media.unsupported, true);
  // Info-only never reads a page: the site is simply not supported.
  const info = describeTurnedAway([{ url: 'https://example.com/post' }], 'info-only', {
    pagesUnread: true,
  });
  assert.equal(info.page, undefined);
  assert.equal(info.unsupported, true);
  // A page and a video: the usual card.
  const mixed = describeTurnedAway(
    [{ url: 'https://example.com/post' }, { url: 'https://youtu.be/dQw4w9WgXcQ' }],
    'summary',
    { pagesUnread: true },
  );
  assert.equal(mixed.page, undefined);
  assert.equal(
    mergeTurnedAway(page, describeTurnedAway([{ url: 'https://example.com/b' }], 'summary')).page,
    undefined,
  );
});

void test('a site the backend does not take is offered only the paste box', () => {
  for (const url of ['https://example.com/watch/12345', 'https://vimeo.com/76979871']) {
    const away = describeTurnedAway([{ url }], 'summary');
    assert.equal(away.unsupported, true, url);
    assert.deepEqual(noBackendActions(away, true), ['paste']);
    assert.deepEqual(noBackendActions(away, false), ['model', 'paste']);
    assert.equal(asksForModel(away), true);
    // Run from a note or info-only: nothing would help, so nothing is offered.
    const note = describeTurnedAway([{ url }], 'summary', { fromNote: true });
    assert.deepEqual(noBackendActions(note, false), []);
    assert.equal(asksForModel(note), false);
    assert.deepEqual(noBackendActions(describeTurnedAway([{ url }], 'info-only'), true), []);
  }
  // Supported sites, short links included, and local files still get the backend.
  for (const url of [
    'https://www.tiktok.com/@someone/video/7300000000000000000',
    'https://b23.tv/abc123',
    'https://vm.tiktok.com/ZM123/',
    'youtube.com/watch?v=dQw4w9WgXcQ',
  ]) {
    assert.equal(describeTurnedAway([{ url }], 'summary').unsupported, undefined, url);
  }
  assert.equal(describeTurnedAway([{ localFile: 'a.mp4' }], 'summary').unsupported, undefined);
  // One supported link in the set: the backend is still worth setting up.
  const mixed = describeTurnedAway(
    [{ url: 'https://example.com/a' }, { url: 'https://youtu.be/dQw4w9WgXcQ' }],
    'summary',
  );
  assert.equal(mixed.unsupported, undefined);
  const both = mergeTurnedAway(
    describeTurnedAway([{ url: 'https://example.com/a' }], 'summary', { fromNote: true }),
    describeTurnedAway([{ url: 'https://example.com/b' }], 'summary', { fromNote: true }),
  );
  assert.equal(both.unsupported, true);
});

void test('the card is brought into view below the sticky bar, and left alone when it shows', () => {
  // View 400 high, bar 44 high.
  assert.equal(revealOffset({ top: 120, bottom: 300 }, 400, 44), 0);
  // Below the fold: scroll just enough for its bottom, with a little room.
  assert.equal(revealOffset({ top: 380, bottom: 560 }, 400, 44), 168);
  // Under the bar: its title goes right below the bar.
  assert.equal(revealOffset({ top: 20, bottom: 200 }, 400, 44), -32);
  // Taller than the room: the title goes right below the bar, not the bottom.
  assert.equal(revealOffset({ top: 380, bottom: 800 }, 400, 44), 328);
});

void test('the card clears what floats over the bottom of the view, such as the status bar', () => {
  // 30 px covered at the bottom: the card's bottom stops above it.
  assert.equal(revealOffset({ top: 380, bottom: 560 }, 400, 44, 30), 198);
  // Shown whole but its last row under the overlay: still scrolled up.
  assert.equal(revealOffset({ top: 200, bottom: 390 }, 400, 44, 30), 28);
  // Clear of it: left alone.
  assert.equal(revealOffset({ top: 120, bottom: 300 }, 400, 44, 30), 0);
  // Taller than the room above the overlay: the title still goes under the bar.
  assert.equal(revealOffset({ top: 380, bottom: 700 }, 400, 44, 30), 328);
  // No sticky bar (translucent window): the title goes to the top.
  assert.equal(revealOffset({ top: -100, bottom: 80 }, 400, 0), -108);
});

void test('the overlay inset is how far a floating element covers the bottom of the view', () => {
  const view = { left: 700, right: 990, top: 420, bottom: 780 };
  // The status bar at the bottom right, over the panel.
  assert.equal(overlayInset(view, { left: 800, right: 1024, top: 752, bottom: 780 }), 28);
  // Below the view or beside it: nothing covered.
  assert.equal(overlayInset(view, { left: 800, right: 1024, top: 790, bottom: 812 }), 0);
  assert.equal(overlayInset(view, { left: 0, right: 600, top: 752, bottom: 780 }), 0);
  // Hidden (zero size) or absent.
  assert.equal(overlayInset(view, { left: 0, right: 0, top: 0, bottom: 0 }), 0);
  assert.equal(overlayInset(view, null), 0);
  // Never more than the view itself.
  assert.equal(overlayInset(view, { left: 700, right: 990, top: 100, bottom: 800 }), 360);
});

void test('a well-known video site the backend does not take is unsupported, not a page', () => {
  for (const url of [
    'https://vimeo.com/76979871',
    'https://www.dailymotion.com/video/x8abc12',
    'https://www.twitch.tv/videos/123456789',
    'https://www.nicovideo.jp/watch/sm9',
  ]) {
    const away = describeTurnedAway([{ url }], 'summary', { pagesUnread: true });
    assert.equal(away.unsupported, true, url);
    assert.equal(away.page, undefined, url);
    assert.deepEqual(noBackendActions(away, false), ['model', 'paste'], url);
    assert.deepEqual(noBackendActions(away, true), ['paste'], url);
  }
  // An ordinary article stays on the page path.
  const article = describeTurnedAway([{ url: 'https://example.com/blog/post' }], 'summary', {
    pagesUnread: true,
  });
  assert.equal(article.page, true);
  assert.equal(article.unsupported, undefined);
});

void test('a video the extension sent leaves the card; the card goes when nothing is left', () => {
  const two = describeTurnedAway(
    [
      { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      { url: 'https://youtu.be/aaaaaaaaaaa' },
    ],
    'summary',
  );
  // The extension sends the page's own address, with its own query: still the same video.
  const left = withoutCaptured(two, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s');
  assert.deepEqual(left?.urls, ['https://youtu.be/aaaaaaaaaaa']);
  assert.equal(left?.count, 1);
  assert.equal(withoutCaptured(left, 'https://www.youtube.com/watch?v=aaaaaaaaaaa'), null);
  // Another video, or no card: nothing changes.
  assert.equal(withoutCaptured(two, 'https://www.youtube.com/watch?v=zzzzzzzzzzz'), two);
  assert.equal(withoutCaptured(null, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'), null);
});

void test('an install that never came up offers Install and start again', () => {
  const base = {
    installerFolder: '/u/video-summary-backend',
    backendDirPath: '/u/video-summary-backend',
    docker: 'running' as const,
    hasContainer: false,
    backendWorked: false,
    folderOwnedByPlugin: true,
    localConnection: true,
  };
  assert.equal(installUnfinished(base), true);
  // Re-review 2026-12-11: after switching to a backend elsewhere, no reinstall is offered.
  assert.equal(installUnfinished({ ...base, localConnection: false }), false);
  // A backend that ran, one answering on the port, Docker off or a folder of the person's own keep the installed view.
  assert.equal(installUnfinished({ ...base, backendWorked: true }), false);
  assert.equal(installUnfinished({ ...base, hasContainer: true }), false);
  assert.equal(installUnfinished({ ...base, docker: 'stopped' }), false);
  assert.equal(installUnfinished({ ...base, docker: undefined }), false);
  assert.equal(installUnfinished({ ...base, backendDirPath: '/elsewhere' }), false);
  assert.equal(installUnfinished({ ...base, backendDirPath: '' }), false);
});

void test('a backend folder of the person’s own is never taken for an unfinished install', () => {
  // Review 2026-12-11 #1: /srv/my-compose with its own compose.yaml, container removed, no job yet.
  const own = {
    installerFolder: '/srv/my-compose',
    backendDirPath: '/srv/my-compose',
    docker: 'running' as const,
    hasContainer: false,
    backendWorked: false,
    folderOwnedByPlugin: false,
    localConnection: true,
  };
  assert.equal(installUnfinished(own), false);
  assert.equal(installUnfinished({ ...own, folderOwnedByPlugin: true }), true);
});

void test('Paste a transcript takes one link at a time, and a local file gives way to the transcript', () => {
  // Review 2026-12-11 #3: two links and one pasted transcript wrote the same note twice.
  const two: TurnedAway = {
    count: 2,
    local: false,
    capture: true,
    youtube: true,
    urls: ['https://youtu.be/aaaaaaaaaaa', 'https://youtu.be/bbbbbbbbbbb'],
    files: [],
  };
  const plan = pastePlan(two);
  assert.equal(plan.link, 'https://youtu.be/aaaaaaaaaaa');
  assert.deepEqual(plan.rest?.urls, ['https://youtu.be/bbbbbbbbbbb']);
  assert.equal(plan.rest?.count, 1);
  assert.equal(plan.clearFiles, false);
  const one = pastePlan({ ...two, count: 1, urls: [two.urls[0]] });
  assert.equal(one.link, two.urls[0]);
  assert.equal(one.rest, null);
  // Review 2026-12-11 #7: the file field kept talk.mp4, so Start went to the file again.
  const file = pastePlan({ ...two, count: 1, local: true, urls: [], files: ['talk.mp4'] });
  assert.equal(file.link, null);
  assert.equal(file.clearFiles, true);
  assert.equal(file.rest, null);
});

void test('the link held back for its own transcript stays on the card after the first is sent', () => {
  const held: TurnedAway = {
    count: 1,
    local: false,
    capture: true,
    youtube: true,
    urls: ['https://youtu.be/bbbbbbbbbbb'],
    files: [],
    heldBack: true,
  };
  assert.deepEqual(awayAfterSubmit(held, ['https://youtu.be/aaaaaaaaaaa'])?.urls, held.urls);
  assert.equal(awayAfterSubmit(held, ['https://www.youtube.com/watch?v=bbbbbbbbbbb']), null);
  // An ordinary card still clears on the next Start, as before.
  assert.equal(awayAfterSubmit({ ...held, heldBack: undefined }, []), null);
});

void test('the check-up looks at what is installed, not at how jobs are routed', () => {
  // Review 2026-12-11 #10: with the pre-check off, a computer with nothing installed was offered
  // Start backend; routing still treats that person as on the backend path.
  const facts = {
    liteEnabled: true,
    hasBackend: false,
    backendDir: '',
    sendsUnchecked: true,
    backendWorked: false,
  };
  assert.equal(backendNeverSetUp(facts), false);
  assert.equal(nothingInstalled(facts), true);
  assert.equal(nothingInstalled({ ...facts, backendDir: '/u/vs' }), false);
  assert.equal(nothingInstalled({ ...facts, hasBackend: true }), false);
  assert.equal(nothingInstalled({ ...facts, backendWorked: true }), false);
  assert.equal(nothingInstalled({ ...facts, liteEnabled: false }), true);
});

void test('the card for the links left describes those links', () => {
  // Re-review 2026-12-11: after YouTube was taken, the Vimeo link left was still offered the extension.
  const mixed = describeTurnedAway(
    [{ url: 'https://youtu.be/aaaaaaaaaaa' }, { url: 'https://vimeo.com/76979871' }],
    'summary',
  );
  const rest = pastePlan(mixed).rest;
  assert.deepEqual(rest?.urls, ['https://vimeo.com/76979871']);
  assert.equal(rest?.unsupported, true);
  assert.equal(rest?.capture, false);
  assert.equal(rest?.heldBack, true);
});

void test('a link the extension sent leaves a card for the others alone', () => {
  // Re-review 2 2026-12-11: after the extension sent the YouTube video, the Vimeo link left was
  // still offered the extension and the backend.
  const mixed = describeTurnedAway(
    [{ url: 'https://youtu.be/aaaaaaaaaaa' }, { url: 'https://vimeo.com/76979871' }],
    'summary',
  );
  const left = withoutCaptured(mixed, 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
  assert.deepEqual(left?.urls, ['https://vimeo.com/76979871']);
  assert.equal(left?.unsupported, true);
  assert.equal(left?.capture, false);
});
