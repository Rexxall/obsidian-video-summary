// What a person wrote in a note survives the plugin's own writes. Drives the plugin's real classes
// against an in-memory vault (tests/harness/note-safety.ts).
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import esbuild from 'esbuild';

const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(join(tmpdir(), 'vs-note-safety-'));
const outfile = join(dir, 'harness.mjs');
await esbuild.build({
  entryPoints: [join(root, 'tests/harness/note-safety.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile,
  external: ['electron'],
  alias: { obsidian: join(root, 'tests/harness/obsidian-vault-stub.ts') },
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url); globalThis.window ??= globalThis;",
  },
  logLevel: 'silent',
});
const kit = await import(outfile);
test.after(() => rm(dir, { recursive: true, force: true }));

/** The plugin's class without its constructor (which needs a running Obsidian), plus fakes. */
const instance = (Class, fields) => Object.assign(Object.create(Class.prototype), fields);

const VIDEO_A = 'https://www.youtube.com/watch?v=abcdefghijk';
const VIDEO_B = 'https://www.youtube.com/watch?v=98765432100';

test('a failure notice whose end marker is gone does not take the text under it along', async () => {
  const { vault, text, add } = kit.memoryVault();
  const file = add('a.md', `---\nlink: ${VIDEO_A}\n---\nBody\n`);
  const notes = new kit.NoteProcessor(vault);
  await notes.setProcessingError(file, new Error('first'));
  text['a.md'] = `${text['a.md'].replace('<!-- video-summary-error:end -->', '')}\nMINE\n`;
  await notes.setProcessingError(file, new Error('second'));
  await notes.setProcessingError(file, new Error('third'));
  assert.match(text['a.md'], /MINE/);
  assert.match(text['a.md'], /third/);
  assert.doesNotMatch(text['a.md'], /second/);
});

/** A JobService over the in-memory vault; `answer` plays the backend or the model. */
function jobService(kitVault, { settings = {}, answer } = {}) {
  const { app, vault } = kitVault;
  const store = new kit.JobStore();
  const saved = [];
  kitVault.onRename((from, file) => kit.relinkVideoJobs(store, from, file));
  const plugin = {
    app,
    manifest: { id: 'video-summary', dir: 'plugin' },
    settings: { batchConcurrency: 1, successStatusValue: 'success', history: [], ...settings },
    register: () => undefined,
    onLiteReadyChange: () => () => undefined,
    liteReady: () => false,
    hasBackend: () => true,
    createNoteProcessor: () => new kit.NoteProcessor(vault),
    addToHistory: () => undefined,
    ensureBackendReady: async () => true,
    backend: { readyOrHold: async () => true, goneAfterFailure: async () => false },
    noteRecords: { recordIdFor: () => undefined },
    api: {
      processVideo: async (_name, input) => answer(input),
      pingService: async () => true,
    },
    jobs: store,
  };
  const service = new kit.JobService(plugin, store);
  // The record beside the note is not what these tests are about.
  service.persistArtifact = async (context, result) => {
    saved.push(context.notePath);
    return { artifact_id: 'record', result };
  };
  plugin.jobService = service;
  return { plugin, service, store, saved };
}

const RUN = {
  mode: 'summary',
  language: 'en',
  useCache: false,
  previewBeforeWrite: false,
  processingDepth: 'quick',
  contentType: 'general',
  autoRoute: false,
  attentionAssessment: false,
  generateLearning: false,
};
const SUMMARY = { note: 'Summary of A', video_transcript: 'Transcript of A' };

/** Runs a note through the queue; `during` edits the note while the model is answering. */
async function runWhile(note, during, run = {}, answer = SUMMARY) {
  const memory = kit.memoryVault();
  const file = memory.add('n.md', note);
  const jobs = jobService(memory, {
    answer: async () => {
      memory.text['n.md'] = during(memory.text['n.md']);
      return { ...answer };
    },
  });
  const { id } = await jobs.service.submitFile(file, { ...RUN, ...run });
  const job = await jobs.store.waitFor(id);
  return { ...memory, ...jobs, file, job, note: () => memory.text['n.md'] };
}

test('a result is not written into a note that now links to another video', async () => {
  const run = await runWhile(`---\nlink: ${VIDEO_A}\n---\nMINE\n`, (text) =>
    text.replace(VIDEO_A, VIDEO_B),
  );
  assert.equal(run.job.state, 'review');
  assert.equal(run.job.writeFailed, true);
  assert.deepEqual(run.saved, [], 'no record of A for a note about B');
  assert.doesNotMatch(run.note(), /Summary of A/);
  assert.match(run.note(), /MINE/);
  // Writing it by hand is refused too, until the note is about A again.
  assert.equal(await run.service.writeResult(run.job), false);
  assert.doesNotMatch(run.note(), /Summary of A/);
  run.text['n.md'] = run.note().replace(VIDEO_B, VIDEO_A);
  assert.equal(await run.service.writeResult(run.job), true);
  assert.match(run.note(), /Summary of A/);
});

test('the same video under another form of its link is still the same video', async () => {
  const run = await runWhile(`---\nlink: ${VIDEO_A}\n---\n`, (text) =>
    text.replace(VIDEO_A, 'https://youtu.be/abcdefghijk'),
  );
  assert.equal(run.job.state, 'success');
  assert.match(run.note(), /Summary of A/);
});

