import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { namedByPerson } from '../src/utils/noteName';

const link = 'https://www.youtube.com/watch?v=kBdfcR-8hEY';
const fm = { link, video_title: 'Justice: What is right? | "Episode 1"' };

test('names the plugin made are not the person’s', () => {
  for (const name of [
    'Justice - What is right - Episode 1',
    'Justice What is right Episode 1',
    'Justice - What is right - Episode 1 (2)',
    'Justice - What is right - Episode 1 2026-12-28',
    'Justice - What is right - Episode 1_1766900000000',
    'Justice What is right Episode 1 - kBdfcR-8hEY',
    'Justice What is right Episode 1 - 291b529963',
    'YouTube视频_kBdfcR-8hEY',
    'YouTube kBdfcR-8hEY',
    'Untitled 3',
    '未命名',
  ])
    assert.equal(namedByPerson(name, fm, ''), false, name);
});

test('any other name is', () => {
  for (const name of [
    '正义课 第一讲',
    'Justice',
    'Justice - What is right - Episode 1 - important',
  ])
    assert.equal(namedByPerson(name, fm, ''), true, name);
});

test('a note that never had a title can still be named by its first result', () => {
  assert.equal(namedByPerson('my link', { link }, 'some text'), false);
});

test('without a video title the note was named after its first heading', () => {
  const body = '<!-- video-summary:start -->\n# Topic\ntext';
  assert.equal(namedByPerson('Topic', {}, body), false);
  assert.equal(namedByPerson('Mine', {}, body), true);
});

test('long captured names are cut short', () => {
  const video_title = 'word '.repeat(32).trim();
  assert.equal(namedByPerson(video_title.slice(0, 120).trim(), { video_title }, ''), false);
});
