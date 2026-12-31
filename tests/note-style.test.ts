import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { noteMessages } from '../src/core/LiteTier';
import {
  ITHACA_NOTE_STYLE,
  fillNoteStyle,
  NOTE_PROMPT_VERSION,
  linkTimestamps,
  dropTimestamps,
  separateTables,
  noteImagesFor,
  sharpestNoteImages,
  promptVersionFor,
} from '../src/core/NoteStyle';
import { LEGACY_ITHACA_NOTE_STYLE } from './fixtures-legacy-style';
import { markNoteBody } from '../src/utils/themeMarks';

test('a YouTube video offers its cover and three frames; other links offer none', () => {
  const images = noteImagesFor('https://www.youtube.com/watch?v=NNnIGh9g6fA&t=95');
  assert.deepEqual(
    images.map((image) => image.url.replace('https://i.ytimg.com/vi/NNnIGh9g6fA/', '')),
    ['hqdefault.jpg', 'hq1.jpg', 'hq2.jpg', 'hq3.jpg'],
  );
  assert.equal(noteImagesFor('https://youtu.be/NNnIGh9g6fA').length, 4);
  assert.equal(noteImagesFor('https://www.youtube.com/shorts/NNnIGh9g6fA').length, 4);
  assert.deepEqual(noteImagesFor('https://www.bilibili.com/video/BV1xx411c7mD'), []);
  assert.deepEqual(noteImagesFor(undefined), []);
});

test('note pictures use the largest size that exists', async () => {
  const images = noteImagesFor('https://youtu.be/NNnIGh9g6fA');
  const names = async (has: (name: string) => boolean | Promise<boolean>, wait?: number) =>
    (await sharpestNoteImages(images, async (url) => has(url.split('/').pop() || ''), wait)).map(
      (image) => image.url.split('/').pop(),
    );
  assert.deepEqual(await names(() => true), [
    'maxresdefault.jpg',
    'maxres1.jpg',
    'maxres2.jpg',
    'maxres3.jpg',
  ]);
  // No large cover, but large frames: the small cover with its black bars is left out.
  assert.deepEqual(await names((name) => name !== 'maxresdefault.jpg'), [
    'maxres1.jpg',
    'maxres2.jpg',
    'maxres3.jpg',
  ]);
  assert.deepEqual(await names((name) => name.startsWith('sd')), [
    'sddefault.jpg',
    'sd1.jpg',
    'sd2.jpg',
    'sd3.jpg',
  ]);
  const small = ['hqdefault.jpg', 'hq1.jpg', 'hq2.jpg', 'hq3.jpg'];
  assert.deepEqual(await names(() => false), small);
  assert.deepEqual(await names(() => Promise.reject(new Error('offline'))), small);
  assert.deepEqual(await names(() => new Promise<boolean>(() => {}), 10), small);
  const saved = [{ url: 'Files/cover.jpg', label: 'cover' }];
  assert.deepEqual(await sharpestNoteImages(saved, async () => true), saved);
});

test('times in a note link to that second of the video, outside code and diagrams', () => {
  const note = [
    '- the claim [06:16]',
    '- an hour in [1:02:03]',
    '- already a link [07:00](https://example.com)',
    '```mermaid',
    'A["at [00:10]"]',
    '```',
  ].join('\n');
  const linked = linkTimestamps(note, 'https://www.youtube.com/watch?v=NNnIGh9g6fA');
  assert.match(linked, /\[06:16\]\(https:\/\/www\.youtube\.com\/watch\?v=NNnIGh9g6fA&t=376\)/);
  assert.match(linked, /\[1:02:03\]\(https:\/\/www\.youtube\.com\/watch\?v=NNnIGh9g6fA&t=3723\)/);
  assert.match(linked, /\[07:00\]\(https:\/\/example\.com\)/);
  assert.match(linked, /A\["at \[00:10\]"\]/);
  const bilibili = linkTimestamps('- [01:05]', 'https://www.bilibili.com/video/BV1xx411c7mD?p=2');
  assert.equal(bilibili, '- [01:05](https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=65)');
  assert.equal(linkTimestamps('- [01:05]', undefined), '- [01:05]');
  assert.equal(
    linkTimestamps('- range [00:26–00:52]', 'https://www.youtube.com/watch?v=NNnIGh9g6fA'),
    '- range [00:26–00:52](https://www.youtube.com/watch?v=NNnIGh9g6fA&t=26)',
  );
});

