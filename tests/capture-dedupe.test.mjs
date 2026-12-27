// Capturing a video that is already in the vault finds its note, wherever the note is now and
// whatever the plugin still remembers, and leaves what the person wrote alone. The plugin's real
// capture entry runs against memory only.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import esbuild from 'esbuild';

const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(join(tmpdir(), 'vs-capture-'));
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

const DATA = 'plugin/data/captured-notes.json';
const URL_A = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const URL_A_SHARED = 'https://youtu.be/dQw4w9WgXcQ?t=42&si=abc';
const URL_B = 'https://www.youtube.com/watch?v=abcdefghijk';
const MACHINE =
  /^video_(?:source_identity|source_hash|expected_artifact_id|capture_action|captured_at):/m;

/** The plugin as it starts on this vault and this data folder. */
async function start(memory) {
  const { CaptureInbox } = kit;
  const plugin = Object.create(kit.VideoSummaryPlugin.prototype);
  const links = new kit.NoteArtifactLinks();
  links.settle();
  Object.assign(plugin, {
    app: memory.app,
    settings: { outputFolder: 'Videos' },
    captureLocks: new Map(),
    noteLinks: links,
    noteRecords: { noteFor: () => undefined, followsFile: () => false },
    artifactStore: { list: async () => [] },
    courseStore: { list: async () => [] },
    jobService: { sentFromPage: () => undefined, transcriptWritten: () => undefined },
    noteProcessor: new kit.NoteProcessor(memory.vault),
    capturedNotes: new kit.CapturedNotes(memory.adapter, DATA),
  });
  plugin.captureInbox = new CaptureInbox({
    putIfAbsent: (hash, draft) => plugin.putCaptureIfAbsent(hash, draft),
  });
  return {
    plugin,
    capture: (params) =>
      plugin.handleProtocolRequest({ title: 'Talk', ...params }, { background: true }),
    renamed: (file, from) => plugin.handleVideoNoteRenamed(file, from),
    deleted: (path) => plugin.handleVideoNoteDeleted(path, 1),
  };
}

const paths = (memory) => Object.keys(memory.text).sort();
const only = (memory) => {
  assert.equal(paths(memory).length, 1, paths(memory).join(', '));
  return paths(memory)[0];
};

test('a new note carries none of the machine-only properties, and a second capture finds it', async () => {
  const memory = kit.memoryVault();
  const app = await start(memory);
  await app.capture({ url: URL_A });
  const path = only(memory);
  assert.doesNotMatch(memory.text[path], MACHINE);
  assert.match(memory.text[path], /^link: .*dQw4w9WgXcQ/m);
  assert.equal(Object.values(JSON.parse(memory.data.get(DATA)).notes)[0].path, path);
  memory.text[path] += '\nMY OWN LINE\n';
  const before = memory.text[path];
  await app.capture({ url: URL_A_SHARED, title: 'Another title' });
  assert.equal(only(memory), path);
  assert.equal(memory.text[path], before);
});

test('two captures at once make one note', async () => {
  const memory = kit.memoryVault();
  const app = await start(memory);
  await Promise.all([app.capture({ url: URL_A }), app.capture({ url: URL_A_SHARED })]);
  only(memory);
});

test('a renamed or moved note is found, also when it moved while the plugin was closed', async () => {
  const memory = kit.memoryVault();
  const app = await start(memory);
  await app.capture({ url: URL_A });
  const file = memory.vault.getMarkdownFiles()[0];
  const from = file.path;
  await memory.vault.rename(file, 'Archive/Renamed.md');
  await app.renamed(file, from);
  assert.equal(
    Object.values(JSON.parse(memory.data.get(DATA)).notes)[0].path,
    'Archive/Renamed.md',
  );
  await app.capture({ url: URL_A });
  assert.equal(only(memory), 'Archive/Renamed.md');

  await memory.vault.rename(file, 'Elsewhere/Again.md');
  await (await start(memory)).capture({ url: URL_A });
  assert.equal(only(memory), 'Elsewhere/Again.md');
});

test('a renamed note whose link was removed is still found', async () => {
  const memory = kit.memoryVault();
  const app = await start(memory);
  await app.capture({ url: URL_A });
  const file = memory.vault.getMarkdownFiles()[0];
  const from = file.path;
  await memory.vault.rename(file, 'Archive/Renamed.md');
  await app.renamed(file, from);
  memory.text[file.path] = '---\nvideo_summary: true\n---\nMY OWN LINE\n';
  await (await start(memory)).capture({ url: URL_A, transcript: 'page captions' });
  assert.equal(only(memory), 'Archive/Renamed.md');
  assert.equal(memory.text[file.path], '---\nvideo_summary: true\n---\nMY OWN LINE\n');
});

