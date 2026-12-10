import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  MAX_SUBTITLE_BYTES,
  decodeSubtitleBytes,
  isSubtitleFileName,
  normalizeSubtitleText,
  splitSubtitleFiles,
  subtitleTitle,
} from '../core/SubtitleFile';
import { parseTranscriptSegments } from '../core/KnowledgeModel';
import { liteDecision, runLiteJob } from '../core/LiteRunner';
import type { Chat } from '../core/LiteTier';
import { parseInput } from '../core/InputParser';

// Self-written captions in English, Japanese and Chinese (tests/fixtures/subtitles).
const fixture = (name: string) =>
  readFileSync(join(process.cwd(), 'tests/fixtures/subtitles', name));
const segmentsOf = (name: string) => parseTranscriptSegments(decodeSubtitleBytes(fixture(name)));

void test('only .srt, .vtt and .txt count as subtitle files; audio and video do not', () => {
  for (const name of ['a.srt', 'B.SRT', 'c.vtt', 'notes.txt', ' spaced.srt ']) {
    assert.ok(isSubtitleFileName(name), name);
  }
  for (const name of ['a.mp4', 'b.mp3', 'c.m4a', 'd.mkv', 'e.wav', 'srt', 'a.srt.mp4', '']) {
    assert.ok(!isSubtitleFileName(name), name);
  }
});

void test('dropped media files keep going to the backend by name, as before', () => {
  const files = [{ name: 'lecture.mp4' }, { name: 'talk.srt' }, { name: 'voice.m4a' }];
  const { subtitles, others } = splitSubtitleFiles(files);
  assert.deepEqual(
    subtitles.map((file) => file.name),
    ['talk.srt'],
  );
  assert.deepEqual(
    others.map((file) => file.name),
    ['lecture.mp4', 'voice.m4a'],
  );
  // Media alone: nothing is taken out of the old path.
  assert.equal(splitSubtitleFiles([{ name: 'a.mov' }]).subtitles.length, 0);
});

void test('the note is named after the subtitle file', () => {
  assert.equal(subtitleTitle('bread-dough.srt'), 'bread-dough');
  assert.equal(subtitleTitle('Courses/味噌汁の作り方.vtt'), '味噌汁の作り方');
  assert.equal(subtitleTitle('C:\\caps\\多肉浇水.SRT'), '多肉浇水');
  assert.equal(subtitleTitle('.srt'), '.srt');
});

void test('English SRT, Japanese VTT and Chinese SRT (BOM, CRLF) keep every timestamp', () => {
  const en = segmentsOf('bread-dough.srt');
  assert.equal(en.length, 8);
  assert.deepEqual(
    [en[0].start, en[0].end, en[0].text],
    [1.5, 5.1, 'Today we look at why bread dough rises.'],
  );
  assert.equal(en[7].start, 29.5);
  assert.ok(en.every((segment) => segment.timing_quality === 'exact'));

  const ja = segmentsOf('味噌汁の作り方.vtt');
  assert.equal(ja.length, 8);
  assert.deepEqual([ja[0].start, ja[0].text], [1.5, '今日は味噌汁の作り方を説明します。']);
  assert.equal(ja[7].start, 36.5);

  const zhText = decodeSubtitleBytes(fixture('多肉浇水.srt'));
  assert.ok(!zhText.includes('\r') && !zhText.startsWith('\uFEFF'));
  const zh = parseTranscriptSegments(zhText);
  assert.equal(zh.length, 8);
  assert.deepEqual([zh[7].start, zh[7].text], [43.5, '记住一句话：宁干勿湿。']);
});

void test('Shift_JIS and GBK files read the same as their UTF-8 copies', () => {
  const sjis = segmentsOf('味噌汁_sjis.srt').map((segment) => [segment.start, segment.text]);
  const vtt = segmentsOf('味噌汁の作り方.vtt').map((segment) => [segment.start, segment.text]);
  assert.deepEqual(sjis, vtt);
  const gbk = segmentsOf('多肉_gbk.srt').map((segment) => [segment.start, segment.text]);
  const utf8 = segmentsOf('多肉浇水.srt').map((segment) => [segment.start, segment.text]);
  assert.deepEqual(gbk, utf8);
});

void test('UTF-16 files with a byte-order mark are read', () => {
  const text = '1\n00:00:01,000 --> 00:00:02,000\nこんにちは\n';
  const le = new Uint8Array(2 + text.length * 2);
  le.set([0xff, 0xfe]);
  for (let i = 0; i < text.length; i += 1) {
    le[2 + i * 2] = text.charCodeAt(i) & 0xff;
    le[3 + i * 2] = text.charCodeAt(i) >> 8;
  }
  assert.equal(decodeSubtitleBytes(le), text);
  assert.equal(normalizeSubtitleText('\uFEFFa\r\nb\rc\u0000'), 'a\nb\nc');
});

