import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { frontmatterBlock } from '../src/core/FrontmatterBlock';

void test('a CRLF note has its properties found, not a second block above them', () => {
  // Re-review 2 2026-12-11 (already in 2.17.0).
  const crlf = '---\r\ntitle: a\r\naliases: [b]\r\n---\r\nBody\r\n';
  assert.deepEqual(frontmatterBlock(crlf), { yaml: 'title: a\naliases: [b]', body: 'Body\r\n' });
  assert.deepEqual(frontmatterBlock('---\ntitle: a\n---\nBody'), {
    yaml: 'title: a',
    body: 'Body',
  });
  assert.equal(frontmatterBlock('No properties'), null);
});
