import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { historyDetailTarget } from '../src/core/NoteArtifactLinks';

void test('a finished history row with a stored record opens the full detail after a restart', () => {
  assert.deepEqual(historyDetailTarget({ result: 'success' }, 'Inbox/a.md', 'vka-1'), {
    kind: 'note',
    path: 'Inbox/a.md',
    artifactId: 'vka-1',
  });
});

void test('failed rows, rows without a note and notes without a record keep the history view', () => {
  assert.equal(historyDetailTarget({ result: 'error' }, 'Inbox/a.md', 'vka-1'), null);
  assert.equal(historyDetailTarget({ result: 'success' }, undefined, 'vka-1'), null);
  assert.equal(historyDetailTarget({ result: 'success' }, 'Inbox/a.md', undefined), null);
});
