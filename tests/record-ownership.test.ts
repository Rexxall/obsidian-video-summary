import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { noteMenuEntries } from '../core/NoteMenuLabels';
import { carriedOver, decideRecordOwnership, forkArtifactId } from '../core/RecordOwnership';

const HASH = 'a1b2c3d4e5f6';
const record = (id: string, notePath?: string, sourceHash = HASH) => ({
  artifact_id: id,
  source: { note_path: notePath, source_hash: sourceHash },
});
const exists =
  (...paths: string[]) =>
  (path: string) =>
    paths.includes(path);

void test('a re-run written into a copy gets its own record while the original note is still there', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk (1).md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      noteExists: exists('Inbox/Talk.md', 'Inbox/Talk (1).md'),
    }),
    { kind: 'fork' },
  );
});

void test('running the original again keeps its record', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk.md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      noteExists: exists('Inbox/Talk.md', 'Inbox/Talk (1).md'),
    }),
    { kind: 'same' },
  );
});

void test('a renamed note keeps its record: the old path is gone', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Renamed.md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      noteExists: exists('Inbox/Renamed.md'),
    }),
    { kind: 'same' },
  );
});

void test('running a copy again saves to the copy’s own record, not a third one', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk (1).md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      linked: record('vka-base-n0011aabb', 'Inbox/Talk (1).md'),
      noteExists: exists('Inbox/Talk.md', 'Inbox/Talk (1).md'),
    }),
    { kind: 'own', artifactId: 'vka-base-n0011aabb' },
  );
});

void test('a record of another video linked to the note is not taken as its own', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk (1).md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      linked: record('vka-other', 'Inbox/Talk (1).md', 'ffffeeee0000'),
      noteExists: exists('Inbox/Talk.md', 'Inbox/Talk (1).md'),
    }),
    { kind: 'fork' },
  );
});

void test('old data a copy already took over is not moved back: the original gets a new record', () => {
  // Before this change the copy's run moved the video's record to the copy.
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk.md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk (1).md'),
      noteExists: exists('Inbox/Talk.md', 'Inbox/Talk (1).md'),
    }),
    { kind: 'fork' },
  );
});

void test('a first run, or a run without a note, uses the video’s record', () => {
  assert.deepEqual(
    decideRecordOwnership({ notePath: 'Inbox/Talk.md', sourceHash: HASH, noteExists: exists() }),
    { kind: 'same' },
  );
  assert.deepEqual(
    decideRecordOwnership({
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      noteExists: exists('Inbox/Talk.md'),
    }),
    { kind: 'same' },
  );
});

void test('a copy’s id keeps the video’s id, adds a short tail and stays within the store’s rules', () => {
  const id = forkArtifactId('vka-28a1db2169bd0b3289574ea215adde6b', () => 'C0FFEE12');
  assert.equal(id, 'vka-28a1db2169bd0b3289574ea215adde6b-nc0ffee12');
  assert.match(id, /^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$/);
  const long = forkArtifactId('v'.repeat(128), () => 'zz');
  assert.ok(long.length <= 128);
  assert.match(long, /-n00000000$/);
});

void test('a copy takes the original’s highlights; related notes, courses, date and progress stay', () => {
  const original = {
    highlights: [{ segment_id: 's1' }],
    segments: [{ id: 's1' }],
    related_notes: [{ path: 'Other.md' }],
    course_ids: ['course-a'],
    created_at: '2026-11-01T00:00:00Z',
  };
  const copy = carriedOver(undefined, original);
  assert.deepEqual(copy.highlights, [{ segment_id: 's1' }]);
  assert.deepEqual(copy.highlightSegments, [{ id: 's1' }]);
  assert.deepEqual(copy.relatedNotes, []);
  assert.equal(copy.previousForCourses, undefined);
  assert.equal(copy.createdAt, undefined);

  const same = carriedOver(original, undefined);
  assert.deepEqual(same.relatedNotes, [{ path: 'Other.md' }]);
  assert.equal(same.previousForCourses, original);
  assert.equal(same.createdAt, '2026-11-01T00:00:00Z');
});

void test('an older note that names the record in its properties keeps it, even with a stale path', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk (1).md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Old name.md'),
      noteExists: exists('Inbox/Talk.md', 'Inbox/Talk (1).md'),
      carriers: ['Inbox/Talk.md'],
    }),
    { kind: 'fork' },
  );
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk.md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Old name.md'),
      noteExists: exists('Inbox/Talk.md'),
      carriers: ['Inbox/Talk.md'],
    }),
    { kind: 'same' },
  );
});