test('a transcript corrected while the summary was written is kept', async () => {
  for (const before of ['provided_transcript: old line\n', '']) {
    const run = await runWhile(`---\nlink: ${VIDEO_A}\n${before}---\n`, (text) =>
      text
        .replace('provided_transcript: old line\n', '')
        .replace(`link: ${VIDEO_A}\n`, `link: ${VIDEO_A}\nprovided_transcript: MY CORRECTION\n`),
    );
    assert.equal(run.job.state, 'review');
    assert.match(run.note(), /MY CORRECTION/);
    // Written by hand, the summary goes in and the correction still stays.
    assert.equal(await run.service.writeResult(run.job), true);
    assert.match(run.note(), /Summary of A/);
    assert.match(run.note(), /provided_transcript: MY CORRECTION/);
  }
});

test('corrections in the folded transcript are kept', async () => {
  const fold = (line) =>
    `<!-- video-summary-transcript:start -->\n> [!quote]- Transcript\n> ${line}\n<!-- video-summary-transcript:end -->\n`;
  const run = await runWhile(`---\nlink: ${VIDEO_A}\n---\n${fold('old line')}`, (text) =>
    text.replace('old line', 'MY CORRECTION'),
  );
  assert.equal(run.job.state, 'review');
  assert.equal(await run.service.writeResult(run.job), true);
  assert.match(run.note(), /Summary of A/);
  assert.match(run.note(), /MY CORRECTION/);
  assert.doesNotMatch(run.note(), /Transcript of A/);
});

test('an unchanged note is written as before, and its used transcript property goes', async () => {
  const run = await runWhile(
    `---\nlink: ${VIDEO_A}\nprovided_transcript: old line\n---\nMINE\n`,
    (text) => `${text}\nAdded meanwhile\n`,
  );
  assert.equal(run.job.state, 'success');
  assert.match(run.note(), /Summary of A/);
  assert.match(run.note(), /Added meanwhile/);
  assert.doesNotMatch(run.note(), /provided_transcript/);
});

test('a note changed while its job waited in the queue is not run with the old input', async () => {
  const memory = kit.memoryVault();
  const file = memory.add('n.md', `---\nlink: ${VIDEO_A}\n---\n`);
  let asked = 0;
  const { service, store } = jobService(memory, {
    answer: async () => {
      asked += 1;
      return SUMMARY;
    },
  });
  store.setHeld(true);
  const { id } = await service.submitFile(file, RUN);
  memory.text['n.md'] = memory.text['n.md'].replace(VIDEO_A, VIDEO_B);
  store.setHeld(false);
  assert.equal((await store.waitFor(id)).state, 'error');
  assert.equal(asked, 0);
});

test('two jobs on one note do not take each other for edits', async () => {
  const memory = kit.memoryVault();
  const file = memory.add('n.md', `---\nlink: ${VIDEO_A}\n---\n`);
  const { service, store } = jobService(memory, {
    answer: async () => ({ ...SUMMARY, video_title: 'Renamed' }),
    settings: { autoRenameEnabled: true },
  });
  store.setHeld(true);
  const first = await service.submitFile(file, RUN);
  const second = await service.submitFile(file, { ...RUN, mode: 'transcript-only' });
  store.setHeld(false);
  assert.equal((await store.waitFor(first.id)).state, 'success');
  assert.equal(file.path, 'Renamed.md');
  assert.equal((await store.waitFor(second.id)).state, 'success');
  assert.equal(store.get(second.id).notePath, 'Renamed.md');
});

/** The plugin's capture entry (browser extension, obsidian:// link) over a note already there. */
async function captureAgain(content, transcript) {
  const memory = kit.memoryVault();
  memory.add('c.md', content);
  const { service } = jobService(memory);
  const plugin = instance(kit.VideoSummaryPlugin, {
    app: memory.app,
    settings: { outputFolder: '' },
    jobService: service,
    noteProcessor: new kit.NoteProcessor(memory.vault),
    captureInbox: {
      capture: async () => ({
        status: 'existing',
        should_process: false,
        entry: { path: 'c.md', source_hash: 'h' },
      }),
    },
  });
  await plugin.handleProtocolRequest(
    { url: VIDEO_A, transcript, action: 'capture-only' },
    { background: true },
  );
  return memory.text['c.md'];
}

test('capturing a video again keeps the transcript already in its note', async () => {
  const provided = await captureAgain(
    `---\nlink: ${VIDEO_A}\nprovided_transcript: MY CORRECTION\n---\n`,
    'page captions',
  );
  assert.match(provided, /MY CORRECTION/);
  assert.doesNotMatch(provided, /page captions/);
  const folded = await captureAgain(
    `---\nlink: ${VIDEO_A}\n---\n<!-- video-summary-transcript:start -->\n> [!quote]- Transcript\n> MY CORRECTION\n<!-- video-summary-transcript:end -->\n`,
    'page captions',
  );
  assert.doesNotMatch(folded, /page captions/, 'it would be used instead of the corrected one');
});

test('a note without a transcript still takes the captured one', async () => {
  assert.match(
    await captureAgain(`---\nlink: ${VIDEO_A}\n---\n`, 'page captions'),
    /provided_transcript: page captions/,
  );
});
