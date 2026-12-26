import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { pictureDownloadArgs } from '../core/VisualDownload';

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
