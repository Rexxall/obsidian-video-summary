import { strict as assert } from 'node:assert';
import { test } from 'node:test';

type TimestampLinksModule = typeof import('../src/core/TimestampLinks');
// @ts-expect-error Node's strip-types test runner loads this TypeScript source directly.
const { timestampForNote }: TimestampLinksModule = await import('../src/core/TimestampLinks.ts');

const note = 'https://www.youtube.com/watch?v=WuyPuH9ojCE';

void test('a time link to the note’s own video gives the second to play', () => {
  assert.equal(timestampForNote('https://www.youtube.com/watch?v=WuyPuH9ojCE&t=80', note), 80);
  assert.equal(timestampForNote('https://youtu.be/WuyPuH9ojCE?t=1m20s', note), 80);
  assert.equal(timestampForNote('https://www.youtube.com/watch?v=WuyPuH9ojCE&t=80s', note), 80);
  assert.equal(
    timestampForNote(
      'https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=65',
      'https://www.bilibili.com/video/BV1xx411c7mD?p=2',
    ),
    65,
  );
});

void test('other links are left to the browser', () => {
  assert.equal(timestampForNote('https://www.youtube.com/watch?v=WuyPuH9ojCE', note), null);
  assert.equal(timestampForNote('https://www.youtube.com/watch?v=zAFcV7zuUDA&t=80', note), null);
  assert.equal(timestampForNote('https://example.com/?t=80', note), null);
  assert.equal(
    timestampForNote('https://www.youtube.com/watch?v=WuyPuH9ojCE&t=80', undefined),
    null,
  );
  assert.equal(
    timestampForNote(
      'https://www.bilibili.com/video/BV1xx411c7mD?p=3&t=65',
      'https://www.bilibili.com/video/BV1xx411c7mD?p=2',
    ),
    null,
  );
});
