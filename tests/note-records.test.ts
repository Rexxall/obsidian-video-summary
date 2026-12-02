import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { NoteRecords, chooseSaveTarget, type RecordView } from '../core/NoteRecords';

const A = 'https://www.youtube.com/watch?v=VideoAAAAA1';
const B = 'https://www.youtube.com/watch?v=VideoBBBBB2';

/** A small vault: notes with a link and maybe an older id property; records with their note path. */
function world(
  notes: Record<string, { link?: string; property?: string; created?: number }>,
  records: Array<{
    id: string;
    note?: string;
    url?: string;
    removed?: boolean;
    hash?: string;
    created?: number;
  }>,
) {
  const views = new Map<string, RecordView>(
    records.map((record) => [
      record.id,
      {
        artifact_id: record.id,
        source: {
          url: record.url ?? A,
          note_path: record.note,
          note_created: record.created,
          note_removed_at: record.removed ? '2026-12-02T00:00:00Z' : undefined,
          source_hash: record.hash ?? 'aaaa1111',
        },
      },
    ]),
  );
  return new NoteRecords({
    record: (id) => views.get(id),
    linkedId: (path) => records.find((record) => record.note === path)?.id,
    linkedPath: (id) => views.get(id)?.source.note_path,
    propertyId: (path) => notes[path]?.property,
    videoLink: (path) => notes[path]?.link,
    notesNaming: (id) => Object.keys(notes).filter((path) => notes[path]!.property === id),
    recordsAt: (path) =>
      records.filter((record) => record.note === path).map((record) => record.id),
    noteCreated: (path) => notes[path]?.created,
    exists: (path) => path in notes,
  });
}

void test('a note reads the record that names it, and the record points back', () => {
  const records = world({ 'A.md': { link: A } }, [{ id: 'vka-a', note: 'A.md' }]);
  assert.equal(records.recordIdFor('A.md'), 'vka-a');
  assert.equal(records.noteFor('vka-a'), 'A.md');
});

void test('a re-run copy gets a new record while the original keeps its own', () => {
  const records = world({ 'A.md': { link: A }, 'A (1).md': { link: A } }, [
    { id: 'vka-a', note: 'A.md' },
  ]);
  const input = { notePath: 'A (1).md', sourceHash: 'aaaa1111', videoId: 'vka-a', isCopy: true };
  assert.deepEqual(records.claim(input), { kind: 'new' });
  assert.equal(records.claim({ ...input, notePath: 'A.md', isCopy: false }).kind === 'new', false);
});

void test('a note saved again in the same run, or again later, keeps its own record', () => {
  const records = world({ 'A.md': { link: A }, 'A (1).md': { link: A } }, [
    { id: 'vka-a', note: 'A.md' },
    { id: 'vka-a-n00000001', note: 'A (1).md' },
  ]);
  assert.deepEqual(
    records.claim({ notePath: 'A (1).md', sourceHash: 'aaaa1111', videoId: 'vka-a' }),
    { kind: 'own', artifactId: 'vka-a-n00000001' },
  );
  assert.deepEqual(
    records.claim({
      notePath: 'Renamed.md',
      sourceHash: 'aaaa1111',
      videoId: 'vka-a',
      claimedId: 'vka-a-n00000001',
    }),
    { kind: 'own', artifactId: 'vka-a-n00000001' },
  );
});

void test('a record whose note was deleted belongs to no note and is taken by none', () => {
  const records = world({ 'Copy.md': { link: A, property: 'vka-a' } }, [
    { id: 'vka-a', removed: true },
  ]);
  assert.equal(records.recordIdFor('Copy.md'), undefined);
  assert.equal(records.noteFor('vka-a'), undefined);
  assert.deepEqual(
    records.claim({ notePath: 'Copy.md', sourceHash: 'aaaa1111', videoId: 'vka-a' }),
    {
      kind: 'new',
    },
  );
});