test('a transcript without timing keeps no guessed times, but code and real links stay', () => {
  const note = [
    '- the first follower matters [03:00]',
    '- a range [00:26–00:52] in the middle',
    '- already a link [07:00](https://example.com)',
    '- code `array[00:10]` and a link [[00:10]]',
    '```',
    'at [00:10]',
    '```',
  ].join('\n');
  assert.equal(
    dropTimestamps(note),
    [
      '- the first follower matters',
      '- a range in the middle',
      '- already a link [07:00](https://example.com)',
      '- code `array[00:10]` and a link [[00:10]]',
      '```',
      'at [00:10]',
      '```',
    ].join('\n'),
  );
});

test('dropping times keeps headings, list items and every kind of code intact', () => {
  const note = [
    '## [00:15]: Intro',
    '## [00:30]：中文标题',
    '- [01:45]: a bullet',
    '- [02:00]：中文要点',
    '1. [02:05] a step',
    '> - [02:10] quoted item',
    'see this ([02:15]) and （[02:30]） here',
    '~~~',
    'at [03:15]',
    '~~~',
    '> ```text',
    '> at [03:00]',
    '> ```',
  ].join('\n');
  assert.equal(
    dropTimestamps(note),
    [
      '## Intro',
      '## 中文标题',
      '- a bullet',
      '- 中文要点',
      '1. a step',
      '> - quoted item',
      'see this and here',
      '~~~',
      'at [03:15]',
      '~~~',
      '> ```text',
      '> at [03:00]',
      '> ```',
    ].join('\n'),
  );
});

test('two times written side by side stay apart, and a range may use a wave dash', () => {
  const url = 'https://www.youtube.com/watch?v=NNnIGh9g6fA';
  const linked = linkTimestamps('- 発言 [01:41][01:46]', url);
  assert.equal(linked, `- 発言 [01:41](${url}&t=101) [01:46](${url}&t=106)`);
  assert.equal(linkTimestamps('- 範囲 [01:41〜01:46]', url), `- 範囲 [01:41〜01:46](${url}&t=101)`);
  assert.equal(linkTimestamps('- [01:41～01:46]', url), `- [01:41～01:46](${url}&t=101)`);
});

