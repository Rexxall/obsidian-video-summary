import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import type { Chat, ChatMessage, LiteSegment } from '../src/core/LiteTier';
import { runLiteJob } from '../src/core/LiteRunner';
import { buildRichFrontmatterFields } from '../src/core/KnowledgeMarkdown';
import {
  QUESTION_MAX,
  answerQuestion,
  cleanQuestion,
  findCue,
  passagesForQuestion,
  readQuestionReply,
  renderQuestionBlock,
  withQuestion,
} from '../src/core/LiteQuestion';
import type { JobDraft } from '../src/core/InputParser';

// The same job as tests/fixtures/question/off-golden.json, which was written by the code before
// the question existed (commit 4196371).
const URL_ = 'https://www.youtube.com/watch?v=-VqmFI9vY7w';
const TRANSCRIPT = [
  '[00:00] We start with the question of pricing.',
  '[00:12] Most buyers compare you with a spreadsheet, not a rival.',
  '[00:30] The exception is enterprise teams, who ask for a pilot.',
  '[00:48] Check the churn numbers again next quarter.',
].join('\n');
const NOTE = {
  video_title: 'Pricing',
  note_title: '定价',
  tldr: '买家拿表格比。',
  summary: 'S',
  note: '> [!summary] 摘要\n> [00:12] 买家拿表格比较。',
  content_type: 'general',
  evidence_claims: [],
};
const META = { title: 'Pricing talk', author: 'A', duration: '1:00' };

interface Call {
  messages: ChatMessage[];
  jsonMode: boolean;
}

function recordingChat(questionReply?: (messages: ChatMessage[]) => string) {
  const calls: Call[] = [];
  const chat: Chat = async (messages, jsonMode) => {
    calls.push({ messages, jsonMode });
    if (messages[1].content.startsWith('Question: ')) {
      if (!questionReply) throw new Error('no question call expected');
      return questionReply(messages);
    }
    return JSON.stringify(NOTE);
  };
  return { chat, calls };
}

function golden(): { calls: Call[]; result: unknown; frontmatter: unknown } {
  // Tests are bundled into a temporary folder and run from the project root.
  const path = join(process.cwd(), 'tests/fixtures/question/off-golden.json');
  return JSON.parse(readFileSync(path, 'utf8')) as {
    calls: Call[];
    result: unknown;
    frontmatter: unknown;
  };
}

/** The fixture as a string with the one moving part (the run's clock) blanked. */
function stable(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(
    /"generated_at": "[^"]+"/g,
    '"generated_at": "<time>"',
  );
}

async function run(question: string | undefined, reply?: (messages: ChatMessage[]) => string) {
  const { chat, calls } = recordingChat(reply);
  const input =
    question === undefined
      ? { url: URL_, transcript: TRANSCRIPT }
      : { url: URL_, transcript: TRANSCRIPT, question };
  const result = await runLiteJob(
    { chat, model: 'm' },
    input,
    'summary',
    'zh',
    () => undefined,
    undefined,
    META,
  );
  return { calls, result };
}

void test('no question, or a blank one: the same model calls and the same result as before, byte for byte', async () => {
  const before = golden();
  for (const question of [undefined, '', '   \n ']) {
    const { calls, result } = await run(question);
    assert.equal(stable(calls), stable(before.calls), `calls with ${JSON.stringify(question)}`);
    assert.equal(stable(result), stable(before.result), `result with ${JSON.stringify(question)}`);
    assert.equal(
      stable(buildRichFrontmatterFields(result)),
      stable(before.frontmatter),
      `properties with ${JSON.stringify(question)}`,
    );
  }
});

const GOOD_REPLY = JSON.stringify({
  answer: '多数买家拿表格而不是对手来比较。',
  moments: [
    { role: 'answer', id: 'vs-8fb7e7a0', quote: 'compare you with a spreadsheet' },
    { role: 'counterpoint', id: 'vs-732bef1a', quote: 'enterprise teams, who ask for a pilot' },
    { role: 'verify', id: 'vs-55b5fa93', quote: 'Check the churn numbers' },
  ],
  unanswered: '没说表格之外还拿什么比。',
});

