import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  placeScreenBlocks,
  screenBlock,
  screenNotesFor,
  stripScreenBlocks,
  timesIn,
} from '../src/core/ScreenPlacement';
import { screenBlockMode, screenTextLines } from '../src/core/ScreenBlockMode';
import type { ReadMoment } from '../src/core/VisualSection';

const note = [
  '---',
  'link: https://www.youtube.com/watch?v=abc',
  'date: 2026-11-07 22:24:21',
  '---',
  '<!-- video-summary-generated:start -->',
  '> [!summary] 摘要',
  '> 睡眠分期。',
  '',
  '## 一、睡眠分期与波形',
  '',
  '- 清醒分两类 [00:44]',
  '- N2 有 K-complex 01:07 02:15',
  '',
  '## 二、正常睡眠生理',
  '',
  '| 阶段 | 占比 |',
  '| --- | --- |',
  '| N1 | 5% 06:10 |',
  '',
  '```text',
  '## not a heading 99:00',
  '```',
  '',
  '## 三、病理',
  '',
  '- 发作性睡病 11:40–12:30',
  '<!-- video-summary-generated:end -->',
  '',
  '<!-- video-summary-transcript:start -->',
  'transcript',
  '<!-- video-summary-transcript:end -->',
  '',
].join('\n');

const moment = (seconds: number, title: string, image?: string): ReadMoment => ({
  seconds,
  title,
  what: `${title}的画面。`,
  exact: true,
  image,
  text: `${title}\nline two`,
});

void test('times in notes read in their usual spellings, but not inside dates', () => {
  assert.deepEqual(
    timesIn('[00:44] 01:07 12:15 00:00–00:33 1:02:03 2026-11-07'),
    [44, 67, 735, 0, 33, 3723],
  );
  assert.deepEqual(timesIn('date: 2026-11-07 22:24:21'), []);
});

void test('each moment lands at the end of the section whose times cover it', () => {
  const { note: placed, placed: count } = placeScreenBlocks(
    note,
    [
      moment(279, '总览图', '附件/s-画面-439.jpg'),
      moment(709, '病理表', '附件/s-画面-1149.jpg'),
      moment(370, '生理表'),
    ],
    'https://www.youtube.com/watch?v=abc',
    'm',
  );
  assert.equal(count, 3);
  const at = (text: string) => placed.indexOf(text);
  // 4:39 comes after section one starts and before section two; 6:10 and 11:49 fall inside two and three.
  assert.ok(at('总览图') > at('## 一、') && at('总览图') < at('## 二、'));
  assert.ok(at('生理表') > at('## 二、') && at('生理表') < at('## 三、'));
  assert.ok(at('病理表') > at('## 三、') && at('病理表') < at('video-summary-generated:end'));
  assert.match(
    placed,
    /> \[!screen\]- 屏幕 \[4:39\]\(https:\/\/www\.youtube\.com\/watch\?v=abc&t=279s\) 总览图\n> !\[\[s-画面-439\.jpg\]\]/,
  );
  assert.ok(placed.startsWith('---\nlink:'));
  assert.ok(placed.includes('transcript\n<!-- video-summary-transcript:end -->'));
  assert.doesNotMatch(placed, /\n\n\n/);
});

void test('a rerun removes its own blocks and frames before placing new ones', () => {
  const first = placeScreenBlocks(note, [moment(279, '总览图', '附件/a.jpg')], undefined, 'm').note;
  const stripped = stripScreenBlocks(first);
  assert.deepEqual(stripped.images, ['a.jpg']);
  assert.doesNotMatch(stripped.note, /\[!screen\]/);
  assert.equal(stripped.note, note);
  const old = `${note}\n<!-- video-summary-visual:start -->\n![[b.jpg]]\n<!-- video-summary-visual:end -->\n`;
  assert.deepEqual(stripScreenBlocks(old).images, ['b.jpg']);
  assert.doesNotMatch(stripScreenBlocks(old).note, /visual:start/);
});

void test('frames the model already placed are not placed twice', () => {
  const written = note.replace(
    '- 清醒分两类',
    '![总览](%E9%99%84%E4%BB%B6/s-%E7%94%BB%E9%9D%A2-439.jpg)\n- 清醒分两类',
  );
  const result = placeScreenBlocks(
    written,
    [moment(279, '总览图', '附件/s-画面-439.jpg')],
    undefined,
    'm',
  );
  assert.equal(result.placed, 0);
  assert.equal(result.note, written);
});

void test('a frame the writer linked with any encoding counts as shown', () => {
  const written = note.replace(
    '- 清醒分两类',
    '![x](40%20-%20Obsidian/Sleep%20%28Cycle%2C%20EEG%29-1.jpg)\n- 清醒分两类',
  );
  const result = placeScreenBlocks(
    written,
    [moment(279, 'a', '40 - Obsidian/Sleep (Cycle, EEG)-1.jpg')],
    undefined,
    'm',
  );
  assert.equal(result.placed, 0);
});

void test('clock times in an untimed note do not decide where frames go', () => {
  const untimed = [
    '---',
    'video_duration: 14:38',
    '---',
    '<!-- video-summary-generated:start -->',
    '## 一',
    '- 下午 3:30-4:00 想睡午觉',
    '## 二',
    '> - 又提到下午 3:30-4:00',
    '<!-- video-summary-generated:end -->',
    '<!-- video-summary-transcript:start -->',
    'T',
    '<!-- video-summary-transcript:end -->',
  ].join('\n');
  const result = placeScreenBlocks(untimed, [moment(279, '图')], undefined, 'm').note;
  assert.doesNotMatch(result, /\[!screen\]/);
  assert.ok(result.indexOf('video-summary-visual:start') > result.indexOf('generated:end'));
  assert.ok(result.indexOf('video-summary-visual:start') < result.indexOf('transcript:start'));
});