const noteFile = (path: string) => ({
  path,
  basename: path.split('/').pop()!.replace(/\.md$/, ''),
  parent: { path: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/' },
});

void test('menu entries add the nearest folder only when two notes share a name', () => {
  const labels = (paths: string[]) =>
    noteMenuEntries(paths.map(noteFile)).map((entry) => entry.label);
  assert.deepEqual(labels(['Inbox/Talk.md', 'Inbox/Talk (1).md']), ['Talk', 'Talk (1)']);
  assert.deepEqual(labels(['North/Lecture.md', 'South/Lecture.md']), [
    'Lecture · North',
    'Lecture · South',
  ]);
  assert.deepEqual(labels(['A/Notes/Lecture.md', 'B/Notes/Lecture.md']), [
    'Lecture · A/Notes',
    'Lecture · B/Notes',
  ]);
  assert.deepEqual(labels(['Inbox/Talk.md', 'Inbox/Talk.md']), ['Talk']);
});

void test('a save later in the same run (auto-rename) keeps the record the run already claimed', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/New Saved Title.md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      claimed: record('vka-base-n0011aabb', 'Inbox/Talk (2).md'),
      noteExists: exists('Inbox/Talk.md', 'Inbox/New Saved Title.md'),
    }),
    { kind: 'own', artifactId: 'vka-base-n0011aabb' },
  );
});

void test('a re-run copy never takes the video’s record, even when its note was deleted', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk (2).md',
      sourceHash: HASH,
      candidate: record('vka-base', undefined),
      isCopy: true,
      noteExists: exists('Inbox/Talk (1).md', 'Inbox/Talk (2).md'),
    }),
    { kind: 'fork' },
  );
  // A note saved again in place, whose record lost its path when the original was deleted, keeps
  // using its own record through the links table.
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk (1).md',
      sourceHash: HASH,
      candidate: record('vka-base', undefined),
      linked: record('vka-base-n0011aabb', 'Inbox/Talk (1).md'),
      noteExists: exists('Inbox/Talk (1).md'),
    }),
    { kind: 'own', artifactId: 'vka-base-n0011aabb' },
  );
});

void test('the note at the record’s path keeps it, even when a plain file copy names it too', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk.md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      noteExists: exists('Inbox/Talk.md', 'Inbox/Talk copy.md'),
      carriers: ['Inbox/Talk.md', 'Inbox/Talk copy.md'],
    }),
    { kind: 'same' },
  );
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk copy.md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      noteExists: exists('Inbox/Talk.md', 'Inbox/Talk copy.md'),
      carriers: ['Inbox/Talk.md', 'Inbox/Talk copy.md'],
    }),
    { kind: 'fork' },
  );
});

void test('a record whose note was deleted is not taken by any other note', () => {
  // A failed copy run again from its note no longer knows it is a copy; an import makes a note.
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk (2).md',
      sourceHash: HASH,
      candidate: record('vka-base', undefined),
      noteExists: exists('Inbox/Talk (1).md', 'Inbox/Talk (2).md'),
    }),
    { kind: 'fork' },
  );
});

void test('a note renamed outside Obsidian keeps its record: the record still names the old path', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Renamed elsewhere.md',
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      noteExists: exists('Inbox/Renamed elsewhere.md'),
    }),
    { kind: 'same' },
  );
});

void test('a note naming the record outranks an unrelated note now sitting at the old path', () => {
  const decide = (notePath: string) =>
    decideRecordOwnership({
      notePath,
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Reused path.md'),
      noteExists: exists('Inbox/Reused path.md', 'Inbox/Legacy owner.md'),
      carriers: ['Inbox/Legacy owner.md'],
    });
  assert.deepEqual(decide('Inbox/Legacy owner.md'), { kind: 'same' });
  assert.deepEqual(decide('Inbox/Reused path.md'), { kind: 'fork' });
});

void test('the original keeps its record after its old id property was cleared on write', () => {
  // The plugin clears an older note's id when it writes back; a plain file copy still names it.
  const decide = (notePath: string) =>
    decideRecordOwnership({
      notePath,
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Talk.md'),
      noteExists: exists('Inbox/Talk.md', 'Inbox/Talk copy.md'),
      carriers: ['Inbox/Talk copy.md'],
      ownerEvidence: 'link-matches',
    });
  assert.deepEqual(decide('Inbox/Talk.md'), { kind: 'same' });
  assert.deepEqual(decide('Inbox/Talk copy.md'), { kind: 'fork' });
});

void test('a deleted note’s record is not revived by a plain copy that names it', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk copy.md',
      sourceHash: HASH,
      candidate: {
        artifact_id: 'vka-base',
        source: { source_hash: HASH, note_removed_at: '2026-12-02T00:00:00Z' },
      },
      noteExists: exists('Inbox/Talk copy.md'),
      carriers: ['Inbox/Talk copy.md'],
    }),
    { kind: 'fork' },
  );
});

void test('a note at the record’s path that names another video does not hold the record', () => {
  const decide = (notePath: string) =>
    decideRecordOwnership({
      notePath,
      sourceHash: HASH,
      candidate: record('vka-base', 'Inbox/Other video.md'),
      noteExists: exists('Inbox/Other video.md', 'Inbox/New.md'),
      ownerEvidence: 'contradicts',
    });
  assert.deepEqual(decide('Inbox/Other video.md'), { kind: 'fork' });
  assert.deepEqual(decide('Inbox/New.md'), { kind: 'fork' });
});

void test('a record an older version left without a note is not taken by a copy naming it', () => {
  assert.deepEqual(
    decideRecordOwnership({
      notePath: 'Inbox/Talk copy.md',
      sourceHash: HASH,
      candidate: record('vka-base', undefined),
      noteExists: exists('Inbox/Talk copy.md'),
      carriers: ['Inbox/Talk copy.md'],
    }),
    { kind: 'fork' },
  );
});