void test('with a question the note prompt is unchanged and the note opens with the answer block', async () => {
  const before = golden();
  const { calls, result } = await run('  What do buyers compare us with?  ', () => GOOD_REPLY);
  assert.equal(calls.length, 2);
  // The note's own call is the very same as without a question.
  assert.equal(stable(calls[0]), stable(before.calls[0]));
  assert.match(calls[1].messages[1].content, /^Question: What do buyers compare us with\?\n/);
  assert.equal(result.question, 'What do buyers compare us with?');
  assert.equal(
    buildRichFrontmatterFields(result).video_question,
    'What do buyers compare us with?',
  );
  const note = result.note || '';
  assert.ok(note.endsWith(NOTE.note), 'the written note follows the block untouched');
  assert.equal(
    note.slice(0, note.length - NOTE.note.length),
    [
      '> [!question] 我的问题：What do buyers compare us with?',
      '> **答：** 多数买家拿表格而不是对手来比较。',
      '>',
      '> - [00:12] 答案 · “compare you with a spreadsheet”',
      '> - [00:30] 例外 · “enterprise teams, who ask for a pilot”',
      '> - [00:48] 待核 · “Check the churn numbers”',
      '>',
      '> **视频没回答：** 没说表格之外还拿什么比。',
      '',
      '',
    ].join('\n'),
  );
});

void test('a moment whose words are in no cue gets no time, whatever id the model gave', async () => {
  const reply = JSON.stringify({
    answer: 'x',
    moments: [
      { role: 'answer', id: 'vs-8fb7e7a0', quote: 'buyers love annual discounts' },
      { role: 'counterpoint', id: 'vs-made-up', quote: 'enterprise teams, who ask for a pilot' },
      { role: 'verify', id: 'vs-55b5fa93', quote: '' },
    ],
    unanswered: '',
  });
  const { result } = await run('Q', () => reply);
  const block = (result.note || '').split('\n\n')[0];
  assert.match(block, /> - 答案 · \*没找到依据\*/);
  // A wrong id is not trusted, but the words are really in the transcript: their own cue's time.
  assert.match(block, /> - \[00:30\] 例外 · “enterprise teams, who ask for a pilot”/);
  assert.match(block, /> - 待核 · \*没找到依据\*/);
  assert.doesNotMatch(block, /视频没回答/);
  // Every time in the block is the start of a real cue.
  const starts = new Set(['00:00', '00:12', '00:30', '00:48']);
  for (const time of block.match(/\[(\d\d:\d\d)\]/g) || [])
    assert.ok(starts.has(time.slice(1, -1)));
});

const SEGS: LiteSegment[] = [
  { id: 'a1', start: 0, end: 5, text: 'We start with the question of' },
  { id: 'b2', start: 5, end: 9, text: 'pricing for small teams.' },
  { id: 'c3', start: 9, end: 14, text: '値段は表と比べられる。' },
];

void test('a quote across two cues takes the time of the cue it starts in; width and punctuation do not count', () => {
  assert.equal(findCue('question of pricing', 'b2', SEGS)?.id, 'a1');
  assert.equal(findCue('question of pricing', 'a1', SEGS)?.id, 'a1');
  assert.equal(findCue('表と比べられる', 'zz', SEGS)?.id, 'c3');
  assert.equal(findCue('PRICING, for small', 'b2', SEGS)?.id, 'b2');
  // Too short to prove anything.
  assert.equal(findCue('of', 'a1', SEGS), undefined);
});

void test('the same cue twice counts once, and a reply without roles is read in the asked order', () => {
  const answer = readQuestionReply(
    'Q',
    {
      answer: '',
      moments: [
        { id: 'b2', quote: 'pricing for small teams' },
        { id: 'b2', quote: 'for small teams' },
        { id: 'c3', quote: '表と比べられる' },
      ],
    },
    SEGS,
  );
  assert.deepEqual(
    answer.moments.map((moment) => [moment.role, moment.segment?.id]),
    [
      ['answer', 'b2'],
      ['counterpoint', undefined],
      ['verify', 'c3'],
    ],
  );
  const block = renderQuestionBlock(answer, 'en');
  assert.match(block, /\*\*Answer:\*\* The video does not answer this\./);
  assert.match(block, /> - Exception · \*no supporting passage found\*/);
});

void test('a transcript without times gives quotes without times', () => {
  const untimed = SEGS.map((segment) => ({ ...segment, start: null, end: null }));
  const answer = readQuestionReply(
    'Q',
    { answer: 'a', moments: [{ role: 'answer', id: 'a1', quote: 'start with the question' }] },
    untimed,
  );
  assert.match(renderQuestionBlock(answer, 'ja'), /> - 答え · “start with the question”/);
});

void test('a reply that never parses still leaves the note and says the question was not met', async () => {
  const { calls, result } = await run('Q', () => 'sorry, no JSON');
  assert.equal(calls.length, 3, 'the note, then the question asked twice');
  assert.ok((result.note || '').startsWith('> [!question] 我的问题：Q\n> 这次没能回答这个问题'));
  assert.ok((result.note || '').endsWith(NOTE.note));
});

