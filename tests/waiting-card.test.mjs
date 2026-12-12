import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import esbuild from 'esbuild';

// Expose the two event handlers only in the bundled test, without loading an Obsidian window.
const root = new URL('../', import.meta.url).pathname;
const bundle = await esbuild.build({
  stdin: {
    contents: `
      export { Notice } from 'obsidian';
      export { setInterfaceLanguage } from './utils/i18n';
      export { JobService } from './core/JobService';
      export { JobStore } from './core/JobStore';
      export { ConfirmModal } from './modals/ConfirmModal';
      export { loadSubtitleFile } from './views/panels/ActionBar';
      export { pasteTranscript, renderModelWait } from './views/panels/NoBackendCard';
    `,
    resolveDir: root,
  },
  alias: { obsidian: root + 'tests/harness/obsidian-stub.ts' },
  plugins: [
    {
      name: 'panel-handlers',
      setup(build) {
        build.onLoad({ filter: /\/(ActionBar|NoBackendCard)\.ts$/ }, async ({ path }) => ({
          contents:
            (await readFile(path, 'utf8')) +
            (path.endsWith('ActionBar.ts')
              ? '\nexport { loadSubtitleFile };'
              : '\nexport { pasteTranscript };'),
          loader: 'ts',
        }));
      },
    },
  ],
  platform: 'node',
  bundle: true,
  write: false,
});
globalThis.window ??= globalThis;
const mod = {};
new Function('module', bundle.outputFiles[0].text)(mod);
const { JobService, JobStore, ConfirmModal, loadSubtitleFile, pasteTranscript, renderModelWait } =
  mod.exports;

const { Notice, setInterfaceLanguage } = mod.exports;

function modelQueue(t) {
  let ready = false;
  let changed;
  const jobs = new JobStore();
  const plugin = {
    jobs,
    manifest: { dir: 'plugin' },
    app: { vault: {} },
    settings: { liteTierEnabled: true },
    liteReady: () => ready,
    onLiteReadyChange(listener) {
      changed = listener;
      return () => {
        changed = undefined;
      };
    },
    noteLiteReady() {},
    createNoteProcessor() {},
    register: (off) => t.after(off),
  };
  const service = new JobService(plugin, jobs);
  plugin.jobService = service;
  const ran = [];
  jobs.setRunner(async (job) => {
    ran.push(job.id);
    return { summary: 'done' };
  });
  const enqueue = (title) =>
    jobs.enqueue({
      title,
      input: { transcript: title },
      mode: 'summary',
      language: 'en',
      waitsForModel: true,
    });
  return {
    jobs,
    plugin,
    service,
    ran,
    enqueue,
    setReady(value) {
      ready = value;
      changed?.();
    },
  };
}

test('model checks restart when a ready model becomes unavailable', (t) => {
  const { service, enqueue, setReady } = modelQueue(t);
  enqueue('waiting');
  assert.notEqual(service.modelTimer, null);
  setReady(true);
  service.modelMaybeReady();
  assert.equal(service.modelTimer, null);
  setReady(false);
  assert.notEqual(service.modelTimer, null);
});

test('Start reports a job that could not be released', (t) => {
  const { service, enqueue, jobs, ran } = modelQueue(t);
  const job = enqueue('waiting');
  t.after(() => setInterfaceLanguage('zh'));
  for (const [lang, message] of [
    ['zh', /未能开始/],
    ['en', /could not start/i],
    ['ja', /開始できません/],
  ]) {
    setInterfaceLanguage(lang);
    const before = Notice.messages.length;
    service.startModelJob(job.id);
    assert.equal(Notice.messages.length, before + 1);
    assert.match(Notice.messages.at(-1), message);
  }
  assert.equal(jobs.waitingForModel().length, 1);
  assert.deepEqual(ran, []);
});

