import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { isPlaceholderCover, smallerCover } from '../src/core/CoverPlaceholder';

void test('YouTube 120x90 grey fallback counts as no cover', () => {
  assert.equal(isPlaceholderCover('https://i.ytimg.com/vi/x/mqdefault.jpg', 120, 90), true);
});

void test('real YouTube covers and other hosts are kept', () => {
  assert.equal(isPlaceholderCover('https://i.ytimg.com/vi/x/mqdefault.jpg', 320, 180), false);
  assert.equal(isPlaceholderCover('https://i0.hdslb.com/cover.jpg', 120, 90), false);
  assert.equal(isPlaceholderCover('not a url', 120, 90), false);
});

void test('a YouTube cover too large for the video steps down one size at a time', () => {
  const base = 'https://i.ytimg.com/vi/zvNynCxeduI/';
  assert.equal(smallerCover(`${base}maxresdefault.jpg`), `${base}sddefault.jpg`);
  assert.equal(smallerCover(`${base}sddefault.jpg`), `${base}hqdefault.jpg`);
  assert.equal(smallerCover(`${base}hqdefault.jpg`), null);
  assert.equal(
    smallerCover('https://i.ytimg.com/vi_webp/zvNynCxeduI/maxresdefault.webp'),
    'https://i.ytimg.com/vi_webp/zvNynCxeduI/sddefault.webp',
  );
  assert.equal(smallerCover('https://i0.hdslb.com/bfs/archive/a.jpg'), null);
  assert.equal(smallerCover('https://i.ytimg.com/vi/x/mqdefault.jpg'), null);
});
