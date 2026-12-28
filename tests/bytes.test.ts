import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ownBuffer } from '../src/utils/bytes';

void test('a small file inside a shared buffer is handed over alone', () => {
  const shared = Buffer.from('a line of a note, then the picture');
  const picture = shared.subarray(shared.length - 7);
  assert.equal(picture.slice().buffer.byteLength > 7, true);
  assert.equal(Buffer.from(ownBuffer(picture)).toString(), 'picture');
});

void test('pictures are written to the vault through ownBuffer', () => {
  for (const file of ['src/core/VisualReader.ts', 'src/core/BilibiliImages.ts']) {
    assert.ok(!readFileSync(file, 'utf8').includes('.slice().buffer'), file);
  }
});