void test('transcript only: no question call even with a question', async () => {
  const chat: Chat = async () => {
    throw new Error('should not be called');
  };
  const result = await runLiteJob(
    { chat, model: '' },
    { transcript: TRANSCRIPT, question: 'Q' },
    'transcript-only',
    'en',
    () => undefined,
  );
  assert.equal(result.note, undefined);
  assert.equal(result.question, undefined);
});

void test('a long transcript sends the passages that share words with the question, in order', () => {
  const filler = Array.from({ length: 400 }, (_, i) => ({
    id: `f${i}`,
    start: i * 10,
    end: i * 10 + 10,
    text: `${'Talking about the weather and the commute again. '.repeat(5)}${i}`,
  }));
  filler[200] = { ...filler[200], text: 'Enterprise buyers ask for a pilot before they pay.' };
  filler[350] = { ...filler[350], text: '企业买家先要试点。' };
  const picked = passagesForQuestion(filler, 'Do enterprise buyers want a pilot? 企业买家', 3_000);
  const ids = picked.map((segment) => segment.id);
  assert.ok(ids.includes('f200') && ids.includes('f350'));
  assert.ok(ids.includes('f199') && ids.includes('f201'), 'neighbours come along');
  assert.deepEqual(
    ids,
    [...ids].sort((a, b) => +a.slice(1) - +b.slice(1)),
  );
  assert.ok(picked.reduce((sum, segment) => sum + segment.text.length + 20, 0) <= 3_000);
  // A short transcript goes whole.
  assert.equal(passagesForQuestion(SEGS, 'anything'), SEGS);
});

void test('the stored question is one line of at most 200 characters; blank leaves drafts as they were', () => {
  assert.equal(cleanQuestion(' a\n b\t c '), 'a b c');
  assert.equal(cleanQuestion('x'.repeat(500)).length, QUESTION_MAX);
  assert.equal(cleanQuestion(undefined), '');
  const drafts: JobDraft[] = [{ title: 't', source: 'url', input: { url: URL_ } }];
  assert.equal(withQuestion(drafts, '  '), drafts);
  assert.equal(withQuestion(drafts, ' why? ')[0].input.question, 'why?');
  assert.equal(drafts[0].input.question, undefined);
});

void test('a question sharing no words with a long transcript still gets the whole video, spread out', () => {
  // Review 2026-12-11 #6: only the first of 1,000 captions reached the answering call.
  const segments: LiteSegment[] = Array.from({ length: 1000 }, (_, i) => ({
    id: `c${i}`,
    start: i * 6,
    end: i * 6 + 6,
    text: `${'这一段讲的是一些铺垫和例子，'.repeat(7)}${i}`,
  }));
  segments[999] = { ...segments[999], text: '最后的结论是：每天坚持比偶尔突击有效得多。' };
  const picked = passagesForQuestion(segments, 'What is the conclusion?', 12_000);
  const ids = picked.map((segment) => segment.id);
  assert.ok(picked.length > 50, `only ${picked.length} passage(s) went to the model`);
  assert.ok(ids.includes('c0') && ids.includes('c999'), 'the opening and the ending both go');
  assert.ok(picked.reduce((sum, segment) => sum + segment.text.length + 20, 0) <= 12_000);
});

void test('an empty reply is a failed answer, not “the video does not answer this”', async () => {
  const chat: Chat = async () => '{}';
  const result = await answerQuestion(chat, 'Why?', SEGS, 'en');
  assert.equal(result.failed, true);
  const honest: Chat = async () =>
    JSON.stringify({ answer: '', moments: [], unanswered: 'It never says.' });
  const none = await answerQuestion(honest, 'Why?', SEGS, 'en');
  assert.equal(none.failed, undefined);
  assert.equal(none.unanswered, 'It never says.');
});

void test('one long untimed transcript still reaches the question, cut to the budget', () => {
  // Re-review 2026-12-11: 84,005 characters with no spaces and no times sent no passage at all.
  const text = `${'这是一段很长的中文讲稿没有空格也没有时间'.repeat(4200)}结论是早睡。`;
  const segments: LiteSegment[] = [{ id: 's0', start: null, end: null, text }];
  const picked = passagesForQuestion(segments, 'What is the conclusion?', 12_000);
  assert.ok(picked.length > 0);
  const size = picked.reduce((sum, segment) => sum + segment.text.length + 20, 0);
  assert.ok(size <= 12_000 && size > 6_000, `size ${size}`);
  assert.ok(picked.at(-1)?.text.endsWith('结论是早睡。'), 'the ending is kept');
});
