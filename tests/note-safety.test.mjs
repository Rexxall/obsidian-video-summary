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
    saveSettings: async () => undefined,
    ensureBackendReady: async () => true,
    backend: { readyOrHold: async () => true, goneAfterFailure: async () => false },
    noteRecords: { recordIdFor: () => undefined },
    api: {
      processVideo: async (_name, input) => answer(input),
      pingService: async () => true,
      formatUserFacingError: (error) => error.message,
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

test('running again keeps the name the person gave the note', async () => {
  const memory = kit.memoryVault();
  const file = memory.add('n.md', `---\nlink: ${VIDEO_A}\n---\n`);
  let title = 'First title';
  const { service, store } = jobService(memory, {
    answer: async () => ({ ...SUMMARY, video_title: title }),
    settings: { autoRenameEnabled: true },
  });
  const run = async () => {
    const { id } = await service.submitFile(file, RUN);
    assert.equal((await store.waitFor(id)).state, 'success');
  };
  await run();
  assert.equal(file.path, 'First title.md');
  title = 'Second title';
  await run();
  assert.equal(file.path, 'Second title.md', 'a name the plugin made follows the title');
  await memory.vault.rename(file, 'Mine.md');
  await run();
  assert.equal(file.path, 'Mine.md');
  assert.match(memory.text['Mine.md'], /Summary of A/);
  const notes = new kit.NoteProcessor(memory.vault);
  await notes.updateNote(file, { video_title: title }, 'info-only', { autoRename: 'always' });
  assert.equal(file.path, 'Second title.md', 'the rename command still renames');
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
    /> \[!quote\]\+ Transcript\n> page captions\n/,
  );
});

test('a summary goes above captions that were in the note first', async () => {
  const memory = kit.memoryVault();
  const captions = '[00:05] first line\n[1:02:03] last line';
  const file = memory.add(
    'n.md',
    `---\nlink: ${VIDEO_A}\nprovided_transcript: |\n  ${captions.replace('\n', '\n  ')}\n---\nMINE\n`,
  );
  let given;
  const { service, store } = jobService(memory, {
    answer: async (input) => {
      given = input.transcript;
      return { note: 'Summary of A', video_transcript: captions };
    },
  });
  await new kit.NoteProcessor(memory.vault).showTranscript(file);
  store.setHeld(true);
  const { id } = await service.submitFile(file, RUN);
  const waiting = memory.text['n.md'];
  assert.doesNotMatch(waiting, /provided_transcript/);
  assert.match(
    waiting,
    /MINE[\s\S]*> \[!quote\]\+ Transcript\n> \[00:05\]\(https:[^)]*t=5s?\) first line\n/,
  );
  assert.equal(new kit.NoteProcessor(memory.vault).extractProvidedTranscript(waiting), captions);
  memory.text['n.md'] = waiting.replace('MINE', 'MINE, and more');
  store.setHeld(false);
  assert.equal((await store.waitFor(id)).state, 'success');
  assert.equal(given, captions);
  assert.match(
    memory.text['n.md'],
    /MINE, and more[\s\S]*Summary of A[\s\S]*> \[!quote\]- Transcript\n/,
  );
  assert.equal(memory.text['n.md'].match(/first line/g).length, 1);
});

test('a run that writes a summary goes straight to it; if it fails the captions are there', async () => {
  for (const fails of [false, true]) {
    const run = await runWhile(waitingNote('the words'), (text) => {
      assert.match(text, /provided_transcript/);
      assert.doesNotMatch(text, /> the words/);
      if (fails) throw new Error('model down');
      return text;
    });
    assert.equal(run.job.state, fails ? 'error' : 'success');
    if (fails) assert.match(run.note(), /> \[!quote\]\+ Transcript\n> the words\n/);
    else assert.match(run.note(), /Summary of A[\s\S]*> \[!quote\]- Transcript\n/);
  }
});

