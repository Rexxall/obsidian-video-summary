import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { pictureDownloadArgs, watchCopyArgs } from '../src/core/VisualDownload';
import { momentsPrompt } from '../src/core/VisualSection';

const args = (platform: string, cookies?: string) =>
  pictureDownloadArgs({
    platform,
    url: 'https://example.com/v',
    output: '/tmp/video.mp4',
    cookies,
  });

void test('a Bilibili video is fetched by ranges, which its hosts accept', () => {
  const list = args('bilibili');
  assert.equal(list[list.indexOf('--http-chunk-size') + 1], '10M');
  assert.ok(list.includes('https://www.bilibili.com/'));
});

void test('other sites keep their own download method', () => {
  assert.ok(!args('youtube').includes('--http-chunk-size'));
});

void test('cookies are passed only when there are some, and the address comes last', () => {
  assert.ok(!args('x').includes('--cookies'));
  const list = args('x', '/c.txt');
  assert.equal(list[list.indexOf('--cookies') + 1], '/c.txt');
  assert.equal(list.at(-1), 'https://example.com/v');
});

void test('the copy agy watches stays under its limit whatever the length', () => {
  const rate = (list: string[], flag: string) => Number.parseInt(list[list.indexOf(flag) + 1], 10);
  for (const seconds of [60, 532, 3600, 7200, 4 * 3600]) {
    const list = watchCopyArgs('/in.mp4', '/out.mp4', seconds);
    const bytes = ((rate(list, '-maxrate') + rate(list, '-b:a')) * 1000 * seconds) / 8;
    assert.ok(bytes <= 46_000_000, `${seconds}s gives ${bytes} bytes`);
    assert.equal(list.at(-1), '/out.mp4');
  }
});

void test('agy is told to read the whole video at once when its length is known', () => {
  assert.match(
    momentsPrompt('watch.mp4', 'zh', 532.085),
    /StartTime 0, EndTime 532085, in milliseconds/,
  );
  assert.doesNotMatch(momentsPrompt('video.mp4', 'zh'), /EndTime/);
});
