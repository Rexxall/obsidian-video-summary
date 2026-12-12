// The question reaches a note only when its job will answer it: drives the real
// JobService.submit (bundled with a stand-in 'obsidian' module) for each route.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import esbuild from 'esbuild';

const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(join(tmpdir(), 'vs-question-submit-'));
const outfile = join(dir, 'harness.mjs');
await esbuild.build({
  entryPoints: [join(root, 'tests/harness/question-submit.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile,
  alias: { obsidian: join(root, 'tests/harness/obsidian-stub.ts') },
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url); globalThis.window ??= globalThis;",
  },
  logLevel: 'silent',
});
const { runSubmit } = await import(outfile);
test.after(() => rm(dir, { recursive: true, force: true }));

const QUESTION = 'How often should I test myself?';
const transcript = (title) => ({
  source: 'transcript',
  title,
  input: { transcript: '[00:00] Test yourself once a week.', question: QUESTION },
});
const link = (title) => ({
  source: 'url',
  title,
  input: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', question: QUESTION },
});
const questionLines = (notes) =>
  Object.values(notes).filter((text) => /^video_question:/m.test(text)).length;

test('a pasted transcript in summary mode keeps the question in its job and placeholder', async () => {
  const out = await runSubmit({ drafts: [transcript('a')], mode: 'summary', backend: false });
  assert.equal(out.queued, 1);
  assert.equal(questionLines(out.notes), 1);
  assert.equal(out.enqueued[0].question, QUESTION);
  assert.equal(out.unasked, 0);
});

test('transcript-only mode never records a question it does not answer', async () => {
  const out = await runSubmit({
    drafts: [transcript('a')],
    mode: 'transcript-only',
    backend: false,
  });
  assert.equal(out.queued, 1);
  assert.equal(questionLines(out.notes), 0);
  assert.equal(out.enqueued[0].question, undefined);
  assert.equal(out.unasked, 1);
});

test('a link sent to the backend goes without the question', async () => {
  const out = await runSubmit({ drafts: [link('v')], mode: 'summary', backend: true });
  assert.equal(out.queued, 1);
  assert.equal(out.enqueued[0].lite, false);
  assert.equal(questionLines(out.notes), 0);
  assert.equal(out.enqueued[0].question, undefined);
  assert.equal(out.unasked, 1);
});

test('a mixed batch: only the light-tier item keeps the question', async () => {
  const out = await runSubmit({
    drafts: [transcript('a'), link('v')],
    mode: 'summary',
    backend: true,
  });
  assert.equal(out.queued, 2);
  assert.equal(questionLines(out.notes), 1);
  assert.deepEqual(
    out.enqueued.map((job) => job.question),
    [QUESTION, undefined],
  );
  assert.equal(out.unasked, 1);
});

test('links turned away without a backend make no note and are not counted', async () => {
  const out = await runSubmit({
    drafts: [transcript('a'), link('v')],
    mode: 'summary',
    backend: false,
  });
  assert.equal(out.queued, 1);
  assert.equal(questionLines(out.notes), 1);
  assert.equal(out.unasked, 0);
});