void test('a .txt with [mm:ss] lines keeps its times; one without times still makes a transcript', () => {
  const timed = segmentsOf('notes-timed.txt');
  assert.equal(timed.length, 8);
  assert.deepEqual(
    timed.map((segment) => segment.start),
    [1, 8, 15, 22, 29, 36, 43, 50],
  );
  const plain = segmentsOf('notes-plain.txt');
  assert.ok(plain.length >= 1);
  assert.ok(plain.every((segment) => segment.start === null));
});

void test('a malformed SRT keeps every cue that has a real time', () => {
  const segments = segmentsOf('bread-malformed.srt');
  assert.deepEqual(
    segments.map((segment) => [segment.start, segment.end]),
    [
      [1, 4], // HTML tags stripped
      [5, 8], // no cue number, dots instead of commas
      [9, 12], // "->" instead of "-->"
      [13, 16],
      [17, 20], // no blank line before it
      // 99:99:99 is not a time; the empty cue at 0:25 no longer swallows the one after it.
      [29, 32],
    ],
  );
  assert.equal(segments[0].text, 'Today we look at why bread dough rises.');
  assert.equal(segments[4].text, 'Kneading makes that net stronger.');
  assert.match(segments[5].text, /^When the dough springs back slowly/);
});

void test('an empty cue does not swallow the cue after it', () => {
  const srt = [
    '1',
    '00:00:01,000 --> 00:00:02,000',
    'first',
    '',
    '2',
    '00:00:03,000 --> 00:00:04,000',
    '',
    '3',
    '00:00:05,000 --> 00:00:06,000',
    'third',
    '',
  ].join('\n');
  assert.deepEqual(
    parseTranscriptSegments(srt).map((segment) => [segment.start, segment.text]),
    [
      [1, 'first'],
      [5, 'third'],
    ],
  );
});

void test('clock values: hours keep working, mm:ss past an hour still works, :60 and up does not', () => {
  const cues = (a: string, b: string) => parseTranscriptSegments(`${a} --> ${b}\nline\n`);
  assert.equal(cues('01:02:03,500', '01:02:05,000')[0]?.start, 3723.5);
  assert.equal(cues('75:30.000', '75:32.000')[0]?.start, 4530);
  // Not a time: the text is kept, without a start.
  const timed = (a: string, b: string) => cues(a, b).filter((segment) => segment.start !== null);
  assert.equal(timed('00:00:61,000', '00:01:02,000').length, 0);
  assert.equal(timed('00:61:00,000', '00:62:00,000').length, 0);
  // Timestamp-prefixed lines read the same way.
  assert.equal(parseTranscriptSegments('[75:30] long video line')[0]?.start, 4530);
});

void test('a three-hour SRT keeps all cues and the last timestamp', () => {
  const lines: string[] = [];
  const clock = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0').replace('.', ',')}`;
  };
  for (let i = 0; i < 3600; i += 1) {
    lines.push(String(i + 1), `${clock(i * 3)} --> ${clock(i * 3 + 2.8)}`, `Line ${i + 1}.`, '');
  }
  const text = lines.join('\n');
  assert.ok(text.length < MAX_SUBTITLE_BYTES);
  const segments = parseTranscriptSegments(decodeSubtitleBytes(new TextEncoder().encode(text)));
  assert.equal(segments.length, 3600);
  assert.equal(segments[3599].start, 10797);
  assert.equal(segments[3599].text, 'Line 3600.');
});

void test('a dropped subtitle file is a transcript job the light tier takes, with its times', async () => {
  const transcript = decodeSubtitleBytes(fixture('bread-dough.srt')).trim();
  const [draft] = parseInput('', { transcript });
  assert.equal(draft.source, 'transcript');
  assert.deepEqual(liteDecision(true, true, draft.input, 'summary'), { lite: true });
  const chat: Chat = async () => {
    throw new Error('transcript-only needs no model');
  };
  const result = await runLiteJob({ chat, model: '' }, draft.input, 'transcript-only', 'en', () => {
    /* progress */
  });
  assert.equal(result.video_segments?.length, 8);
  assert.equal(result.video_segments?.[3].start, 13.5);
  assert.equal(result.video_segments?.[3].timing_quality, 'exact');
});

void test('local media files still stay with the backend in the light tier', () => {
  assert.deepEqual(liteDecision(true, true, { localFile: 'lecture.mp4' }, 'summary'), {
    lite: false,
    why: 'local',
  });
});