test('without a model the captions are in the note and stay there after cancelling', async () => {
  const memory = kit.memoryVault();
  const file = memory.add('n.md', `---\nlink: ${VIDEO_A}\nprovided_transcript: the words\n---\n`);
  const { plugin, service, store } = jobService(memory);
  plugin.hasBackend = () => false;
  plugin.noteLiteReady = () => undefined;
  plugin.api.cancelByNoteName = async () => undefined;
  assert.equal(await service.needsModel(file, 'summary'), true);
  const job = await service.submitFile(file, RUN);
  assert.equal(job.waitsForModel, true);
  assert.match(memory.text['n.md'], /> the words/);
  await service.cancel(job);
  assert.match(memory.text['n.md'], /> the words/);
  assert.equal(store.waitingForModel().length, 0);
});

const waitingNote = (transcript, extra = '') =>
  `---\nlink: ${VIDEO_A}\n${extra}provided_transcript: |\n  ${transcript.replace(/\n/g, '\n  ')}\n---\n`;

test('an earlier job does not follow a transcript or link it was not started from', async () => {
  for (const url of [VIDEO_A, VIDEO_B]) {
    const memory = kit.memoryVault();
    const file = memory.add('n.md', `---\nlink: ${VIDEO_A}\n---\n`);
    const { service, store } = jobService(memory, {
      answer: async (input) => ({
        note: `Summary of ${input.url}`,
        video_transcript: input.transcript || 'Transcript of A',
      }),
    });
    store.setHeld(true);
    const first = await service.submitFile(file, RUN);
    memory.text['n.md'] = waitingNote('MY CORRECTION').replace(VIDEO_A, url);
    const second = await service.submitFile(file, RUN);
    store.setHeld(false);
    assert.equal((await store.waitFor(first.id)).state, 'error');
    assert.equal((await store.waitFor(second.id)).state, 'success');
    assert.match(memory.text['n.md'], /MY CORRECTION/);
    assert.ok(memory.text['n.md'].includes(`Summary of ${url}`));
  }
});

test('lines without a time are not lost from the transcript', async () => {
  const memory = kit.memoryVault();
  const words = 'Intro\n[00:05] Hello\n> correction\ncontinued\n[00:15] bye';
  const file = memory.add('n.md', waitingNote(words));
  const notes = new kit.NoteProcessor(memory.vault);
  await notes.showTranscript(file);
  assert.equal(notes.extractProvidedTranscript(memory.text['n.md']), words);
});

test('a transcript corrected while its note is being renamed is kept', async () => {
  const memory = kit.memoryVault();
  const file = memory.add('S - abcdefghijk.md', waitingNote('OLD', 'video_title: Sleep\n'));
  const { plugin, service } = jobService(memory, { settings: { autoRenameEnabled: true } });
  plugin.hasBackend = () => false;
  plugin.noteLiteReady = () => undefined;
  plugin.api.cancelByNoteName = async () => undefined;
  const rename = memory.vault.rename;
  memory.vault.rename = async (target, path) => {
    memory.text[target.path] = memory.text[target.path].replace('> OLD', '> MY CORRECTION');
    await rename(target, path);
  };
  file.basename = 'Sleep - abcdefghijk';
  const job = await service.submitFile(file, RUN);
  assert.match(memory.text['Sleep.md'], /MY CORRECTION/);
  assert.equal(job.origin.written, 'OLD', 'the correction shows as a change');
  await service.cancel(job);
});

test('time links in the transcript neither stand in for the link nor hide an edited one', async () => {
  for (const edit of [
    (text) => text.replace(`link: ${VIDEO_A}\n`, ''),
    (text) => text.replace(`${VIDEO_A}&t=5`, 'https://example.org/faq'),
  ]) {
    const memory = kit.memoryVault();
    const file = memory.add('n.md', waitingNote('[00:05] first'));
    await new kit.NoteProcessor(memory.vault).showTranscript(file);
    const run = await runWhile(memory.text['n.md'], edit);
    assert.equal(run.job.state, 'review');
    assert.doesNotMatch(run.note(), /Summary of A/);
  }
});

