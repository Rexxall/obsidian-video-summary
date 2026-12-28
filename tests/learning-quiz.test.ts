import * as assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { buildNotePrompt } from '../tools/note-prompt.mjs';
import type { Chat, ChatMessage } from '../src/core/LiteTier';
import { keepGroundedQuestions, runLiteJob } from '../src/core/LiteRunner';
import { buildRichFrontmatterFields, renderLearningMarkdown } from '../src/core/KnowledgeMarkdown';
import { DEFAULT_SETTINGS, withDefaultSettings } from '../src/constants';
import { answersMatch, questionGrading } from '../src/views/learningGrading';

const NOTE = {
  video_title: 'Sleep',
  note_title: '睡眠与记忆',
  tldr: '睡眠巩固记忆。',
  summary: '睡眠如何帮助记忆。',
  note: '> [!summary] 摘要\n> 睡眠巩固记忆。',
  content_type: 'general',
  evidence_claims: [],
};

function chatOf(reply: (messages: ChatMessage[]) => string): Chat {
  return async (messages, _jsonMode, onText) => {
    const text = reply(messages);
    onText(text, 0);
    return text;
  };
}

const TRANSCRIPT = [
  '[00:05] sleep helps you keep what you learned',
  '[00:40] the brain replays the day while you sleep',
  '[01:20] one night without sleep cuts recall by a third',
  '[02:10] so study in the evening and sleep on it',
].join('\n');

function idsIn(prompt: string): string[] {
  return Array.from(prompt.matchAll(/\((vs-[0-9a-f]{8})\)/g), (match) => match[1]);
}

void test('with learning and self-test on, the light tier asks for three questions tied to timed lines', async () => {
  let prompt = '';
  const chat = chatOf((messages) => {
    prompt = messages[1].content;
    const ids = idsIn(prompt);
    const question = (n: number, segment: string) => ({
      prompt: `Why ${n}?`,
      answer: `Because ${n}.`,
      evidence_segment_ids: [segment],
    });
    return JSON.stringify({
      ...NOTE,
      learning: {
        flashcards: [{ front: 'f', back: 'b', evidence_segment_ids: [ids[0]] }],
        questions: [
          question(1, ids[1]),
          // An id the transcript never had is dropped, and so is its question.
          question(2, 'vs-deadbeef'),
          question(3, ids[2]),
          question(4, ids[3]),
          question(5, ids[0]),
        ],
        feynman_prompts: [],
      },
    });
  });
  const result = await runLiteJob(
    { chat, model: 'lab-local', selfTestQuestions: true },
    {
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      transcript: TRANSCRIPT,
      generateLearning: true,
    },
    'summary',
    'en',
    () => undefined,
  );
  assert.doesNotMatch(prompt, /"questions":\[\]/);
  assert.match(prompt, /exactly 3 questions/);
  const questions = result.learning?.questions || [];
  assert.equal(questions.length, 3);
  const timed = new Map(
    (result.video_segments || []).map((segment) => [segment.id, segment.start] as const),
  );
  for (const question of questions) {
    assert.ok(question.evidence_segment_ids?.length, question.prompt);
    for (const id of question.evidence_segment_ids || []) {
      assert.equal(typeof timed.get(id), 'number', `${question.prompt} cites a timed line`);
    }
  }
  assert.deepEqual(
    questions.map((question) => question.prompt),
    ['Why 1?', 'Why 3?', 'Why 4?'],
  );
  assert.equal(result.learning?.flashcards?.length, 1);
});

void test('a transcript without times keeps questions that cite real lines, with no time invented', async () => {
  let prompt = '';
  const chat = chatOf((messages) => {
    prompt = messages[1].content;
    const ids = idsIn(prompt);
    return JSON.stringify({
      ...NOTE,
      learning: {
        flashcards: [],
        questions: [
          { prompt: 'How?', answer: 'Like this.', evidence_segment_ids: [ids[0]] },
          { prompt: 'Where?', answer: 'Nowhere.', evidence_segment_ids: [] },
        ],
      },
    });
  });
  const result = await runLiteJob(
    { chat, model: 'lab-local', selfTestQuestions: true },
    {
      transcript: 'Sleep helps you keep what you learned. The brain replays the day.',
      generateLearning: true,
    },
    'summary',
    'en',
    () => undefined,
  );
  assert.match(prompt, /exactly 3 questions/);
  assert.deepEqual(
    result.learning?.questions?.map((question) => question.prompt),
    ['How?'],
  );
});

void test('with learning off the light tier prompt and result are unchanged', async () => {
  let prompt = '';
  const chat = chatOf((messages) => {
    prompt = messages[1].content;
    return JSON.stringify(NOTE);
  });
  const result = await runLiteJob(
    { chat, model: 'lab-local' },
    { transcript: TRANSCRIPT },
    'summary',
    'en',
    () => undefined,
  );
  assert.doesNotMatch(prompt, /- learning:/);
  assert.equal(result.learning, undefined);
});

// Hashes of the prompt before the light tier asked for questions. Learning off, and the backend
// workflow's learning-on prompt (it never sends quiz_questions), must stay word for word the same.
void test('the note prompt for learning off and for the backend is word for word what it was', () => {
  const segments = [
    { id: 'vs-aaaa0001', start: 1, end: 5, text: 'sleep helps memory' },
    { id: 'vs-aaaa0002', start: 25, end: 30, text: 'because the brain replays the day' },
  ];
  const hash = (metadata: Record<string, unknown>) =>
    createHash('sha256')
      .update(
        buildNotePrompt({
          segments,
          transcript: 'x',
          title: 'T',
          author: 'A',
          language: 'en',
          metadata,
        }),
      )
      .digest('hex');
  const off = '10077ac71bd5b500a6a90112124e0fe89428cdb46ea045a158498c0d57feaf02';
  assert.equal(hash({ content_type: 'auto', generate_learning: false }), off);
  assert.equal(hash({}), off);
  assert.equal(
    hash({ content_type: 'auto', generate_learning: true }),
    '886f357aa9d15d67491cf971f26ae6136accdd8811d0b3954cf720886a9971b5',
  );
});