void test('an older note naming its record keeps it; a plain file copy of it does not', () => {
  const records = world(
    { 'A.md': { link: A, property: 'vka-a' }, 'A copy.md': { link: A, property: 'vka-a' } },
    [{ id: 'vka-a', note: 'A.md' }],
  );
  assert.equal(records.recordIdFor('A.md'), 'vka-a');
  assert.equal(records.recordIdFor('A copy.md'), undefined);
  assert.deepEqual(
    records.claim({ notePath: 'A copy.md', sourceHash: 'aaaa1111', videoId: 'vka-a' }),
    { kind: 'new' },
  );
  // It may still re-process from the original's saved inputs; the save then makes its own record.
  assert.equal(records.inputRecordFor('A copy.md'), 'vka-a');
});

void test('an older note renamed outside Obsidian keeps its record when it is the only one naming it', () => {
  const records = world({ 'Renamed.md': { link: A, property: 'vka-a' } }, [
    { id: 'vka-a', note: 'Old name.md' },
  ]);
  assert.equal(records.recordIdFor('Renamed.md'), 'vka-a');
  assert.equal(records.noteFor('vka-a'), 'Renamed.md');
});

void test('a note at the record’s path that names or links another video does not own it', () => {
  const linked = world({ 'Reused.md': { link: B } }, [{ id: 'vka-a', note: 'Reused.md' }]);
  assert.equal(linked.recordIdFor('Reused.md'), undefined);
  assert.equal(linked.noteFor('vka-a'), undefined);
  const named = world({ 'Reused.md': { property: 'vka-b' } }, [{ id: 'vka-a', note: 'Reused.md' }]);
  assert.equal(named.recordIdFor('Reused.md'), undefined);
  // A note naming the record whose link was changed to another video: both say different things.
  const switched = world({ 'A.md': { link: B, property: 'vka-a' } }, [
    { id: 'vka-a', note: 'A.md' },
  ]);
  assert.equal(switched.recordIdFor('A.md'), undefined);
});

void test('an import goes to the note owning the video’s record, else to a new note', () => {
  const owned = world({ 'A.md': { link: A } }, [{ id: 'vka-a', note: 'A.md' }]);
  assert.equal(owned.noteFor('vka-a'), 'A.md');
  const stray = world({ 'B.md': { link: B, property: 'vka-a' } }, []);
  assert.equal(stray.noteFor('vka-a'), undefined);
  assert.equal(stray.recordIdFor('B.md'), undefined);
});

void test('a plain copy of an older note does not take its record after the original is deleted outside Obsidian', () => {
  // Renamed outside Obsidian: same creation time, the record follows the note.
  const renamed = world({ 'Renamed.md': { link: A, property: 'vka-a', created: 1 } }, [
    { id: 'vka-a', note: 'A.md', created: 1 },
  ]);
  assert.equal(renamed.recordIdFor('Renamed.md'), 'vka-a');
  // A copy made later, its original then deleted: its own creation time, so not the record's note.
  const copy = world({ 'A copy.md': { link: A, property: 'vka-a', created: 2 } }, [
    { id: 'vka-a', note: 'A.md', created: 1 },
  ]);
  assert.equal(copy.recordIdFor('A copy.md'), undefined);
  assert.equal(copy.noteFor('vka-a'), undefined);
});

void test('a new note at the path of a note deleted outside Obsidian does not own its record', () => {
  const records = world({ 'A.md': { link: A, created: 5 } }, [
    { id: 'vka-a', note: 'A.md', created: 1 },
  ]);
  assert.equal(records.recordIdFor('A.md'), undefined);
});

void test('an older note whose link changed to another video drops the id property of its old record', async () => {
  const records = world({ 'A.md': { link: B, property: 'vka-a', created: 1 } }, [
    { id: 'vka-a', note: 'A.md', created: 1 },
  ]);
  const target = await chooseSaveTarget(
    {
      records,
      load: async () => undefined,
      freeId: async () => 'vka-b-n00000001',
    },
    { notePath: 'A.md', sourceHash: 'bbbb2222', videoId: 'vka-b' },
  );
  assert.equal(target.artifactId, 'vka-b');
  assert.equal(target.replacedId, 'vka-a');
});

void test('a plain copy put at the original’s path does not take its record through the copied property', () => {
  const records = world({ 'A.md': { link: A, property: 'vka-a', created: 222 } }, [
    { id: 'vka-a', note: 'A.md', created: 111 },
  ]);
  assert.equal(records.recordIdFor('A.md'), undefined);
  assert.equal(records.noteFor('vka-a'), undefined);
});
