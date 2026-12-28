import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  MAX_SUBTITLE_BYTES,
  decodeSubtitleBytes,
  isSubtitleFileName,
  normalizeSubtitleText,
  keepsSubtitleText,
  mayCarrySubtitles,
  repairSubtitleCues,
  splitSubtitleFiles,
  subtitleTitle,
  subtitleTranscript,
  titleFromSubtitleFile,
} from '../src/core/SubtitleFile';
import { parseTranscriptSegments } from '../src/core/KnowledgeModel';
import { liteDecision, runLiteJob } from '../src/core/LiteRunner';
import type { Chat } from '../src/core/LiteTier';
import { parseInput } from '../src/core/InputParser';

// Self-written captions in English, Japanese and Chinese (tests/fixtures/subtitles).
const fixture = (name: string) =>
  readFileSync(join(process.cwd(), 'tests/fixtures/subtitles', name));
const segmentsOf = (name: string) =>
  parseTranscriptSegments(subtitleTranscript(name, fixture(name)));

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
      [17, 20], // no blank line before it; the 99:99:99 cue's text joins it
      // the empty cue at 0:25 no longer swallows the one after it.
      [29, 32],
    ],
  );
  assert.equal(segments[0].text, 'Today we look at why bread dough rises.');
  assert.equal(segments[4].text, 'Kneading makes that net stronger. Impossible clock here.');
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

void test('a dropped .srt or .vtt gets "->" repaired and impossible clocks dropped, whole lines only', () => {
  assert.equal(
    repairSubtitleCues('3\n00:00:09,000 -> 00:00:12,000\nbroken arrow\n'),
    '3\n00:00:09,000 --> 00:00:12,000\nbroken arrow\n',
  );
  // VTT settings after the time stay.
  assert.equal(
    repairSubtitleCues('00:01.000 -> 00:02.000 align:start\nhi'),
    '00:01.000 --> 00:02.000 align:start\nhi',
  );
  // An arrow inside a sentence is text, not a timing line.
  const sentence = '00:00:01,000 --> 00:00:03,000\nThe timer goes 0:30 -> 1:00\n';
  assert.equal(repairSubtitleCues(sentence), sentence);
  // A cue whose whole text line is "0:30 -> 1:00" keeps that line as text.
  const lineOfText =
    '1\n00:00:01,000 --> 00:00:03,000\nRest timer:\n0:30 -> 1:00\n\n2\n00:00:04,000 --> 00:00:06,000\nNext\n';
  assert.equal(repairSubtitleCues(lineOfText), lineOfText);
  assert.deepEqual(
    parseTranscriptSegments(repairSubtitleCues(lineOfText)).map((s) => [s.start, s.text]),
    [
      [1, 'Rest timer: 0:30 -> 1:00'],
      [4, 'Next'],
    ],
  );
  // An impossible time: its text joins the cue before instead of vanishing.
  const srt99 = [
    '1',
    '00:00:01,000 --> 00:00:02,000',
    'first',
    '',
    '2',
    '99:99:99,999 --> 00:00:24,000',
    'weird',
    '',
    '3',
    '00:00:05,000 --> 00:00:06,000',
    'third',
  ].join('\n');
  assert.deepEqual(
    parseTranscriptSegments(repairSubtitleCues(srt99)).map((s) => [s.start, s.text]),
    [
      [1, 'first weird'],
      [5, 'third'],
    ],
  );
  const timed = (text: string) =>
    parseTranscriptSegments(subtitleTranscript('a.srt', new TextEncoder().encode(text))).filter(
      (segment) => segment.start !== null,
    );
  assert.equal(timed('00:00:61,000 --> 00:01:02,000\nline\n').length, 0);
  assert.equal(timed('00:61:00,000 --> 00:62:00,000\nline\n').length, 0);
  // Long videos without an hour part keep working.
  assert.equal(timed('75:30.000 --> 75:32.000\nline\n')[0]?.start, 4530);
  assert.equal(timed('01:02:03,500 --> 01:02:05,000\nline\n')[0]?.start, 3723.5);
});

void test('a dropped .txt is read as written: no cue repair', () => {
  const text = 'Plan\n0:30 -> 1:00\nrest\n';
  const bytes = new TextEncoder().encode(text);
  assert.equal(subtitleTranscript('plan.txt', bytes), text);
  assert.deepEqual(
    parseTranscriptSegments(subtitleTranscript('plan.txt', bytes)),
    parseTranscriptSegments(text),
  );
  const workout = '[00:08] The timer goes 0:30 -> 1:00\n[00:12] Now squats';
  assert.equal(subtitleTranscript('w.srt', new TextEncoder().encode(workout)), workout);
});

void test('the file name stays while the text is edited, and goes when another text replaces it', () => {
  const loaded =
    '1\n00:00:01,000 --> 00:00:02,000\nfirst\n\n2\n00:00:03,000 --> 00:00:04,000\nlast';
  assert.ok(keepsSubtitleText(loaded, loaded));
  assert.ok(keepsSubtitleText(loaded, loaded.replace('first', 'frist fixed')));
  assert.ok(keepsSubtitleText(loaded, loaded + '\n'));
  assert.ok(!keepsSubtitleText(loaded, ''));
  assert.ok(!keepsSubtitleText(loaded, '   \n'));
  assert.ok(
    !keepsSubtitleText(loaded, 'A completely different pasted transcript.\nWith two lines.'),
  );
  assert.ok(!keepsSubtitleText('', 'anything'));
});