/** The plugin's real capture entry and queue; `answer` is asked with the language of the run. */
function capturing(memory, answer) {
  const settings = {
    outputFolder: 'Videos',
    defaultMode: 'summary',
    defaultNoteProperties: 'title: {{title}}\ntldr: {{tldr}}\nlearning_status: raw',
  };
  const jobs = jobService(memory, { settings });
  const { service, store, plugin } = jobs;
  plugin.createNoteProcessor = () => undefined;
  const notes = new kit.NoteProcessor(memory.vault, undefined, () => ({
    defaultProperties: settings.defaultNoteProperties,
  }));
  service.noteProcessor = notes;
  plugin.api.processVideo = async (_name, _input, _mode, language) => answer(language);
  const links = new kit.NoteArtifactLinks();
  links.settle();
  const main = instance(kit.VideoSummaryPlugin, {
    app: memory.app,
    settings: plugin.settings,
    jobs: store,
    jobService: service,
    captureLocks: new Map(),
    captureProcessing: new Set(),
    captureCopies: new Map(),
    noteLinks: links,
    noteRecords: { noteFor: () => undefined, followsFile: () => false },
    artifactStore: { list: async () => [] },
    courseStore: { list: async () => [] },
    noteProcessor: notes,
    capturedNotes: new kit.CapturedNotes(memory.adapter, 'plugin/data/captured-notes.json'),
  });
  main.captureInbox = new kit.CaptureInbox({
    putIfAbsent: (hash, draft) => main.putCaptureIfAbsent(hash, draft),
  });
  return (language, mode = 'summary') => {
    plugin.settings.defaultLanguage = language;
    const params = { url: VIDEO_A, title: 'Talk', action: 'process', mode };
    return main.handleProtocolRequest(params, { background: true });
  };
}
const inLanguage = (language) => ({
  note: `Body in ${language}`,
  note_title: `Title in ${language}`,
  tldr: `Takeaway in ${language}`,
  summary: `Summary in ${language}`,
  video_transcript: 'the words',
});

test('sending a video again in another language keeps the first note and writes a second', async () => {
  const memory = kit.memoryVault();
  const send = capturing(memory, async (language) => inLanguage(language));
  await send('zh');
  const [first] = Object.keys(memory.text);
  const before = memory.text[first];
  assert.match(before, /Body in zh/);
  await send('en');
  const second = Object.keys(memory.text).find((path) => path !== first);
  assert.equal(memory.text[first], before);
  for (const what of ['Body', 'Title', 'Takeaway', 'Summary'])
    assert.match(memory.text[second], new RegExp(`${what} in en`));
  assert.doesNotMatch(memory.text[second], /in zh/);
  // Details of the video are added in place: nothing written is replaced.
  await send('en', 'info-only');
  assert.equal(Object.keys(memory.text).length, 2);
  assert.match(memory.text[first], /Body in zh/);
});

test('the history names the language a note was asked in, not the one chosen since', async () => {
  const memory = kit.memoryVault();
  const file = memory.add('n.md', waitingNote('the words'));
  const { plugin, service, store } = jobService(memory, {
    answer: async () => {
      plugin.settings.defaultLanguage = 'zh';
      return SUMMARY;
    },
  });
  let kept;
  plugin.addToHistory = (_file, _result, _mode, meta) => (kept = meta);
  const { id } = await service.submitFile(file, RUN);
  await store.waitFor(id);
  assert.equal(kept.language, 'en');
});

test('sending it again after the second summary failed goes on with the same copy', async () => {
  const memory = kit.memoryVault();
  let down = false;
  const send = capturing(memory, async (language) => {
    if (down) throw new Error('model is away');
    return inLanguage(language);
  });
  await send('zh');
  down = true;
  await send('en');
  await send('en');
  assert.equal(Object.keys(memory.text).length, 2);
  down = false;
  await send('en');
  const texts = Object.values(memory.text);
  assert.equal(texts.length, 2);
  assert.match(texts[0], /Body in zh/);
  assert.match(texts[1], /Body in en/);
});

test('a note that only shows its transcript is not finished: its first summary goes into it', async () => {
  const memory = kit.memoryVault();
  const file = memory.add('n.md', waitingNote('the words', 'video_summary_status: inbox\n'));
  await new kit.NoteProcessor(memory.vault).showTranscript(file);
  const { service, store } = jobService(memory, { answer: async () => SUMMARY });
  const { id } = await service.submitRerun(file, RUN);
  await store.waitFor(id);
  assert.deepEqual(Object.keys(memory.text), ['n.md']);
  assert.match(memory.text['n.md'], /Summary of A/);
});

