import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COURSE_INDEX_END,
  COURSE_INDEX_START,
  compileCourseImport,
  createCourseMarkdown,
  updateCourseMarkdown,
} from '../src/core/CourseCompiler';
import { writeManagedKnowledgeMarkdown } from '../src/core/KnowledgeMarkdown';
import { readTranscriptFold } from '../src/utils/NoteOutput';
import { upsertVisualSection } from '../src/core/VisualSection';
import { stripScreenBlocks } from '../src/core/ScreenPlacement';

const MINE = 'What I wrote under it.';
const count = (text: string, part: string) => text.split(part).length - 1;

const manifest = compileCourseImport(
  {
    platform: 'youtube',
    sourceType: 'playlist',
    sourceId: 'PL-fixture',
    canonicalSourceUrl: 'https://www.youtube.com/playlist?list=PL-fixture',
    originalUrl: 'https://www.youtube.com/playlist?list=PL-fixture',
    title: 'Fixture course',
    description: '',
    items: [],
  } as never,
  null,
  { now: new Date('2026-07-29T10:00:00.000Z') },
).manifest;

for (const marker of [COURSE_INDEX_START, COURSE_INDEX_END]) {
  void test(`a course index without its ${marker} keeps the notes around it`, () => {
    let text = `Above.\n${createCourseMarkdown(manifest).replace(marker, '')}\n${MINE}\n`;
    for (let sync = 0; sync < 4; sync += 1) {
      text = updateCourseMarkdown(text, manifest);
      assert.match(text, /Above\./);
      assert.ok(text.includes(MINE), `sync ${sync + 1}`);
    }
    // One fresh list is added; later syncs update that one.
    assert.equal(count(text, COURSE_INDEX_START) + count(text, COURSE_INDEX_END), 3);
  });
}

void test('a summary or transcript block without its end marker keeps the text under it', () => {
  for (const kind of ['generated', 'transcript']) {
    const result = { note: 'New note', video_transcript: 'New line' };
    let body = `<!-- video-summary-${kind}:start -->\nOld\n\n${MINE}\n`;
    for (let run = 0; run < 3; run += 1) {
      body = writeManagedKnowledgeMarkdown(body, result as never);
      assert.ok(body.includes(MINE), `${kind}, run ${run + 1}`);
    }
    assert.equal(readTranscriptFold(body), 'New line');
  }
  for (const kind of ['generated', 'evidence', 'attention', 'learning']) {
    const result = {
      note: 'New note',
      attention: { recommended_action: 'read' },
      learning: { flashcards: [{ front: 'f', back: 'b' }], questions: [], feynman_prompts: [] },
      evidence_claims: [{ id: 'c1', claim: 'c', evidence: [] }],
    };
    let body = `<!-- video-summary-${kind}:start -->\nOld\n\n${MINE}\n`;
    for (let run = 0; run < 3; run += 1) {
      body = writeManagedKnowledgeMarkdown(body, result as never, '', { includeDiagnostics: true });
      assert.ok(body.includes(MINE), `${kind} with diagnostics, run ${run + 1}`);
    }
  }
});

void test('an on-screen section without its end marker keeps the text under it', () => {
  const start = '<!-- video-summary-visual:start -->';
  const section = `${start}\nNew\n<!-- video-summary-visual:end -->`;
  let note = `${start}\nOld\n\n${MINE}\n`;
  for (let run = 0; run < 3; run += 1) note = upsertVisualSection(note, section);
  assert.ok(note.includes(MINE));
  assert.ok(stripScreenBlocks(note).note.includes(MINE));
});
