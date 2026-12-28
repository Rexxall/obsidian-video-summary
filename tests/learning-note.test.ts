import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeManagedKnowledgeMarkdown } from '../src/core/KnowledgeMarkdown';
import type { ProcessingResult } from '../src/types';

const URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const segment = (id: string, start: number | null, text: string) => ({
  id,
  start,
  end: null,
  text,
  timing_quality: start === null ? 'none' : 'exact',
});
const result = {
  video_segments: [
    segment('s1', 75, 'Light turns into sugar.'),
    segment('s2', null, 'Chlorophyll looks green.'),
  ],
  learning: {
    flashcards: [
      { id: 'c1', front: 'What is made?', back: 'CARD ANSWER', evidence_segment_ids: ['s1'] },
    ],
    questions: [
      {
        id: 'q1',
        type: 'multiple-choice',
        prompt: 'Which colour?',
        choices: ['Red', 'Green'],
        answer: 'QUIZ ANSWER',
        explanation: 'QUIZ REASON',
        evidence_segment_ids: ['s2', 'missing'],
      },
    ],
    feynman_prompts: [],
  },
} as unknown as ProcessingResult;

/** What shows before anything is unfolded: all lines but the insides of folded callouts. */
function visible(markdown: string): string {
  let folded = false;
  return markdown
    .split('\n')
    .filter((line) => {
      if (/^> \[![\w-]+\]- /.test(line)) return (folded = true);
      if (!line.startsWith('>')) folded = false;
      return !folded;
    })
    .join('\n');
}

void test('answers and their evidence stay folded until opened; questions and choices show', () => {
  const note = writeManagedKnowledgeMarkdown('', result, URL);
  const shown = visible(note);
  for (const text of ['What is made?', 'Which colour?', 'Red', 'Green', '^c1', '^q1']) {
    assert.ok(shown.includes(text), text);
  }
  for (const text of ['CARD ANSWER', 'QUIZ ANSWER', 'QUIZ REASON', 'Chlorophyll', '1:15']) {
    assert.ok(note.includes(text), `written: ${text}`);
    assert.ok(!shown.includes(text), `folded: ${text}`);
  }
  assert.doesNotMatch(note, /\|\|/);
});

void test('evidence links to its moment; without a time it is quoted, never a dead id', () => {
  const note = writeManagedKnowledgeMarkdown('', result, URL);
  assert.match(note, /\[1:15\]\(<https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ&t=75s>\)/);
  assert.match(note, /Chlorophyll looks green/);
  assert.doesNotMatch(note, /#\^|missing/);
  const untimed = writeManagedKnowledgeMarkdown('', { ...result, timing_quality: 'none' }, URL);
  assert.doesNotMatch(untimed, /t=75s|1:15/);
  assert.match(untimed, /Light turns into sugar/);
});