test('a transcript-only run names the note after its video, never after a marker', async () => {
  for (const [extra, name] of [
    ['video_title: Sleep\n', 'Sleep.md'],
    ['', 'YouTube_abcdefghijk.md'],
  ]) {
    const memory = kit.memoryVault();
    const file = memory.add('YouTube_abcdefghijk.md', waitingNote('the words', extra));
    const { service, store } = jobService(memory, {
      settings: { autoRenameEnabled: true },
      answer: async () => ({ video_transcript: 'the words' }),
    });
    const { id } = await service.submitFile(file, { ...RUN, mode: 'transcript-only' });
    assert.equal((await store.waitFor(id)).state, 'success');
    assert.equal(file.path, name);
  }
});

test('a transcript-only run leaves its transcript open', async () => {
  const run = await runWhile(
    waitingNote('the words'),
    (text) => text,
    { mode: 'transcript-only' },
    {
      video_transcript: 'the words',
    },
  );
  assert.equal(run.job.state, 'success');
  assert.match(run.note(), /> \[!quote\]\+ Transcript\n> the words\n/);
});

test('a failure points at the backend log only when the backend ran it', async () => {
  const memory = kit.memoryVault();
  const notes = new kit.NoteProcessor(memory.vault);
  const file = memory.add('n.md', `---\nlink: ${VIDEO_A}\n---\n`);
  await notes.setProcessingError(file, new Error('first'));
  assert.match(memory.text['n.md'], /n8n/);
  await notes.setProcessingError(file, new Error('second'), false);
  assert.match(memory.text['n.md'], /second/);
  assert.doesNotMatch(memory.text['n.md'], /n8n/);
});

test('a note showing its transcript takes the video title, never over a name of the person', async () => {
  const note = `---\nlink: ${VIDEO_A}\nvideo_title: Sleep\nprovided_transcript: the words\n---\n`;
  for (const [name, after] of [
    ['Sleep - abcdefghijk.md', 'Sleep.md'],
    ['Mine.md', 'Mine.md'],
  ]) {
    const memory = kit.memoryVault();
    const file = memory.add(name, note);
    await new kit.NoteProcessor(memory.vault).showTranscript(file, { autoRename: true });
    assert.equal(file.path, after);
    assert.match(memory.text[after], /> the words/);
  }
});

test('a transcript is not put in the note early when results are previewed first', async () => {
  const memory = kit.memoryVault();
  const before = `---\nlink: ${VIDEO_A}\nprovided_transcript: the words\n---\nMINE\n`;
  const file = memory.add('n.md', before);
  const { service, store } = jobService(memory);
  store.setHeld(true);
  await service.submitFile(file, { ...RUN, previewBeforeWrite: true });
  assert.equal(memory.text['n.md'], before);
});

test('a transcript already in the note is not doubled by one in the properties', async () => {
  const memory = kit.memoryVault();
  const before = `---\nlink: ${VIDEO_A}\nprovided_transcript: new words\n---\n<!-- video-summary-transcript:start -->\n> [!quote]- Transcript\n> old words\n<!-- video-summary-transcript:end -->\n`;
  const file = memory.add('n.md', before);
  assert.equal(await new kit.NoteProcessor(memory.vault).showTranscript(file), null);
  assert.equal(memory.text['n.md'], before);
});

const INFO = {
  video_title: 'New title',
  video_author: 'New author',
  video_duration: '10:00',
  summary: 'SURPRISE SUMMARY',
  note: 'SURPRISE NOTE',
  tldr: 'SURPRISE TLDR',
  video_transcript: 'SURPRISE TRANSCRIPT',
  learning: { flashcards: [{ front: 'f', back: 'b' }], questions: [], feynman_prompts: [] },
};

