import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { rerunCopyFrontmatter } from '../src/core/RerunCopy';
import { resultProperties } from '../src/utils/noteProperties';

void test('a re-run copy preserves list-valued status', () => {
  for (const status of [['reading', 'review'], ['success'], []]) {
    const fm = { status: [...status], video_summary_status: 'success' };
    rerunCopyFrontmatter(fm);
    assert.deepEqual(fm.status, status);
    assert.equal(fm.video_summary_status, 'pending');
  }
});

void test('a re-run copy does not keep a question it will have no answer for', () => {
  // Review 2026-12-11 #8.
  const fm: Record<string, unknown> = {
    video_summary_status: 'success',
    status: 'success',
    video_question: 'Why compost?',
    question: 'mine',
    video_artifact_id: 'a1',
    // From a note an older version captured.
    video_source_identity: 'youtube:x',
    video_source_hash: 'h',
    video_expected_artifact_id: 'vka-h',
    video_capture_action: 'capture-only',
    video_captured_at: '2026-07-29T10:00:00.000Z',
    link: 'https://youtu.be/x',
  };
  rerunCopyFrontmatter(fm, '> [!question] My question: Why compost?\n> **Answer:** Clay.');
  assert.deepEqual(fm, {
    video_summary_status: 'pending',
    status: 'pending',
    question: 'mine',
    link: 'https://youtu.be/x',
  });
  // Re-review 2026-12-11: a question property of the person's own is not the plugin's to drop.
  const own: Record<string, unknown> = { video_summary_status: 'success', question: 'mine' };
  rerunCopyFrontmatter(own, 'Some note text.');
  assert.equal(own.question, 'mine');
  // Re-review 2 2026-12-11: a callout of the person's own that starts the same way is theirs.
  const callout: Record<string, unknown> = { question: 'mine' };
  rerunCopyFrontmatter(callout, '> [!question] My questions before class\n> - why?');
  assert.equal(callout.question, 'mine');
});

void test('what the last result filled in is left for the new one; the rest of the person stays', () => {
  const fm = { title: '旧标题', tldr: '旧', learning_status: 'done', rating: 5 };
  const perRun = resultProperties(
    'title: {{title}}\ntldr: {{tldr}}\nlearning_status: raw\ntags: a',
  );
  assert.deepEqual(perRun, ['title', 'tldr']);
  rerunCopyFrontmatter(fm, '', perRun);
  assert.deepEqual(fm, { learning_status: 'done', rating: 5, video_summary_status: 'pending' });
});
