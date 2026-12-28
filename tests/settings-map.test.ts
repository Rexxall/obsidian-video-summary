import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  settingPlacements,
  targetForLine,
  targetMenuTitle,
  targetSettingName,
} from '../src/core/SettingsMap';

const zh = (z: string) => z;
const en = (_z: string, e: string) => e;

const NOTE = [
  '---',
  'link: https://www.youtube.com/watch?v=jNQXAC9IVRw',
  'tags: type/video',
  '---',
  '> [!summary] 摘要',
  '> 视频只对准一头大象。',
  '',
  '大象的鼻子很长 [00:12](https://www.youtube.com/watch?v=jNQXAC9IVRw&t=12)',
  '',
  '> they have really long trunks (00:12)',
  '',
  '> [!screen] 00:04 大象围栏',
  '> ![[frame-0004.jpg]]',
  '> 围栏前的说话者',
  '',
  '一段普通的正文。',
];

test('each part of a video note points at the setting behind it', () => {
  assert.equal(targetForLine(NOTE, 0), 'properties');
  assert.equal(targetForLine(NOTE, 2), 'properties');
  assert.equal(targetForLine(NOTE, 3), 'properties');
  assert.equal(
    targetForLine(NOTE, 5),
    'style',
    'a callout the writer chose follows the writing style',
  );
  assert.equal(targetForLine(NOTE, 7), 'timestamp');
  assert.equal(targetForLine(NOTE, 9), 'quote', 'a plain > block is an inserted quote');
  assert.equal(targetForLine(NOTE, 13), 'screen', 'any line inside a frame block');
  assert.equal(targetForLine(NOTE, 15), 'style');
  assert.equal(targetForLine(NOTE, 99), 'style', 'past the end');
});

test('a note without properties has no properties part', () => {
  assert.equal(targetForLine(['Title', '---', 'text'], 1), 'style');
});

test('every target names a row that the page places in a group, in both languages', () => {
  for (const tr of [zh, en]) {
    const placed = Object.values(settingPlacements(tr)).flat();
    assert.equal(new Set(placed).size, placed.length, 'no row is placed twice');
    for (const target of ['properties', 'quote', 'screen', 'timestamp', 'style'] as const) {
      assert.ok(placed.includes(targetSettingName(target, tr)), `${target} is on the page`);
      assert.ok(targetMenuTitle(target, tr).length > 0);
    }
  }
});

test('the self-test option sits right under the learning toggle it depends on', () => {
  for (const tr of [zh, en]) {
    const write = settingPlacements(tr).write;
    const learning = write.indexOf(tr('生成学习练习', 'Generate learning exercises'));
    assert.ok(learning >= 0);
    assert.equal(write[learning + 1], tr('同时出三道简答题', 'Also three short-answer questions'));
  }
});
