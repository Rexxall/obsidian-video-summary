import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepTogetherParts } from '../src/utils/phrases';

void test('quoted names are kept together and the rest can wrap', () => {
  assert.deepEqual(keepTogetherParts('文字起こしは「文字起こしを表示」から開けます。'), [
    { text: '文字起こしは', keep: false },
    { text: '「文字起こしを表示」', keep: true },
    { text: 'から開けます。', keep: false },
  ]);
  assert.deepEqual(keepTogetherParts('在简介下方的“显示文字记录”'), [
    { text: '在简介下方的', keep: false },
    { text: '“显示文字记录”', keep: true },
  ]);
  assert.deepEqual(keepTogetherParts('No quotes here.'), [
    { text: 'No quotes here.', keep: false },
  ]);
  assert.deepEqual(keepTogetherParts(''), []);
});