test('the Ithaca style writes its stickers and labels in the note language', () => {
  const chinese = /值得看|可略读|可跳过|核心摘要|原话|行动清单|所以/;
  const zh = fillNoteStyle(ITHACA_NOTE_STYLE, { language: 'zh' });
  for (const word of ['值得看', '可略读', '可跳过', '核心摘要', '原话', '行动清单', '所以']) {
    assert.ok(zh.includes(word), word);
  }
  const ja = fillNoteStyle(ITHACA_NOTE_STYLE, { language: 'ja' });
  assert.doesNotMatch(ja, chinese);
  assert.match(ja, /<span class="ih-sticker">必見<\/span>/);
  assert.match(ja, /> > \[!receipt\] 発言/);
  const en = fillNoteStyle(ITHACA_NOTE_STYLE, { language: 'en' });
  assert.doesNotMatch(en, chinese);
  assert.match(en, /titled "Summary"/);
  assert.doesNotMatch(en, /\{\{/);
  // Without a language the labels stay Chinese, as before.
  assert.ok(fillNoteStyle(ITHACA_NOTE_STYLE, {}).includes('核心摘要'));
});

test('a style saved from the old preset gets the labels of the note language too', () => {
  const ja = fillNoteStyle(LEGACY_ITHACA_NOTE_STYLE, { language: 'ja' });
  assert.doesNotMatch(ja, /值得看|核心摘要|原话|行动清单/);
  assert.match(ja, /必見/);
  assert.equal(
    fillNoteStyle(LEGACY_ITHACA_NOTE_STYLE, { language: 'zh' }),
    fillNoteStyle(ITHACA_NOTE_STYLE, { language: 'zh' }),
  );
  // An earlier preset with single receipts, kept by some vaults, is upgraded too.
  const older = 'Quotes: "> [!receipt] 原话" callouts. Title "核心摘要". "> [!todo] 行动清单"';
  const olderJa = fillNoteStyle(
    older.replace('Title "核心摘要".', 'The summary callout is titled "核心摘要".'),
    {
      language: 'ja',
    },
  );
  assert.doesNotMatch(olderJa, /原话|核心摘要|行动清单/);
  // A style the reader wrote is left as written.
  assert.equal(fillNoteStyle('用中文标签「原话」', { language: 'ja' }), '用中文标签「原话」');
});

test('times past the hour link too, and minutes past 60 read as hours', () => {
  const url = 'https://www.youtube.com/watch?v=NNnIGh9g6fA';
  assert.equal(linkTimestamps('- [87:30]', url), `- [1:27:30](${url}&t=5250)`);
  assert.equal(linkTimestamps('- [104:41]', url), `- [1:44:41](${url}&t=6281)`);
  assert.equal(linkTimestamps('- [1:44:41]', url), `- [1:44:41](${url}&t=6281)`);
  assert.equal(linkTimestamps('- [59:59]', url), `- [59:59](${url}&t=3599)`);
});

test('a writing style changes the cache version, so notes in an old style are not reused', () => {
  assert.equal(promptVersionFor(''), NOTE_PROMPT_VERSION);
  assert.equal(promptVersionFor('   '), NOTE_PROMPT_VERSION);
  const ithaca = promptVersionFor(ITHACA_NOTE_STYLE);
  assert.notEqual(ithaca, NOTE_PROMPT_VERSION);
  assert.equal(ithaca, promptVersionFor(ITHACA_NOTE_STYLE));
  assert.notEqual(ithaca, promptVersionFor(`${ITHACA_NOTE_STYLE}.`));
});

test('the light tier sends the style and the pictures to the model', () => {
  const [, user] = noteMessages({
    segments: [{ id: 's1', start: 1, end: 2, text: 'hello' }],
    title: 'T',
    language: 'zh',
    metadata: {
      note_style: fillNoteStyle(ITHACA_NOTE_STYLE, { language: 'zh' }),
      note_images: noteImagesFor('https://youtu.be/NNnIGh9g6fA'),
    },
  });
  assert.match(user.content, /WRITING STYLE/);
  assert.match(user.content, /> > \[!receipt\] 原话/);
  assert.match(user.content, /\[!receipts\]/);
  assert.match(user.content, /flowchart LR/);
  assert.match(user.content, /hq2\.jpg \(frame from the middle, exact time unknown\)/);
});

test('a note the model already circled keeps one circle', () => {
  const note = 'A <span class="ih-circ">key phrase</span> and ==another==.';
  const marked = markNoteBody(note, 'takeaway');
  assert.equal(marked.match(/class="ih-circ"/g)?.length, 1);
  // The reader moved the circle last time: theirs wins.
  const moved = markNoteBody(note, 'takeaway', {
    subOutside: false,
    circleOutside: false,
    circleInside: 'another',
  });
  assert.equal(moved.match(/class="ih-circ"/g)?.length, 1);
  assert.match(moved, /<span class="ih-circ">another<\/span>/);
});

test('a table right under a line gets the blank line Obsidian needs', () => {
  const note = '**The point.**\n| a | b |\n|---|---|\n| 1 | 2 |\n- after';
  assert.equal(
    separateTables(note),
    '**The point.**\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- after',
  );
  const quoted = '> [!info] x\n> | a |\n> |---|';
  assert.equal(separateTables(quoted), quoted);
  const fenced = 'x\n```\n| a |\n```';
  assert.equal(separateTables(fenced), fenced);
});

test("the Ithaca style gets the video's channel, date, length and id; frames get their times", () => {
  const filled = fillNoteStyle(ITHACA_NOTE_STYLE, {
    channel: 'バイエンス',
    date: '2026.11.11',
    duration: '9:46',
    videoId: 'lAxKiwd1QLo',
  });
  assert.match(filled, /<span class="ih-postmark">バイエンス<br>2026\.11\.11<\/span>/);
  assert.match(filled, /<span class="ih-barcode">9:46 · lAxKiwd1QLo<\/span>/);
  assert.doesNotMatch(filled, /\{\{/);
  assert.equal(fillNoteStyle('{{channel}}', { channel: '<b>x\ny' }), 'b x y');
  assert.equal(fillNoteStyle('', { channel: 'x' }), '');
  const frames = noteImagesFor('https://youtu.be/lAxKiwd1QLo');
  // YouTube does not say when its frames were taken, so the model gets no time to print.
  for (const frame of frames) assert.doesNotMatch(frame.label, /\d/);
});

void test('inline code that starts with = is kept from running as a Dataview query', async () => {
  const { quietInlineQueries } = await import('../src/core/NoteStyle');
  const out = quietInlineQueries('`saves 200,000` / `= same thing` / `$=dv.x`\n```\n`= keep`\n```');
  assert.equal(out, '`saves 200,000` / `\u200B= same thing` / `\u200B$=dv.x`\n```\n`= keep`\n```');
});

void test('bold that ends on punctuation before a letter gets a hair space so the editor closes it', async () => {
  const { closeCjkBold } = await import('../src/core/NoteStyle');
  assert.equal(
    closeCjkBold('的**外向性（extroversion）**得分；**普通**词；`**x）**y`'),
    '的**外向性（extroversion）**\u200A得分；**普通**词；`**x）**y`',
  );
  assert.equal(closeCjkBold('说**「好」**。'), '说\u200A**「好」**。');
  assert.equal(closeCjkBold('```\n**a）**b\n```'), '```\n**a）**b\n```');
});