void test('the transcript field only answers drags that may carry subtitle files', () => {
  assert.ok(mayCarrySubtitles([{ kind: 'file', type: '' }])); // .srt on macOS
  assert.ok(mayCarrySubtitles([{ kind: 'file', type: 'text/vtt' }]));
  assert.ok(mayCarrySubtitles([{ kind: 'file', type: 'text/plain' }]));
  assert.ok(mayCarrySubtitles([{ kind: 'file', type: 'application/x-subrip' }]));
  assert.ok(!mayCarrySubtitles([{ kind: 'file', type: 'video/mp4' }]));
  assert.ok(!mayCarrySubtitles([{ kind: 'file', type: 'audio/mpeg' }]));
  assert.ok(!mayCarrySubtitles([{ kind: 'string', type: 'text/plain' }])); // dragged text
  assert.ok(!mayCarrySubtitles([]));
});

void test('only jobs from a dropped subtitle file take the file name as the title', () => {
  assert.equal(
    titleFromSubtitleFile({} as { video_title?: string }, {
      title: 'bread-dough',
      subtitleFile: 'bread-dough.srt',
    }).video_title,
    'bread-dough',
  );
  // The model's own title wins.
  assert.equal(
    titleFromSubtitleFile(
      { video_title: 'Why dough rises' },
      { title: 'bread-dough', subtitleFile: 'bread-dough.srt' },
    ).video_title,
    'Why dough rises',
  );
  // A pasted transcript (no subtitle file): untouched, so auto-rename works as before.
  assert.equal(
    titleFromSubtitleFile({} as { video_title?: string }, { title: 'Pasted transcript' })
      .video_title,
    undefined,
  );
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
  const transcript = subtitleTranscript('bread-dough.srt', fixture('bread-dough.srt')).trim();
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

void test('GBK bytes that also read as Shift_JIS come out as Chinese', () => {
  // Review 2026-12-11 #5: “中文” in GBK is D6 D0 CE C4, which Shift_JIS reads as ﾖﾐﾎﾄ.
  assert.equal(decodeSubtitleBytes(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])), '中文');
  // Japanese in Shift_JIS still reads as Japanese: 朝の散歩 = 92 A9 82 CC 8E 55 95 E0.
  assert.equal(
    decodeSubtitleBytes(new Uint8Array([0x92, 0xa9, 0x82, 0xcc, 0x8e, 0x55, 0x95, 0xe0])),
    '朝の散歩',
  );
});

void test('kanji-only Shift_JIS stays Japanese', () => {
  // Re-review 2026-12-11: 日本 in Shift_JIS (93 FA 96 7B) was read as GBK 擔杮.
  assert.equal(decodeSubtitleBytes(new Uint8Array([0x93, 0xfa, 0x96, 0x7b])), '日本');
  // 東京の天気 and a longer GBK line both still read right.
  assert.equal(
    decodeSubtitleBytes(
      new Uint8Array([0x93, 0x8c, 0x8b, 0x9e, 0x82, 0xcc, 0x93, 0x56, 0x8b, 0x43]),
    ),
    '東京の天気',
  );
  assert.equal(
    decodeSubtitleBytes(
      new Uint8Array([0xbd, 0xf1, 0xcc, 0xec, 0xcc, 0xec, 0xc6, 0xf8, 0xba, 0xdc, 0xba, 0xc3]),
    ),
    '今天天气很好',
  );
});

void test('another SRT pasted over a dropped one is not taken for the same file', () => {
  // Re-review 2026-12-11: both start with the cue number "1", so B was named after A.srt.
  const a =
    '1\n00:00:01,000 --> 00:00:02,000\nBread needs time.\n\n2\n00:00:03,000 --> 00:00:04,000\nLet it rise.';
  const b =
    '1\n00:00:01,000 --> 00:00:02,000\nOil the chain.\n\n2\n00:00:03,000 --> 00:00:04,000\nWipe it off.';
  assert.equal(keepsSubtitleText(a, b), false);
  assert.equal(keepsSubtitleText(a, a.replace('Let it rise.', 'Let it rise twice.')), true);
});

void test('two subtitle files that open with the same greeting are still told apart', () => {
  // Re-review 2 2026-12-11: both started with “各位好”, so B kept A's name.
  const a =
    '1\n00:00:01,000 --> 00:00:02,000\n各位好\n\n2\n00:00:03,000 --> 00:00:04,000\n今天讲面包\n\n3\n00:00:05,000 --> 00:00:06,000\n先揉面';
  const b =
    '1\n00:00:01,000 --> 00:00:02,000\n各位好\n\n2\n00:00:03,000 --> 00:00:04,000\n今天讲链条\n\n3\n00:00:05,000 --> 00:00:06,000\n先上油';
  assert.equal(keepsSubtitleText(a, b), false);
  assert.equal(keepsSubtitleText(a, `${a}\n`), true);
});

void test('a field that starts with a line break does not hang the check', () => {
  // Third review 2026-12-11: lastIndexOf('\n', -1) found index 0 again and looped forever.
  const long = Array.from(
    { length: 10 },
    (_, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},500\nline ${i}`,
  ).join('\n\n');
  assert.equal(keepsSubtitleText(long, '\nhello'), false);
  assert.equal(keepsSubtitleText(long, '\n'), false);
});
