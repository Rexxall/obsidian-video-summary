import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { linkTargets, linkedFromElsewhere, mentionsName } from '../core/ScreenPlacement';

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
