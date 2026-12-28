import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseInput } from '../src/core/InputParser';
import { transcriptRetryInput } from '../src/core/JobStore';
import { parseTranscriptSegments } from '../src/core/KnowledgeModel';
import { looksLikePlayerTranscript, tidyPlayerTranscript } from '../src/core/PlayerTranscript';

// Written in the layout of YouTube's transcript panel copied from a Chinese interface: panel
// headings, chapter lines, then a time, the time read aloud, and the caption.
const fixture = (name: string) =>
  readFileSync(`tests/fixtures/youtube-transcript-panel/${name}`, 'utf8');

void test('a transcript panel copy becomes one timed line per caption', () => {
  const tidy = tidyPlayerTranscript(fixture('zh-ui-english-captions.txt'));
  const lines = tidy.split('\n');
  assert.equal(lines[0], '[0:00] 第 1 章：Planning a small garden');
  assert.ok(
    lines.includes(
      '[0:14] This is the corner of the yard we started with last spring. It gets sun only in the morning.',
    ),
  );
  assert.ok(lines.includes('[1:04] 第 2 章：Soil and watering'));
  // "2分钟" with no seconds is still the spoken time, not a caption.
  assert.ok(
    lines.includes('[2:00] By midsummer the beds looked like this. Not bad for one corner.'),
  );
  assert.ok(!tidy.includes('秒钟'));
  assert.ok(!/^(?:在此视频中|章节|转写文稿|搜索转写内容)$/m.test(tidy));
  assert.ok(!/^\d{1,2}:\d{2}$/m.test(tidy));
});

void test('Chinese captions keep their times and chapters', () => {
  const tidy = tidyPlayerTranscript(fixture('zh-ui-chinese-captions.txt'));
  assert.match(tidy, /^\[1:02\] 所以我把每一步都记了下来/m);
  assert.match(tidy, /^\[3:04\] 第 2 章：The slow dough$/m);
  // Nine captions and two chapter lines, every one timed.
  assert.equal((tidy.match(/^\[\d/gm) || []).length, 11);
  assert.equal(tidy.split('\n').length, 11);
});

void test('English and Japanese interfaces read the time aloud differently', () => {
  const en = [
    'Transcript',
    '0:00',
    '0 seconds',
    'Hello there',
    '1:04',
    '1 minute, 4 seconds',
    'Second line',
    '1:02:03',
    '1 hour, 2 minutes, 3 seconds',
    'Third line',
  ].join('\n');
  assert.equal(
    tidyPlayerTranscript(en),
    '[0:00] Hello there\n[1:04] Second line\n[1:02:03] Third line',
  );
  const ja = [
    '文字起こし',
    '0:00',
    '0 秒',
    'こんにちは',
    '1:04',
    '1 分 4 秒',
    '次の行',
    '2:00',
    '2 分',
    '三行目',
  ].join('\n');
  assert.equal(tidyPlayerTranscript(ja), '[0:00] こんにちは\n[1:04] 次の行\n[2:00] 三行目');
});

void test('ordinary text and transcripts with a few times are left alone', () => {
  const prose =
    'We met at 10:30.\nThen we walked.\nAt 11:45 it rained.\nWe went home.\nThe end.\nReally.';
  assert.equal(looksLikePlayerTranscript(prose), false);
  assert.equal(tidyPlayerTranscript(prose), prose);
  const timed = '[00:01] one\n[00:05] two\n[00:09] three';
  assert.equal(tidyPlayerTranscript(timed), timed);
});

void test('a pasted panel copy becomes a transcript job titled by its first words', () => {
  const drafts = parseInput(fixture('zh-ui-english-captions.txt'));
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].source, 'transcript');
  assert.ok(
    drafts[0].input.transcript?.startsWith(
      '[0:00] 第 1 章：Planning a small garden\n[0:00] [Music]',
    ),
  );
  assert.match(drafts[0].title, /_Planning_a_s$/);
});

