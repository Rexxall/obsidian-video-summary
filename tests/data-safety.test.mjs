// Settings, history, secrets and pictures survive the plugin's own writes. The plugin's real classes
// run against memory only: no vault, network, Docker, Keychain or other program is reachable.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import esbuild from 'esbuild';

const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(join(tmpdir(), 'vs-data-safety-'));
const outfile = join(dir, 'harness.mjs');
await esbuild.build({
  entryPoints: [join(root, 'tests/harness/data-safety.ts')],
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

const DATA = 'plugin/data.json';
const HISTORY = 'plugin/history.json';
const RECORD = { file: 'Talk', result: 'success', mode: 'summary', timestamp: 1 };
const LINK = 'https://www.youtube.com/watch?v=abcdefghijk';

/** The plugin without a running Obsidian; its data file is an entry of the in-memory adapter. */
function plugin(files, { failHistory = false } = {}) {
  const memory = kit.memoryVault();
  for (const [path, value] of Object.entries(files)) memory.data.set(path, JSON.stringify(value));
  const state = { failHistory, addresses: [] };
  const write = memory.adapter.write;
  memory.adapter.write = async (path, value) => {
    if (state.failHistory && path.startsWith(HISTORY)) throw new Error('disk full');
    return write(path, value);
  };
  memory.adapter.list = async () => ({ files: [], folders: [] });
  const made = Object.assign(Object.create(kit.VideoSummaryPlugin.prototype), {
    app: memory.app,
    manifest: { id: 'video-summary', dir: 'plugin', version: '0.0.0' },
    settingsWriteBlocked: false,
    historyWriteBlocked: false,
    historyOnlyInSettings: false,
    settingsCheckTimer: null,
    historySaveTimer: null,
    saveWarned: false,
    settingTab: null,
    queueHistorySave: () => undefined,
    checkSettingsSaved: () => undefined,
    // Stands in for the client that talks to the backend: records where the secret would go.
    initializeApiInstance() {
      const profile = this.getActiveWebhookProfile();
      state.addresses.push([profile.url, profile.secret]);
    },
    saveData: async (value) => void memory.data.set(DATA, JSON.stringify(value)),
  });
  const stored = (path) => JSON.parse(memory.data.get(path));
  return { made, memory, state, stored };
}
const AI = { provider: 'anthropic', model: 'm' };

test('job history moving out of data.json stays there until history.json holds it', async () => {
  const quiet = console.error;
  console.error = () => undefined;
  try {
    const first = plugin({ [DATA]: { ai: AI, history: [RECORD] } }, { failHistory: true });
    await first.made.loadSettings();
    assert.equal(first.stored(DATA).history.length, 1);

    first.state.failHistory = false;
    await first.made.writeHistoryFile();
    await first.made.saveSettings();
    assert.equal(first.stored(HISTORY).history.length, 1);
    assert.equal(first.stored(DATA).history.length, 0);
  } finally {
    console.error = quiet;
  }
});

test('settings another device saved are not overwritten by the next save here', async () => {
  const { made, memory, stored } = plugin({
    [DATA]: { ai: AI, outputFolder: 'Here' },
    [HISTORY]: { history: [RECORD], webhookHistory: [] },
  });
  await made.loadSettings();
  memory.data.set(DATA, JSON.stringify({ ...stored(DATA), outputFolder: 'There' }));
  await made.onExternalSettingsChange();
  made.settings.enableDebugMode = true;
  await made.saveSettings();
  assert.equal(stored(DATA).outputFolder, 'There');
  assert.equal(stored(DATA).enableDebugMode, true);
  assert.equal(made.settings.history.length, 1);

  memory.data.set(DATA, '{"outputFolder": "Th');
  await made.onExternalSettingsChange();
  assert.equal(made.settings.outputFolder, 'There');
  memory.data.set(DATA, '');
  await made.onExternalSettingsChange();
  memory.data.delete(DATA);
  await made.onExternalSettingsChange();
  assert.equal(made.settings.outputFolder, 'There');
});

test('a settings file that cannot be read at start is not replaced with defaults', async () => {
  const { made, memory } = plugin({ [DATA]: { ai: AI, outputFolder: 'Here' } });
  const before = memory.data.get(DATA);
  memory.adapter.read = async () => {
    throw new Error('EIO');
  };
  memory.adapter.copy = async () => {
    throw new Error('EIO');
  };
  await made.loadSettings();
  await made.saveSettings();
  assert.equal(memory.data.get(DATA), before);
});

test("a webhook secret does not follow the address to another person's server", async () => {
  const { made, state } = plugin({ [DATA]: { ai: AI } });
  await made.loadSettings();
  const [profile] = made.settings.webhookProfiles;
  Object.assign(profile, { url: 'http://127.0.0.1:5678/webhook/a', secret: 'S3CRET' });

  await made.changeWebhookAddress(profile, 'http://localhost:5679/webhook/a');
  assert.deepEqual(state.addresses.at(-1), ['http://localhost:5679/webhook/a', 'S3CRET']);

  await made.changeWebhookAddress(profile, 'https://n8n.example.com/webhook/a');
  assert.deepEqual(state.addresses.at(-1), ['https://n8n.example.com/webhook/a', '']);
});

test('an address that is not complete is not saved and leaves the secret alone', async () => {
  const { made, state, stored } = plugin({ [DATA]: { ai: AI } });
  await made.loadSettings();
  const [profile] = made.settings.webhookProfiles;
  Object.assign(profile, { url: 'https://n8n.example.com/webhook/a', secret: 'S3CRET' });
  await made.saveSettings();
  for (const typed of ['https:/', 'https://', 'n8n.example.com/webhook/a', 'localhost:5678/a']) {
    await made.changeWebhookAddress(profile, typed);
    assert.equal(profile.url, 'https://n8n.example.com/webhook/a', typed);
    assert.equal(profile.secret, 'S3CRET', typed);
  }
  assert.equal(stored(DATA).webhookProfiles[0].secret, 'S3CRET');
  assert.deepEqual(state.addresses, []);
});

test('an emptied address keeps its secret for the same server only', async () => {
  const { made, stored } = plugin({ [DATA]: { ai: AI } });
  await made.loadSettings();
  const [profile] = made.settings.webhookProfiles;
  const old = 'https://n8n.example.com/webhook/a';
  Object.assign(profile, { url: old, secret: 'S3CRET' });

  await made.changeWebhookAddress(profile, '');
  assert.equal(stored(DATA).webhookProfiles[0].url, '');
  assert.equal(profile.secret, 'S3CRET');
  await made.changeWebhookAddress(profile, old);
  assert.equal(profile.secret, 'S3CRET');

  await made.changeWebhookAddress(profile, '');
  await made.changeWebhookAddress(profile, 'https://other.example.org/webhook/a');
  assert.equal(profile.url, 'https://other.example.org/webhook/a');
  assert.equal(profile.secret, '');
});

test('the same server is told by its host, and never from https down to http', () => {
  const same = (from, to) => kit.sameServer(from, to);
  assert.equal(same('', 'https://a.example/x'), true);
  assert.equal(same('https://a.example/x', 'https://A.example:8443/y'), true);
  assert.equal(same('http://a.example/x', 'https://a.example/x'), true);
  assert.equal(same('https://a.example/x', 'http://a.example/x'), false);
  assert.equal(same('https://a.example/x', 'https://a.example.evil/x'), false);
  assert.equal(same('https://a.example/x', 'https:/'), false);
});

test('"New note" on an earlier result leaves the note this video already has alone', async () => {
  const memory = kit.memoryVault();
  const { app, vault, text, add } = memory;
  vault.create = async (path, content) => add(path, content);
  const old = `---\nlink: ${LINK}\n---\nMy finished note\n`;
  add('Old.md', old);
  const store = new kit.JobStore();
  const host = {
    app,
    manifest: { id: 'video-summary', dir: 'plugin' },
    settings: { batchConcurrency: 1, successStatusValue: 'success', outputFolder: '' },
    register: () => undefined,
    onLiteReadyChange: () => () => undefined,
    liteReady: () => false,
    createNoteProcessor: () => new kit.NoteProcessor(vault),
    noteLinks: { ready: Promise.resolve() },
    noteRecords: { recordIdFor: () => undefined, noteForVideo: () => 'Old.md' },
    api: { normalizeWebhookPayload: (value) => value },
    jobs: store,
  };
  const service = new kit.JobService(host, store);
  service.persistArtifact = async () => ({ artifact_id: 'record' });
  const json = JSON.stringify({ video_title: 'Talk', note: 'New text', input: { url: LINK } });

  const created = await service.createNoteFromJson(json, 'en', true);
  assert.notEqual(created.path, 'Old.md');
  assert.equal(text['Old.md'], old);
  assert.match(text[created.path], /New text/);

  // Pasting the JSON itself still updates the video's note.
  assert.equal((await service.createNoteFromJson(json, 'en')).path, 'Old.md');
});

test('a new note has readable properties whatever its title holds', async () => {
  for (const title of ['"Hello" he said', "'Tis", '- a list', 'C:\\new "x"', '%x', 'Plain title']) {
    const { app, vault, text, add } = kit.memoryVault();
    vault.create = async (path, content) => add(path, content);
    const file = await new kit.NoteFactory(app).createStubNote(
      { title, input: { transcript: 'words' }, source: 'transcript' },
      { outputFolder: '', successStatusValue: 'success' },
    );
    const { frontmatter } = kit.getFrontMatterInfo(text[file.path]);
    assert.equal(kit.parseYaml(frontmatter).video_title, title);
  }
});

/** Pictures in memory; a link resolves to the picture in the note's own folder first. */
function pictures(paths) {
  const files = paths.map((path) =>
    Object.assign(new kit.TFile(), { path, name: path.split('/').pop() }),
  );
  const writes = [];
  const folder = (path) => path.split('/').slice(0, -1).join('/');
  const app = {
    vault: {
      getFiles: () => files,
      createBinary: async (path) => void writes.push(['create', path]),
      modifyBinary: async (file) => void writes.push(['modify', file.path]),
    },
    fileManager: { getAvailablePathForAttachment: async (name) => `Attachments/new-${name}` },
    metadataCache: {
      getFirstLinkpathDest: (link, from) =>
        files.find((file) => file.path === link) ??
        files.find((file) => file.name === link && folder(file.path) === folder(from)) ??
        files.find((file) => file.name === link) ??
        null,
    },
  };
  return { app, writes };
}

test("a note's frame never takes the place of another note's frame of the same name", () => {
  const { app } = pictures(['A/Talk-画面-0012.jpg']);
  const embed = 'Slide · ![[Talk-画面-0012.jpg]]';
  // The same title in another folder, with nothing of its own yet.
  assert.deepEqual(kit.frameFile(app, 'Talk', '0012', 'B/Talk.md', ''), {
    name: 'Talk 2-画面-0012.jpg',
  });
  // Reading the first note again still replaces its own picture.
  const again = kit.frameFile(app, 'Talk', '0012', 'A/Talk.md', embed);
  assert.equal(again.existing.path, 'A/Talk-画面-0012.jpg');
  assert.deepEqual(kit.frameFile(app, 'Talk', '0013', 'A/Talk.md', embed), {
    name: 'Talk-画面-0013.jpg',
  });
});

test('full-size Bilibili frames do not replace pictures an earlier note shows', async () => {
  const { app, writes } = pictures(['Old/BV1Jgf6YvE8e-p1-1.jpg']);
  const url = 'https://www.bilibili.com/video/BV1Jgf6YvE8e';
  const saved = await kit.saveFrameImages(app, url, 'New.md', [{ t: 9, bytes: new Uint8Array(4) }]);
  assert.deepEqual(writes, [['create', 'Attachments/new-BV1Jgf6YvE8e-p1-1.jpg']]);
  assert.deepEqual(JSON.parse(saved), [{ p: 'Attachments/new-BV1Jgf6YvE8e-p1-1.jpg', t: 9 }]);
});

test('capturing a video again saves no second set of frames', async () => {
  const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3));
  const url = 'https://www.bilibili.com/video/BV1Jgf6YvE8e';
  const captured = async (properties) => {
    const memory = kit.memoryVault();
    const { app, writes } = pictures([]);
    memory.add('c.md', `---\nlink: ${url}\n${properties}---\n`);
    Object.assign(memory.vault, app.vault);
    Object.assign(memory.app.fileManager, app.fileManager);
    const made = Object.assign(Object.create(kit.VideoSummaryPlugin.prototype), {
      app: memory.app,
      settings: { outputFolder: '' },
      jobService: { sentFromPage: () => undefined, transcriptWritten: () => undefined },
      noteProcessor: new kit.NoteProcessor(memory.vault),
      captureInbox: {
        capture: async () => ({
          status: 'existing',
          should_process: false,
          entry: { path: 'c.md' },
        }),
      },
    });
    const frame_images = JSON.stringify([{ t: 9, d: jpeg }]);
    await made.handleProtocolRequest(
      { url, transcript: 'words', frame_images },
      { background: true },
    );
    return writes.length;
  };
  assert.equal(await captured(''), 1);
  assert.equal(await captured(`video_frame_files: '[{"p":"a.jpg","t":3}]'\n`), 0);
});
