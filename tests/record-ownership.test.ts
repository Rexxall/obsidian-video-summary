import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { noteMenuEntries, shortened } from '../src/core/NoteMenuLabels';
import { carriedOver, forkArtifactId } from '../src/core/RecordOwnership';

const noteFile = (path: string) => ({
  path,
  basename: path.split('/').pop()!.replace(/\.md$/, ''),
  parent: { path: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/' },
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

void test('a long note name is cut in the middle so the folder after it still shows', () => {
  const name =
    '慢性压力如何改写大脑：HPA 軸・海馬・扁桃体と前頭前野の変化（講演の全文書き起こしと要点メモ）';
  const label = noteMenuEntries([noteFile(`Inbox/${name}.md`), noteFile(`重跑/${name}.md`)])[1]!
    .label;
  assert.match(label, /^慢性压力如何改写大脑.*….*要点メモ） · 重跑$/);
  assert.equal(shortened('Short title'), 'Short title');
});
