import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CAPTURE_STORE_URL,
  backendNeverSetUp,
  describeTurnedAway,
  noBackendActions,
} from '../core/NoBackendPaths';
import { setInterfaceLanguage, tr } from '../utils/i18n';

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
    },
  );

  const bili = describeTurnedAway(
    [{ url: 'https://www.bilibili.com/video/BV1xx411c7mD' }],
    'summary',
  );
  assert.equal(bili.capture, true);
  assert.equal(bili.youtube, false);

  const other = describeTurnedAway([{ url: 'https://vimeo.com/76979871' }], 'summary');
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

void test('the card offers at most three actions, a model first when none is ready', () => {
  const yt = describeTurnedAway([{ url: 'https://youtu.be/dQw4w9WgXcQ' }], 'summary');
  assert.deepEqual(noBackendActions(yt, true), ['extension', 'paste', 'backend']);
  assert.deepEqual(noBackendActions(yt, false), ['model', 'extension', 'backend']);

  const other = describeTurnedAway([{ url: 'https://vimeo.com/76979871' }], 'summary');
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