test('an info update asks only for the link, never sending the transcript along', async () => {
  kit.useFetchTransport();
  const fetchBefore = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (_url, options) => {
    sent.push(JSON.parse(options.body).metadata);
    return new Response(JSON.stringify({ video_title: 'T' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const { vault } = kit.memoryVault();
    const api = new kit.VideoSummaryAPI('https://example.invalid/webhook', vault, 'data');
    const input = { url: VIDEO_A, transcript: 'OLD TRANSCRIPT' };
    await api.processVideo('n', input, 'info-only', 'en', false);
    await api.processVideoSimple(input, 'info-only', 'en', false);
    await api.processVideo('n', input, 'summary', 'en', false).catch(() => undefined);
  } finally {
    globalThis.fetch = fetchBefore;
  }
  assert.deepEqual(
    sent.map((metadata) => [metadata.link, metadata.provided_transcript]),
    [
      [VIDEO_A, undefined],
      [VIDEO_A, undefined],
      [VIDEO_A, 'OLD TRANSCRIPT'],
    ],
  );
});

test('an info update writes the title, author, length and cover, and nothing else', async () => {
  const { vault, text, add } = kit.memoryVault();
  const file = add(
    'o.md',
    `---\nlink: ${VIDEO_A}\nvideo_title: Old title\nsummary: OLD SUMMARY\nvideo_transcript: OLD TRANSCRIPT\nprovided_transcript: OLD PROVIDED\nvideo_question: MY QUESTION\n---\nMINE\n`,
  );
  await new kit.NoteProcessor(vault).updateNote(file, INFO, 'info-only');
  for (const kept of [
    'summary: OLD SUMMARY',
    'video_transcript: OLD TRANSCRIPT',
    'provided_transcript: OLD PROVIDED',
    'video_question: MY QUESTION',
    'MINE',
  ]) {
    assert.ok(text['o.md'].includes(kept), kept);
  }
  assert.match(text['o.md'], /video_title: New title/);
  assert.match(text['o.md'], /video_author: New author/);
  assert.doesNotMatch(text['o.md'], /SURPRISE|video_learning_items|video_review_due/);
});

test("an info update keeps the record's transcript, evidence, cards and highlights", async () => {
  const memory = kit.memoryVault();
  const file = memory.add('o.md', `---\nlink: ${VIDEO_A}\n---\n`);
  const { service, plugin } = jobService(memory);
  delete service.persistArtifact;
  const id = `video-${'a'.repeat(64)}`;
  const old = {
    artifact_id: id,
    title: 'Old title',
    source: { url: VIDEO_A, source_hash: 'h', note_path: 'o.md' },
    transcript: 'OLD TRANSCRIPT',
    segments: [{ id: 's1', start: 0, text: 'OLD SEGMENT' }],
    claims: [{ id: 'c1', claim: 'OLD CLAIM', evidence: [] }],
    visual_evidence: [],
    learning: { flashcards: [{ front: 'OLD CARD', back: 'b' }], questions: [] },
    highlights: [{ segment_id: 's1' }],
    provenance: { model: 'old-model', prompt_profile: 'old' },
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const saved = [];
  Object.assign(plugin, {
    artifactStore: {
      load: async () => old,
      save: async (artifact) => {
        saved.push(artifact);
        return artifact;
      },
    },
    memoryIndex: { upsert: () => undefined },
    noteLinks: { ready: Promise.resolve() },
    recoverUnreadRecords: async () => undefined,
    reproducibilityStore: { save: async () => undefined },
    noteRecords: {
      recordIdFor: () => id,
      propertyIdOf: () => undefined,
      world: {
        noteCreated: () => file.stat.ctime,
        exists: () => true,
        record: () => ({ source: old.source }),
      },
      claim: () => ({ kind: 'own', artifactId: id }),
    },
  });
  await service.persistExternalResult(
    { title: 'o', notePath: 'o.md', input: { url: VIDEO_A }, mode: 'info-only' },
    { ...INFO },
  );
  assert.equal(saved.length, 1);
  assert.equal(saved[0].title, 'New title');
  assert.equal(saved[0].author, 'New author');
  for (const key of ['transcript', 'segments', 'claims', 'learning', 'highlights', 'provenance']) {
    assert.deepEqual(saved[0][key], old[key], key);
  }
});

test('a review writes its due date only into the note that owns the video record', async () => {
  const memory = kit.memoryVault();
  memory.add('A.md', '---\ntags: [x]\n---\nAnother note now at this path\n');
  memory.add('Moved.md', `---\nlink: ${VIDEO_A}\n---\n`);
  const before = memory.text['A.md'];
  const review = (owner) =>
    instance(kit.LearningReviewModal, {
      app: memory.app,
      now: () => new Date('2026-01-01'),
      options: {
        artifact: {
          artifact_id: `video-${'a'.repeat(64)}`,
          title: 'v',
          source: { note_path: 'A.md', url: VIDEO_A },
          learning: {
            flashcards: [{ id: 'c1', front: 'q', back: 'a', evidence_segment_ids: [] }],
            questions: [],
            feynman_prompts: [],
          },
          segments: [],
        },
        noteFor: () => owner,
        store: { getArtifactProgress: async () => null },
      },
    });
  await review(undefined).syncNoteReviewDue();
  assert.equal(memory.text['A.md'], before);
  await review('Moved.md').syncNoteReviewDue();
  assert.equal(memory.text['A.md'], before);
  assert.match(memory.text['Moved.md'], /video_review_due/);
});

/** Each way of processing a note that calls the API itself instead of queueing a job. */
const DIRECT = {
  'the batch dialog': ({ app, vault }, { plugin }, file) => {
    plugin.api.batchProcess = async (requests, _concurrency, onProgress) => {
      for (const [index, request] of requests.entries()) {
        const result = await plugin.api.processVideo(request.noteName, request.input);
        await onProgress({ success: true, index, noteName: request.noteName, result });
      }
    };
    return instance(kit.BatchProcessingModal, {
      app,
      plugin,
      selectedFiles: [file],
      mode: 'summary',
      language: 'en',
      noteProcessor: new kit.NoteProcessor(vault),
      updateProgressDisplay: () => undefined,
      renderFileList: async () => undefined,
    }).processFiles();
  },
  'the quick summary command': ({ app, vault }, { plugin }, file) =>
    instance(kit.VideoSummaryPlugin, {
      ...plugin,
      app,
      noteProcessor: new kit.NoteProcessor(vault),
    }).quickProcess(file, 'summary'),
  'the whole note as a transcript': ({ app, vault, text }, { plugin }, file) =>
    instance(kit.VideoSummaryPlugin, {
      ...plugin,
      app,
      noteProcessor: new kit.NoteProcessor(vault),
    }).processFullText(file, text['n.md']),
  'the video dialog': ({ app, vault }, { plugin }, file) =>
    instance(kit.VideoSummaryModal, {
      app,
      plugin,
      view: { file },
      mode: 'summary',
      language: 'en',
      noteProcessor: new kit.NoteProcessor(vault),
      close: () => undefined,
    }).processVideo(),
};
const QUICK = { quickSummaryOptions: { language: 'en' }, quickTranscriptOptions: {} };

for (const [name, run] of Object.entries(DIRECT)) {
  test(`${name} waits for a yes when results are previewed first`, async () => {
    const memory = kit.memoryVault();
    const file = memory.add('n.md', `---\nlink: ${VIDEO_A}\n---\nMINE\n`);
    const jobs = jobService(memory, {
      settings: { ...QUICK, previewBeforeWrite: true },
      answer: async () => ({ ...SUMMARY }),
    });
    await run(memory, jobs, file);
    assert.doesNotMatch(memory.text[file.path], /Summary of A/);
    assert.deepEqual(jobs.saved, []);
    const [job, ...others] = jobs.store.getAll();
    assert.equal(others.length, 0);
    assert.equal(job.state, 'review');
    assert.ok(!job.writeFailed);
    assert.equal(await jobs.service.writeResult(job), true);
    assert.match(memory.text[file.path], /Summary of A/);
    assert.match(memory.text[file.path], /MINE/);
    assert.equal(job.state, 'success');
  });

  test(`${name} writes at once without the preview`, async () => {
    const memory = kit.memoryVault();
    const file = memory.add('n.md', `---\nlink: ${VIDEO_A}\n---\nMINE\n`);
    const jobs = jobService(memory, { settings: QUICK, answer: async () => ({ ...SUMMARY }) });
    await run(memory, jobs, file);
    assert.match(memory.text[file.path], /Summary of A/);
    assert.equal(jobs.store.getAll().length, 0);
  });

  test(`${name} keeps the result when the note got another link meanwhile`, async () => {
    const memory = kit.memoryVault();
    const file = memory.add('n.md', `---\nlink: ${VIDEO_A}\n---\nMINE\n`);
    const jobs = jobService(memory, {
      settings: QUICK,
      answer: async () => {
        memory.text['n.md'] = memory.text['n.md'].replace(VIDEO_A, VIDEO_B);
        return { ...SUMMARY };
      },
    });
    await run(memory, jobs, file);
    assert.doesNotMatch(memory.text[file.path], /Summary of A/);
    assert.deepEqual(jobs.saved, []);
    assert.equal(jobs.store.getAll()[0].writeFailed, true);
  });
}

test('a result without a transcript does not take the one in the note away', async () => {
  const { vault, text, add } = kit.memoryVault();
  const file = add(
    'n.md',
    `---\nlink: ${VIDEO_A}\nprovided_transcript: MY LINE\nvideo_transcript: OLD LINE\n---\nMINE\n`,
  );
  await new kit.NoteProcessor(vault).updateNote(file, { note: 'Summary' }, 'summary', {
    usedTranscript: 'MY LINE',
  });
  assert.match(text['n.md'], /provided_transcript: MY LINE/);
  assert.match(text['n.md'], /video_transcript: OLD LINE/);
  assert.match(text['n.md'], /Summary/);
});

test('a note whose link was taken out waits for a yes', async () => {
  const run = await runWhile(
    `---\nlink: ${VIDEO_A}\n---\nMINE\n`,
    () => '---\ntags: [diary]\n---\nAnother text now\n',
  );
  assert.equal(run.job.state, 'review');
  assert.doesNotMatch(run.note(), /Summary of A/);
  assert.equal(await run.service.writeResult(run.job), true);
  assert.match(run.note(), /Summary of A/);
  assert.match(run.note(), /Another text now/);
});

test('an edited transcript section counts beside an older transcript property', async () => {
  const { vault, add } = kit.memoryVault();
  const file = add('n.md', `---\nlink: ${VIDEO_A}\n---\n`);
  const processor = new kit.NoteProcessor(vault);
  await processor.updateNote(file, { note: 'S', video_transcript: 'FOLDED LINE' }, 'summary');
  const written = (await vault.read(file)).replace('---\n', '---\nvideo_transcript: OLD LINE\n');
  const origin = processor.readOrigin(written);
  add('n.md', written.replace('FOLDED LINE', 'FOLDED LINE, CORRECTED'));
  await assert.rejects(processor.assertOrigin(file, 'summary', origin), /文稿|transcript/);
});

test("only the plugin's own transcript becomes the baseline of other jobs for the note", async () => {
  const memory = kit.memoryVault();
  const file = memory.add('n.md', `---\nlink: ${VIDEO_A}\n---\n`);
  const { service, store } = jobService(memory);
  const job = store.hold(
    {
      title: 'n',
      notePath: 'n.md',
      origin: { url: VIDEO_A, provided: '', written: '' },
      input: { url: VIDEO_A },
      mode: 'summary',
      language: 'en',
      useCache: false,
    },
    { ...SUMMARY },
  );
  // Edited between the plugin's write and this call.
  memory.text['n.md'] = `---\nlink: ${VIDEO_A}\nprovided_transcript: MY CORRECTION\n---\n`;
  await service.transcriptWritten(file, { provided: 'CAPTURED' });
  assert.deepEqual(job.origin, { url: VIDEO_A, provided: 'CAPTURED', written: '' });
});

test('a time in the note moves the open video in place instead of drawing the page again', () => {
  const calls = [];
  const artifact = (id, hash) => ({ artifact_id: id, provenance: { transcript_hash: hash } });
  const view = instance(kit.VideoSummaryView, {
    state: {
      detailTab: 'points',
      openVideo: { artifactId: 'a', transcriptHash: 'h', jump: (at) => calls.push(at) },
    },
    renderPanels: () => calls.push('drawn'),
  });
  view.openArtifact('n.md', artifact('a', 'h'), 12);
  assert.deepEqual([calls.splice(0), view.state.detailTab], [[12], 'points']);
  // Another video, a changed transcript or no time at all opens the page as before.
  view.openArtifact('n.md', artifact('b', 'h'), 12);
  view.openArtifact('n.md', artifact('a', 'new'), 12);
  view.openArtifact('n.md', artifact('a', 'h'));
  assert.deepEqual(calls, ['drawn', 'drawn', 'drawn']);
});