void test('a note without timed sections gets the list before the transcript', () => {
  const plain =
    '---\nlink: x\n---\n\nbody\n\n<!-- video-summary-transcript:start -->\nT\n<!-- video-summary-transcript:end -->\n';
  const result = placeScreenBlocks(plain, [moment(10, '图')], undefined, 'm').note;
  assert.ok(result.indexOf('video-summary-visual:start') < result.indexOf('transcript:start'));
});

void test('code with backticks keeps a longer fence inside the callout', () => {
  const block = screenBlock({ ...moment(5, 'c'), text: 'a\n```js\nx\n```' }, undefined);
  assert.match(block, /> ````text\n> a\n> ```js\n> x\n> ```\n> ````/);
});

void test('the writer gets each moment with its time, text and an encoded frame path', () => {
  const [item] = screenNotesFor([moment(279, '总览图', '40 - Obsidian/附件/s-画面-439.jpg')]);
  assert.equal(item.time, '4:39');
  assert.equal(item.image, '40%20-%20Obsidian/%E9%99%84%E4%BB%B6/s-%E7%94%BB%E9%9D%A2-439.jpg');
  assert.match(item.text, /^总览图的画面。\n总览图\nline two$/);
  const [paren] = screenNotesFor([moment(1, 'x', '附件/Sleep (Cycle).jpg')]);
  assert.equal(paren.image, '%E9%99%84%E4%BB%B6/Sleep%20%28Cycle%29.jpg');
});

void test('the note prompt carries the screen and drops the no-frames rule', async () => {
  const { buildNotePrompt } = await import('../tools/note-prompt.mjs');
  const prompt = buildNotePrompt({
    language: 'zh',
    transcript: 'hello',
    metadata: {
      screen_notes: [
        {
          time: '4:39',
          title: '总览图',
          text: 'Consciousness\nAwake',
          image: '40%20-%20Obsidian/a.jpg',
        },
        { time: '5:00', title: 'bad path', text: 'x', image: '../etc/passwd.jpg' },
      ],
    },
  });
  assert.match(prompt, /SCREEN:/);
  assert.match(
    prompt,
    /- \[4:39\] 总览图 \| frame: 40%20-%20Obsidian\/a\.jpg\n {4}Consciousness\n {4}Awake/,
  );
  assert.match(prompt, /- \[5:00\] bad path\n/);
  assert.match(prompt, /（屏幕）/);
  assert.doesNotMatch(prompt, /does not receive video frames/);
  const plain = buildNotePrompt({ language: 'zh', transcript: 'hello', metadata: {} });
  assert.doesNotMatch(plain, /SCREEN:/);
  assert.match(plain, /does not receive video frames/);
});

void test('a review section quoting the whole video does not pull frames away from their parts', () => {
  const reviewed = note.replace(
    '<!-- video-summary-generated:end -->',
    '## 复习\n\n- 引用 [00:50] [06:00] [11:45] [12:20]\n<!-- video-summary-generated:end -->',
  );
  const { note: placed } = placeScreenBlocks(
    reviewed,
    [moment(370, '生理表'), moment(709, '病理表')],
    undefined,
    'm',
  );
  const at = (text: string) => placed.indexOf(text);
  assert.ok(at('生理表') > at('## 二、') && at('生理表') < at('## 三、'));
  assert.ok(at('病理表') > at('## 三、') && at('病理表') < at('## 复习'));
});

void test('an unknown layout falls back to one line, and copied text is counted without edge blanks', () => {
  assert.equal(screenBlockMode(undefined), 'row');
  assert.equal(screenBlockMode('film'), 'film');
  assert.equal(screenBlockMode('grid'), 'row');
  assert.equal(screenTextLines('a\nb\n\nc\n'), 4);
  assert.equal(screenTextLines('\n  \n'), 0);
});

void test('a second read of the screen also replaces frames the writer put in the text', () => {
  const written = note.replace(
    '- 清醒分两类',
    '![总览](%E9%99%84%E4%BB%B6/s-%E7%94%BB%E9%9D%A2-439.jpg) [04:39](https://x?t=279)\n- 清醒分两类',
  );
  assert.equal(stripScreenBlocks(written).note, written);
  const stripped = stripScreenBlocks(written, true);
  assert.equal(stripped.note, note);
  // The link keeps its folder, so the frame is found exactly, not by a same-named file elsewhere.
  assert.deepEqual(stripped.images, ['附件/s-画面-439.jpg']);
});

void test('a screen card typed inside a code block is left alone when old cards are cleared', () => {
  const note = [
    'Before.',
    '```markdown',
    '> [!screen]- 语法示例',
    '> ![[example.png]]',
    '```',
    '> [!screen]- 屏幕 old',
    '> ![[old-画面-1.jpg]]',
    'After.',
  ].join('\n');
  const { note: kept, images } = stripScreenBlocks(note);
  assert.deepEqual(images, ['old-画面-1.jpg']);
  assert.match(kept, /> \[!screen\]- 语法示例\n> !\[\[example\.png\]\]/);
  assert.doesNotMatch(kept, /old-画面-1/);
});