test('model readiness waits for Start on each job card', async (t) => {
  const { plugin, jobs, ran, service, enqueue, setReady } = modelQueue(t);
  const first = enqueue('one');
  const second = enqueue('two');
  setReady(true);
  service.modelMaybeReady();
  assert.equal(jobs.waitingForModel().length, 2);
  assert.deepEqual(ran, []);
  let click;
  const card = {
    createDiv() {
      return this;
    },
    createEl(_, { text }) {
      assert.equal(text, '开始处理');
      return {
        addEventListener: (_, fn) => {
          click = fn;
        },
      };
    },
  };
  renderModelWait(card, { plugin }, second);
  const before = Notice.messages.length;
  click();
  await jobs.waitFor(second.id);
  assert.equal(Notice.messages.length, before);
  assert.deepEqual(ran, [second.id]);
  assert.equal(jobs.waitingForModel()[0].id, first.id);
});

test('subtitle confirmation names Replace and focuses a neutral Cancel', async (t) => {
  t.after(() => setInterfaceLanguage('zh'));
  const render = (modal) => {
    const buttons = [];
    let message = '';
    modal.modalEl = { addClass() {} };
    modal.contentEl = {
      empty() {},
      createDiv() {
        return this;
      },
      appendText(text) {
        message += text;
      },
      createEl(tag, options) {
        const el = {
          ...options,
          focus() {
            this.focused = true;
          },
        };
        if (tag === 'button') buttons.push(el);
        return el;
      },
    };
    modal.onOpen();
    return { buttons, message };
  };
  let rendered;
  t.mock.method(ConfirmModal.prototype, 'open', function () {
    rendered = render(this);
    this.resolve(false);
  });
  const source = { name: 'new.txt', size: 3, read: async () => new TextEncoder().encode('new') };
  for (const [lang, label, cancel, message] of [
    ['zh', '替换', '取消', '框里改过的内容会被替换。'],
    ['en', 'Replace', 'Cancel', 'Your edits in the box will be replaced.'],
    ['ja', '置き換える', 'キャンセル', '入力欄で編集した内容が置き換わります。'],
  ]) {
    setInterfaceLanguage(lang);
    const state = { transcriptDraft: 'edited' };
    await loadSubtitleFile({ state, plugin: {} }, [source], null);
    assert.equal(rendered.message, message);
    const [yes, no] = rendered.buttons;
    assert.equal(yes.text, label);
    assert.equal(no.text, cancel);
    assert.notEqual(no.cls, 'mod-warning');
    assert.ok(no.focused);
    const original = render(new ConfirmModal({}, 'Title', 'Body', () => {}));
    assert.equal(original.buttons[0].text, lang === 'zh' ? '确认' : 'Confirm');
  }
});

test('subtitle replacement asks only for edited drafts and respects cancellation', async (t) => {
  let accept = false;
  let prompts = 0;
  t.mock.method(ConfirmModal.prototype, 'open', function () {
    prompts++;
    this.resolve(accept);
  });
  const state = {
    transcriptDraft: 'edited',
    transcriptFileText: 'original',
    transcriptFile: 'old.txt',
  };
  const source = { name: 'new.txt', size: 3, read: async () => new TextEncoder().encode('new') };
  const load = () => loadSubtitleFile({ state, plugin: {}, renderAll() {} }, [source], null);
  await load();
  assert.deepEqual(state, {
    transcriptDraft: 'edited',
    transcriptFileText: 'original',
    transcriptFile: 'old.txt',
  });
  assert.equal(prompts, 1);
  accept = true;
  await load();
  assert.equal(state.transcriptDraft, 'new');
  await load();
  state.transcriptDraft = '';
  await load();
  assert.equal(prompts, 2);
});

