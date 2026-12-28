import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseTranscriptSegments } from '../src/core/KnowledgeModel';

// Pasted and existing transcripts parse exactly as before subtitle files could be dropped: the
// "->" repair and the strict clock apply only to a dropped .srt / .vtt (core/SubtitleFile.ts).
const pairs = (text: string, url = '') =>
  parseTranscriptSegments(text, url).map((segment) => [segment.start, segment.text]);

void test('a [mm:ss] transcript with "0:30 -> 1:00" in a sentence keeps every line', () => {
  const text = [
    '[00:01] Welcome to the workout',
    '[00:04] First we warm up',
    '[00:08] The timer goes 0:30 -> 1:00 for each round',
    '[00:12] Now squats',
    '[00:15] Good job',
  ].join('\n');
  const expected = [
    [1, 'Welcome to the workout'],
    [4, 'First we warm up'],
    [8, 'The timer goes 0:30 -> 1:00 for each round'],
    [12, 'Now squats'],
    [15, 'Good job'],
  ];
  assert.deepEqual(pairs(text), expected);
  assert.deepEqual(pairs(text, 'https://www.youtube.com/watch?v=abcdefghijk'), expected);
  assert.deepEqual(pairs('[00:08] The timer goes 0:30 -> 1:00'), [
    [8, 'The timer goes 0:30 -> 1:00'],
  ]);
});

void test('an untimed transcript with an arrow in it stays whole', () => {
  assert.deepEqual(pairs('Warm up\nIntervals: 0:30 -> 1:00\nCool down for a while\n\nThen eat'), [
    [null, 'Warm up\nIntervals: 0:30 -> 1:00\nCool down for a while'],
    [null, 'Then eat'],
  ]);
});

void test('a line with an odd clock such as [00:75] is kept, at that time', () => {
  assert.deepEqual(pairs('[00:01] a\n[00:75] b\n[00:09] c'), [
    [1, 'a'],
    [75, 'b'],
    [9, 'c'],
  ]);
});

void test('pasted cue text keeps reading clocks the old way', () => {
  const start = (text: string) => parseTranscriptSegments(text)[0]?.start;
  assert.equal(start('00:00:61,000 --> 00:01:02,000\nline\n'), 61);
  assert.equal(start('1:75:00,000 --> 1:76:00,000\nline\n'), 8100);
  assert.equal(start('75:30.000 --> 75:32.000\nline\n'), 4530);
  assert.equal(start('01:02:03,500 --> 01:02:05,000\nline\n'), 3723.5);
});