void test('a caption that runs over two lines keeps both, and chapters keep their time', () => {
  // Review 2026-12-11 #2: the second line of a caption and chapter titles were dropped later on.
  const panel = [
    '0:00',
    '0秒钟',
    '第一句',
    '第一句的续行',
    '第 1 章：Soil',
    '0:05',
    '5秒钟',
    '第二句',
    '0:10',
    '10秒钟',
    '第三句',
  ].join('\n');
  const tidy = tidyPlayerTranscript(panel);
  assert.equal(
    tidy,
    '[0:00] 第一句 第一句的续行\n[0:05] 第 1 章：Soil\n[0:05] 第二句\n[0:10] 第三句',
  );
  const texts = parseTranscriptSegments(tidy).map((segment) => segment.text);
  assert.deepEqual(texts, ['第一句 第一句的续行', '第 1 章：Soil', '第二句', '第三句']);
});

void test('only YouTube’s own panel copy is rewritten; other timed exports stay as in 2.17.0', () => {
  // Times on their own line but no spoken duration under them: another tool's export.
  const other = ['0:00', '第一句', '第一句的续行', '0:05', '第二句', '0:10', '第三句'].join('\n');
  assert.equal(looksLikePlayerTranscript(other), false);
  assert.equal(tidyPlayerTranscript(other), other);
  assert.equal(parseInput(other)[0].input.transcript, other);
});

void test('a pasted panel copy and the same copy pasted to retry a job give one transcript', () => {
  const panel = fixture('zh-ui-english-captions.txt');
  const pasted = parseInput(panel)[0].input.transcript;
  const retried = transcriptRetryInput({ url: 'https://youtu.be/x' }, panel).transcript;
  assert.equal(retried, pasted);
});

void test('a caption that says a duration is kept: only the line right under a time is the spoken time', () => {
  // Re-review 2026-12-11: "0:00", "0 seconds", "10 minutes" lost the caption "10 minutes".
  const panel = [
    '0:00',
    '0 seconds',
    '10 minutes',
    '0:05',
    '5 seconds',
    'Then',
    '0:09',
    '9 seconds',
    'End',
  ].join('\n');
  assert.equal(tidyPlayerTranscript(panel), '[0:00] 10 minutes\n[0:05] Then\n[0:09] End');
});

void test('a caption that says a duration is kept when it is not the time above it', () => {
  // Re-review 2 2026-12-11: "10 minutes" under 0:05, "20 minutes" under 0:09… were dropped.
  const panel = [
    '0:00',
    '0 seconds',
    'Hello',
    '0:05',
    '10 minutes',
    '0:09',
    '20 minutes',
    '0:12',
    '30 minutes',
    '0:15',
    '15 seconds',
    'Bye',
  ].join('\n');
  assert.equal(
    tidyPlayerTranscript(panel),
    '[0:00] Hello\n[0:05] 10 minutes\n[0:09] 20 minutes\n[0:12] 30 minutes\n[0:15] Bye',
  );
});

void test('panel preface joins the first timed caption', () => {
  const text = [
    '更正：发言人是张老师',
    'Transcript',
    '第二行说明',
    '0:02',
    '2秒钟',
    '大家好',
    '0:05',
    '5秒钟',
    '第二句',
    '0:08',
    '8秒钟',
    '第三句',
  ].join('\n');
  const segments = parseTranscriptSegments(tidyPlayerTranscript(text));
  assert.equal(segments[0].start, 2);
  assert.deepEqual(
    segments.map((segment) => segment.text),
    ['更正：发言人是张老师 第二行说明 大家好', '第二句', '第三句'],
  );
});

void test('a preface keeps the first timestamp even when its caption is empty', () => {
  const text = 'Correction\n0:02\n2 seconds\n0:05\n5 seconds\nNext\n0:08\n8 seconds\nLast';
  assert.equal(tidyPlayerTranscript(text), '[0:02] Correction\n[0:05] Next\n[0:08] Last');
});
