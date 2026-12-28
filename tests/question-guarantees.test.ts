// What the review of the question prototype found, pinned: the field is offered only where the
// answer step runs, a question is never recorded for a job that will not answer it, and the failure
// line does not send people to reprocess (which never answers).
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import type { JobDraft } from '../src/core/InputParser';
import type { LiteDecision } from '../src/core/LiteRunner';
import {
  answersQuestion,
  dropUnansweredQuestions,
  keepsQuestionDraft,
  questionAskable,
  renderQuestionBlock,
  unaskedText,
} from '../src/core/LiteQuestion';
import type { ProcessingMode } from '../src/types';

const MODES: ProcessingMode[] = ['summary', 'transcript-only', 'info-only'];
const actionBar = readFileSync(join(process.cwd(), 'src/views/panels/ActionBar.ts'), 'utf8');

test('the question icon is absent while the light tier is not ready, in every mode', () => {
  for (const mode of MODES) assert.equal(questionAskable(false, mode), false, mode);
});

test('with the light tier ready, the icon shows only in summary mode', () => {
  assert.equal(questionAskable(true, 'summary'), true);
  assert.equal(questionAskable(true, 'transcript-only'), false);
  assert.equal(questionAskable(true, 'info-only'), false);
});

test('the side panel draws the icon only behind questionAskable(liteReady, mode)', () => {
  assert.match(
    actionBar,
    /const askable = questionAskable\(ctx\.plugin\.liteReady\(\), ctx\.plugin\.settings\.defaultMode\);/,
  );
  const gate = actionBar.indexOf('if (askable) {');
  const icon = actionBar.indexOf("'message-circle-question'");
  assert.ok(gate >= 0 && icon > gate, 'the icon is created inside if (askable)');
  // The field itself is drawn only when askable too.
  assert.match(actionBar, /const questionOut = askable && /);
});

test('only the light tier writing a summary answers', () => {
  const lite: LiteDecision = { lite: true };
  const backend: LiteDecision = { lite: false, why: 'no-transcript' };
  assert.equal(answersQuestion(lite, 'summary'), true);
  assert.equal(answersQuestion(lite, 'transcript-only'), false);
  assert.equal(answersQuestion(backend, 'summary'), false);
  assert.equal(answersQuestion({ lite: false, why: 'local' }, 'summary'), false);
  assert.equal(answersQuestion({ lite: false, why: 'no-key' }, 'summary', true), false);
});

test('drafts that will not answer lose the question; the count says how many', () => {
  const drafts: JobDraft[] = [
    { source: 'transcript', title: 'a', input: { transcript: 'x', question: 'Why?' } },
    { source: 'url', title: 'b', input: { url: 'https://example.com/v', question: 'Why?' } },
    { source: 'url', title: 'c', input: { url: 'https://example.com/w' } },
  ];
  assert.equal(dropUnansweredQuestions(drafts, [true, false, false]), 1);
  assert.equal(drafts[0].input.question, 'Why?');
  assert.equal('question' in drafts[1].input, false);
  assert.equal('question' in drafts[2].input, false);
});

test('links put back in the input keep the question; so does a batch where none took it', () => {
  assert.equal(keepsQuestionDraft(true, 0, 1), true);
  assert.equal(keepsQuestionDraft(false, 2, 2), true);
  assert.equal(keepsQuestionDraft(false, 1, 2), false);
  assert.equal(keepsQuestionDraft(false, 0, 1), false);
});

test('the side panel no longer empties the question when links come back to the input', () => {
  // fa40a78 cleared it unconditionally in the queued > 0 branch, so a second submit lost it.
  assert.match(actionBar, /if \(question && !keepsQuestionDraft\(!!away, unasked, queued\)\) \{/);
});

test('the failed block says plainly that it did not work and never points at reprocess', () => {
  for (const language of ['zh', 'en', 'ja']) {
    const block = renderQuestionBlock(
      { question: 'Why?', answer: '', moments: [], unanswered: '', failed: true },
      language,
    );
    assert.doesNotMatch(block, /reprocess|重新处理|再処理|try again|再试|もう一度/i, language);
    assert.match(block, /could not be answered|没能回答|答えられませんでした/, language);
  }
});

test('the note under the field counts the items that went without the question', () => {
  assert.match(unaskedText(1, 'en'), /^One item went without the question/);
  assert.match(unaskedText(3, 'en'), /^3 items went without the question/);
  assert.match(unaskedText(2, 'zh'), /有 2 条没带上问题/);
  assert.match(unaskedText(2, 'ja'), /2 件は問いを付けずに/);
});

test('opening the field focuses this view’s own field, not the first one in the window', () => {
  assert.doesNotMatch(
    actionBar,
    /activeDocument\s*\.querySelector<HTMLTextAreaElement>\('\.video-summary-view \.vs-question'\)/,
  );
  assert.match(actionBar, /state\.questionFocus = state\.questionOpen;/);
});