// Before: a short answer was compared as text, so a right answer in other words was "Incorrect".
void test('a short answer is graded by the reader, since text comparison marks paraphrases wrong', () => {
  assert.equal(
    answersMatch('Because sleep consolidates memories', 'Sleep consolidates memories.'),
    false,
  );
  assert.equal(questionGrading({ choices: undefined }), 'self');
  assert.equal(questionGrading({ choices: [] }), 'self');
});

void test('a question with choices is still checked against its answer, as before', () => {
  assert.equal(questionGrading({ choices: ['A. sleep', 'B. coffee'] }), 'choice');
  assert.equal(answersMatch('A. sleep', 'sleep'), true);
  assert.equal(answersMatch(' Sleep ', 'sleep'), true);
  assert.equal(answersMatch('coffee', 'sleep'), false);
});

void test('grounded questions: unknown ids dropped, untimed lines dropped from a timed transcript', () => {
  const segments = [
    { id: 'vs-00000001', start: 5, end: null, text: 'a' },
    { id: 'vs-00000002', start: null, end: null, text: 'b' },
  ];
  const kept = keepGroundedQuestions(
    {
      flashcards: [{ front: 'f', back: 'b' }],
      questions: [
        { prompt: 'p1', answer: 'a1', evidence_segment_ids: ['vs-00000002', 'vs-00000001'] },
        { prompt: 'p2', answer: 'a2', evidence_segment_ids: ['vs-00000002'] },
        { prompt: 'p3', answer: 'a3' },
        'not a question',
      ],
    },
    segments,
  ) as { flashcards: unknown[]; questions: Array<{ evidence_segment_ids: string[] }> };
  assert.equal(kept.flashcards.length, 1);
  assert.deepEqual(
    kept.questions.map((question) => question.evidence_segment_ids),
    [['vs-00000001']],
  );
  assert.equal(keepGroundedQuestions(undefined, segments), undefined);
  assert.deepEqual(keepGroundedQuestions({ flashcards: [] }, segments), { flashcards: [] });
});

// What first-hour 4196371 sent and wrote for a light-tier job with learning on, the same model
// reply each time (it returns questions even though the prompt asks for none). Self-test off must
// keep all of it byte for byte: prompt, learning payload, the note's Practice section, the count.
async function lightLearningRun(selfTestQuestions?: boolean) {
  let prompt = '';
  const chat = chatOf((messages) => {
    prompt = messages[1].content;
    const ids = idsIn(prompt);
    return JSON.stringify({
      ...NOTE,
      learning: {
        flashcards: [{ front: 'f', back: 'b', evidence_segment_ids: [ids[0]] }],
        questions: [
          { prompt: 'Why?', answer: 'Because.', evidence_segment_ids: [ids[1]] },
          { prompt: 'Untied?', answer: 'Yes.', evidence_segment_ids: [] },
          { prompt: 'Bogus?', answer: 'No.', evidence_segment_ids: ['vs-deadbeef'] },
        ],
        feynman_prompts: [],
      },
    });
  });
  const result = await runLiteJob(
    {
      chat,
      model: 'lab-local',
      ...(selfTestQuestions === undefined ? {} : { selfTestQuestions }),
    },
    {
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      transcript: TRANSCRIPT,
      generateLearning: true,
    },
    'summary',
    'en',
    () => undefined,
  );
  return { prompt, result };
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

void test('light tier, learning on, self-test off: prompt and note are what first-hour wrote', async () => {
  for (const flag of [undefined, false]) {
    const { prompt, result } = await lightLearningRun(flag);
    assert.equal(
      sha256(prompt),
      'd21b4437ef0c2de53c900f3ef85599bf9f1eb6fe07728f44e7ae04f251bbc061',
      'prompt',
    );
    assert.match(prompt, /"questions":\[\]/);
    assert.match(prompt, /^\/\/ VIDEO_NOTE_PROMPT_V6$/m);
    assert.equal(
      sha256(JSON.stringify(result.learning)),
      '244720bed08eb107dc2f6ccff4a01c977ddd5ba2f5557f0f637873bdb3393f0f',
      'learning payload',
    );
    assert.equal(
      sha256(renderLearningMarkdown(result)),
      '2a72d5fdddae47885df89769169d5d59d82b5286bce96dd5381a7f6d412a7640',
      'Practice section',
    );
    assert.equal(buildRichFrontmatterFields(result).video_learning_items, 4);
    assert.match(JSON.stringify(result), /"prompt_version":"video-note-prompt-v9"/);
  }
});

void test('self-test on carries its own prompt marker and prompt version', async () => {
  const { prompt, result } = await lightLearningRun(true);
  assert.match(prompt, /^\/\/ VIDEO_NOTE_PROMPT_V6\+quiz-1$/m);
  assert.match(JSON.stringify(result), /"prompt_version":"video-note-prompt-v9\+quiz-1"/);
  assert.doesNotMatch(JSON.stringify(result), /"prompt_version":"video-note-prompt-v9"/);
});

void test('self-test questions are off by default, also for someone who already has learning on', () => {
  assert.equal(DEFAULT_SETTINGS.learningSelfTestQuestions, false);
  assert.equal(
    withDefaultSettings({ generateLearningArtifacts: true }).learningSelfTestQuestions,
    false,
  );
});
