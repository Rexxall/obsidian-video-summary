import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import esbuild from 'esbuild';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

// Exercise the actual note writers with an in-memory vault and no Obsidian runtime.
const bundle = await esbuild.build({
  stdin: {
    contents: `
      export { VisualReader } from './core/VisualReader';
      export { NoteProcessor } from './utils/NoteProcessor';
    `,
    resolveDir: new URL('../', import.meta.url).pathname,
  },
  platform: 'node',
  bundle: true,
  external: ['obsidian'],
  write: false,
});
const mod = {};
vm.runInNewContext(bundle.outputFiles[0].text, {
  module: mod,
  require: () => ({ parseYaml, stringifyYaml }),
  URL,
});
const { VisualReader, NoteProcessor } = mod.exports;

async function reread(links, { body = '', shared = [], redirects = {} } = {}) {
  const note = { basename: 'Renamed', path: 'Archive/Renamed.md' };
  const text = [body, '> [!screen]- Screen', ...links.map((link) => `> ![[${link}]]`)].join('\n');
  const trashed = [];
  const app = {
    vault: { process: (_, edit) => edit(text), getMarkdownFiles: () => [] },
    metadataCache: {
      getFirstLinkpathDest: (link, source) => {
        assert.equal(source, note.path);
        const path = link in redirects ? redirects[link] : link;
        return path ? { path, name: path.split('/').pop() } : null;
      },
      resolvedLinks: { 'Copy.md': Object.fromEntries(shared.map((path) => [path, 1])) },
    },
    fileManager: {
      getAvailablePathForAttachment: async (name) => `Archive/Media/${name}`,
      trashFile: (file) => trashed.push(file.path),
    },
  };
  const reader = new VisualReader({ app, model: () => 'test' });
  await reader.place(note, [], '', true);
  return trashed;
}

test('rereading a renamed or moved note trashes its old frames', async () => {
  const old = 'Talk 1-画面-042.jpg';
  const moved = 'Inbox/Media/Renamed-画面-5959.jpg';
  const root = 'Talk 1-画面-10102.jpg';
  const redirects = { [old]: `Inbox/Media/${old}` };
  assert.deepEqual(await reread([old, moved, root], { redirects }), [redirects[old], moved, root]);
});

test('screen cleanup preserves user-embedded images and notes', async () => {
  const links = [
    'Notes/Plan.md',
    'Media/photo.jpg',
    'Media/Renamed-画面-439.png',
    'Media/Renamed-画面-499.jpg',
    'Media/Renamed-画面-0042.jpg',
    'Media/Renamed-画面-16000.jpg',
    'Media/-画面-042.jpg',
  ];
  assert.deepEqual(await reread(links), []);
});

test('screen cleanup skips unresolved, mismatched and still-used frames', async () => {
  const missing = 'Talk-画面-100.jpg';
  const wrong = 'Media/Talk-画面-200.jpg';
  const shared = 'Media/Talk-画面-300.jpg';
  const repeated = 'Media/Talk-画面-400.jpg';
  const redirects = {
    [missing]: null,
    [wrong]: 'Elsewhere/Talk-画面-200.jpg',
    'Talk-画面-500.jpg': 'Notes/Plan.md',
  };
  const links = [...Object.keys(redirects), shared, repeated];
  assert.deepEqual(await reread(links, { redirects, shared: [shared], body: `![[${repeated}]]` }), []);
});

test('info-only keeps provided_transcript and the note body', async () => {
  const transcript = 'First line\nSecond: line';
  let text = `---\nprovided_transcript: |-\n  First line\n  Second: line\n---\nMy note`;
  const processor = new NoteProcessor({
    read: () => text,
    process: (_, edit) => {
      text = edit(text);
    },
  });
  await processor.updateNote({}, { video_title: 'Talk' }, 'info-only');
  const [, yaml, body] = text.split('---\n');
  assert.equal(parseYaml(yaml).provided_transcript, transcript);
  assert.equal(body, 'My note');
  await processor.updateNote({}, { note: 'Summary' }, 'summary');
  assert.equal(parseYaml(text.split('---\n')[1]).provided_transcript, undefined);
});