test('Paste warns and focuses the manual transcript for new input or files', (t) => {
  t.after(() => setInterfaceLanguage('zh'));
  for (const [lang, message] of [
    ['zh', /输入框里有新内容，先提交或清空再贴文稿/],
    ['en', /submit or clear/i],
    ['ja', /送信または消去/],
  ]) {
    setInterfaceLanguage(lang);
    for (const local of [false, true]) {
      const state = { inputDraft: local ? '' : 'new link', localFileDraft: local ? 'new.mp4' : '' };
      const away = { local, urls: local ? [] : ['old link'], files: local ? ['old.mp4'] : [] };
      let focused = false;
      const manual = {
        focus() {
          focused = true;
        },
      };
      const view = { querySelector: (q) => (q === '.vs-transcript-input' ? manual : null) };
      const before = Notice.messages.length;
      pasteTranscript({ closest: () => view }, { state, renderAll() {} }, away);
      assert.equal(Notice.messages.length, before + 1);
      assert.match(Notice.messages.at(-1), message);
      assert.ok(state.advancedOpen && focused);
    }
  }
});

test('Paste trims both drafts and accepts blank input without a submission', () => {
  const link = 'https://youtu.be/abcdefghijk';
  for (const submitted of [undefined, { input: '  ' + link, files: ' old.mp4' }]) {
    const state = { inputDraft: submitted ? link + '  ' : ' \n ' };
    const ctx = { state, plugin: { jobs: { setTurnedAway() {} } }, renderAll() {} };
    pasteTranscript({ closest: () => null }, ctx, { urls: [link], files: [], submitted });
    assert.equal(state.inputDraft, link);
    assert.ok(state.pasteFromCard);
    state.inputDraft = ' ';
    state.localFileDraft = submitted ? 'old.mp4  ' : ' ';
    pasteTranscript({ closest: () => null }, ctx, {
      urls: [],
      files: ['old.mp4'],
      local: true,
      submitted,
    });
    assert.equal(state.localFileDraft, '');
  }
});

test('Paste a transcript leaves newer links and file drafts untouched', () => {
  const link = 'https://youtu.be/abcdefghijk';
  for (const local of [false, true]) {
    const submitted = local ? 'old.mp4' : link;
    const input = { value: submitted + '\nnew words' };
    const file = { value: local ? 'new.mp4' : '' };
    const state = { inputDraft: input.value, localFileDraft: file.value };
    const view = {
      querySelector: (q) =>
        q === 'textarea.vs-input' ? input : q === '.vs-local-file-input' ? file : null,
    };
    const ctx = { state, plugin: { jobs: { setTurnedAway() {} } }, renderAll() {} };
    const away = {
      local,
      urls: local ? [] : [link],
      files: local ? ['old.mp4'] : [],
      submitted: { input: submitted, files: '' },
    };
    const before = { ...state };
    pasteTranscript({ closest: () => view }, ctx, away);
    assert.equal(input.value, before.inputDraft);
    assert.equal(state.inputDraft, before.inputDraft);
    assert.equal(file.value, before.localFileDraft);
    assert.equal(state.localFileDraft, before.localFileDraft);
  }
});

test('Paste a transcript accepts empty or unchanged fields and protects a new local file', () => {
  const urls = ['https://youtu.be/abcdefghijk', 'https://youtu.be/00000000000'];
  const original = urls.join('\n');
  for (const inputDraft of ['', original]) {
    const state = { inputDraft };
    const ctx = { state, plugin: { jobs: { setTurnedAway() {} } }, renderAll() {} };
    const away = { urls, files: [], submitted: { input: original, files: '' } };
    pasteTranscript({ closest: () => null }, ctx, away);
    assert.equal(state.inputDraft, urls[0]);
    assert.equal(state.pasteFromCard, true);
  }
  const state = { inputDraft: '', localFileDraft: 'new.mp4' };
  const ctx = { state, plugin: { jobs: { setTurnedAway() {} } }, renderAll() {} };
  const away = {
    local: true,
    urls: [],
    files: ['old.mp4'],
    submitted: { input: '', files: 'old.mp4' },
  };
  pasteTranscript({ closest: () => null }, ctx, away);
  assert.equal(state.localFileDraft, 'new.mp4');
  state.localFileDraft = 'old.mp4';
  pasteTranscript({ closest: () => null }, ctx, away);
  assert.equal(state.localFileDraft, '');
});
