import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  linkTargets,
  linkedFromElsewhere,
  mentionsName,
  stripScreenBlocks,
} from '../src/core/ScreenPlacement';

void test('a frame another note still embeds is not trashed when one note re-reads its screens', () => {
  const links = {
    'Inbox/Talk.md': { 'Inbox/frame.png': 1 },
    'Inbox/Talk (1).md': { 'Inbox/frame.png': 1 },
    'Inbox/Other.md': { 'Other/frame.png': 1 },
  };
  assert.equal(linkedFromElsewhere(links, 'Inbox/frame.png', 'Inbox/Talk (1).md'), true);
  assert.equal(linkedFromElsewhere(links, 'Other/frame.png', 'Inbox/Other.md'), false);
  assert.equal(linkedFromElsewhere(links, 'Inbox/unused.png', 'Inbox/Talk.md'), false);
});

void test('links are read decoded and without size or heading, wiki and Markdown alike', () => {
  const text = [
    'Slide 04 · ![Slide 04](Lecture%20slide-%E7%94%BB%E9%9D%A2-0042.png)',
    '![[North/Panel-画面-0060.png|600]]',
    '[see](<Folder with space/Note.md#Part>)',
  ].join('\n');
  assert.deepEqual(linkTargets(text), [
    'North/Panel-画面-0060.png',
    'Lecture slide-画面-0042.png',
    'Folder with space/Note.md',
  ]);
  assert.equal(mentionsName(text, 'Lecture slide-画面-0042.png'), true);
  assert.equal(mentionsName(text, 'Elsewhere.png'), false);
});

void test('a frame line the reader wrote without a time stays; a written frame with its time goes', () => {
  const note = [
    'My annotation',
    '![Saved slide](Saved%20slide-%E7%94%BB%E9%9D%A2-0046.png)',
    '![总览](s-%E7%94%BB%E9%9D%A2-439.jpg) [04:39](https://x?t=279)',
    '![plain](s-画面-12.png) [00:12]',
  ].join('\n');
  const stripped = stripScreenBlocks(note, true);
  assert.match(stripped.note, /Saved%20slide/);
  assert.deepEqual(stripped.images, ['s-画面-439.jpg', 's-画面-12.png']);
});

void test('names with parentheses are found in links that encode them', () => {
  const text = 'Slide · ![x](Lecture%20%28final%29-%E7%94%BB%E9%9D%A2-0044.png)';
  assert.equal(mentionsName(text, 'Lecture (final)-画面-0044.png'), true);
  assert.deepEqual(linkTargets(text), ['Lecture (final)-画面-0044.png']);
});

void test('Markdown targets with nested or literal parentheses are read whole', () => {
  const text = [
    'A · ![a](Frame%20((nested))-%E7%94%BB%E9%9D%A2-0062.png)',
    'B · ![b](Frame%20(proof)-画面-0049.png "title")',
    'C · ![c](<Folder name/Frame (x).png>)',
  ].join('\n');
  assert.deepEqual(linkTargets(text), [
    'Frame ((nested))-画面-0062.png',
    'Frame (proof)-画面-0049.png',
    'Folder name/Frame (x).png',
  ]);
});

void test('escaped parentheses and reference-style images count as links to the frame', () => {
  const text = [
    '![kept](Frame%20\\(\\(nested\\)\\)-画面-0062.png)',
    '',
    '![kept][proof]',
    '',
    '[proof]: Frame%20((nested))-画面-0062.png',
    '[other]: <Folder/Frame (x).png> "title"',
  ].join('\n');
  assert.equal(mentionsName(text, 'Frame ((nested))-画面-0062.png'), true);
  assert.deepEqual(linkTargets(text), [
    'Frame ((nested))-画面-0062.png',
    'Folder/Frame (x).png',
    'Frame ((nested))-画面-0062.png',
  ]);
});
