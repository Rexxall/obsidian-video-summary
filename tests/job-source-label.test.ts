import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { detectPlatform, entrySourceLabel, jobSourceLabel } from '../src/core/Platform';
import { setInterfaceLanguage } from '../src/utils/i18n';
import { UrlResolver } from '../src/utils/UrlResolver';

void test('a pasted transcript reads as a transcript, not a link', () => {
  assert.equal(jobSourceLabel({ input: { transcript: 'hello' } }), '文稿');
  assert.equal(jobSourceLabel({ input: { localFile: '/a/b.mp4' } }), '本地文件');
  assert.equal(
    jobSourceLabel({ platform: 'youtube', input: { url: 'https://youtu.be/x' } }),
    'YouTube',
  );
  // A transcript retry keeps its URL: it is still the video's platform, or a link.
  assert.equal(
    jobSourceLabel({ input: { url: 'https://example.com/v', transcript: 't' } }),
    '链接',
  );
  try {
    setInterfaceLanguage('en');
    assert.equal(jobSourceLabel({ input: { transcript: 'hello' } }), 'Transcript');
    setInterfaceLanguage('ja');
    assert.equal(jobSourceLabel({ input: { transcript: 'hello' } }), '文字起こし');
  } finally {
    setInterfaceLanguage('zh');
  }
});

void test('the library labels a note the same way as its job', () => {
  // Review 2026-12-11: the job card said Transcript, the library row still said Link.
  assert.equal(entrySourceLabel({}), '文稿');
  assert.equal(entrySourceLabel({ localFile: true }), '本地文件');
  assert.equal(entrySourceLabel({ link: 'https://youtu.be/x', platform: 'youtube' }), 'YouTube');
  assert.equal(entrySourceLabel({ link: 'https://example.com/a' }), '链接');
});

void test('both Xiaohongshu share-link domains are recognised and expanded', () => {
  for (const url of ['https://xhslink.cn/o/AbCdEf12', 'https://xhslink.com/o/AbCdEf12']) {
    assert.equal(detectPlatform(url), 'xiaohongshu');
    assert.equal(UrlResolver.isShortLink(url), true);
  }
  assert.equal(UrlResolver.isShortLink('https://notxhslink.cn/o/AbCdEf12'), false);
});