for (const [name, lose] of [
  ['lost', (memory) => memory.data.delete(DATA)],
  ['damaged', (memory) => memory.data.set(DATA, '{"version":1,"no')],
  [
    'from another device',
    (memory) => {
      memory.data.delete(DATA);
      for (const file of memory.vault.getMarkdownFiles()) file.stat.ctime += 5000;
    },
  ],
]) {
  test(`with the plugin data ${name}, the link alone finds the note`, async () => {
    const memory = kit.memoryVault();
    await (await start(memory)).capture({ url: URL_A });
    const path = only(memory);
    memory.text[path] += '\nMY OWN LINE\n';
    const before = memory.text[path];
    lose(memory);
    await (await start(memory)).capture({ url: URL_A_SHARED });
    assert.equal(only(memory), path);
    assert.equal(memory.text[path], before);
    // Remembered again, for the next time.
    assert.equal(Object.values(JSON.parse(memory.data.get(DATA)).notes)[0].path, path);
  });
}

test('other sites and local files are found without plugin data too', async () => {
  for (const params of [
    { url: 'https://example.com/watch?a=1&utm_source=x' },
    { local_file: '/Users/example/Videos/Lesson 1, part 2.mp4' },
  ]) {
    const memory = kit.memoryVault();
    await (await start(memory)).capture(params);
    const path = only(memory);
    await (await start(memory)).capture(params);
    memory.data.delete(DATA);
    await (await start(memory)).capture(params);
    assert.equal(only(memory), path);
  }
});

test('a note from an older version is found by its own properties and not changed', async () => {
  const memory = kit.memoryVault();
  const { createCaptureNoteDraft } = kit;
  const { source } = await createCaptureNoteDraft({ url: URL_A, action: 'capture-only' });
  const old = `---\nvideo_summary: true\nsource_type: video\nvideo_source_identity: "${source.identity}"\nvideo_source_hash: "${source.source_hash}"\nvideo_expected_artifact_id: "${source.artifact_id}"\nvideo_capture_action: "capture-only"\nvideo_captured_at: "2026-07-29T10:00:00.000Z"\n---\nMY OWN LINE\n`;
  memory.add('Old.md', old);
  await (await start(memory)).capture({ url: URL_A });
  await (await start(memory)).capture({ url: URL_A });
  assert.equal(only(memory), 'Old.md');
  assert.equal(memory.text['Old.md'], old);
});

test("a person's own note is never taken for the captured one", async () => {
  // Another note now at the remembered path, naming no video.
  const memory = kit.memoryVault();
  await (await start(memory)).capture({ url: URL_A });
  const path = only(memory);
  memory.text[path] = 'A note of mine\n';
  memory.vault.getMarkdownFiles()[0].stat.ctime = 77;
  await (await start(memory)).capture({ url: URL_A, transcript: 'page captions' });
  assert.equal(memory.text[path], 'A note of mine\n');
  assert.equal(paths(memory).length, 2);

  // A note that only links to the video, an article, and a note now about another video.
  for (const own of [
    `---\nlink: ${URL_A}\n---\nMine\n`,
    `---\nvideo_summary: true\nsource_type: article\nlink: ${URL_A}\n---\nMine\n`,
    `---\nvideo_summary: true\nsource_type: video\nlink: ${URL_B}\n---\nMine\n`,
  ]) {
    const vault = kit.memoryVault();
    vault.add('Mine.md', own);
    await (await start(vault)).capture({ url: URL_A, transcript: 'page captions' });
    assert.equal(vault.text['Mine.md'], own);
    assert.equal(paths(vault).length, 2);
  }
});

test('a deleted note is not brought back to life: the video gets a new one', async () => {
  const memory = kit.memoryVault();
  const app = await start(memory);
  await app.capture({ url: URL_A });
  const path = only(memory);
  memory.remove(path);
  await app.deleted(path);
  assert.deepEqual(JSON.parse(memory.data.get(DATA)).notes, {});
  await app.capture({ url: URL_A });
  only(memory);
});

test('with a re-run copy beside it, the first note is the one found', async () => {
  const memory = kit.memoryVault();
  const text = `---\nvideo_summary: true\nsource_type: video\nlink: ${URL_A}\n---\n`;
  memory.add('A copy.md', text, 20);
  memory.add('Original.md', text, 10);
  await (await start(memory)).capture({ url: URL_A });
  assert.equal(paths(memory).length, 2);
  assert.equal(Object.values(JSON.parse(memory.data.get(DATA)).notes)[0].path, 'Original.md');
});

test('a plugin folder that cannot be written does not stop a capture or make duplicates', async () => {
  const memory = kit.memoryVault();
  memory.adapter.write = async () => {
    throw new Error('disk full');
  };
  await (await start(memory)).capture({ url: URL_A });
  await (await start(memory)).capture({ url: URL_A });
  only(memory);
});
