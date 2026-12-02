import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { linkedFromElsewhere } from '../core/ScreenPlacement';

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
