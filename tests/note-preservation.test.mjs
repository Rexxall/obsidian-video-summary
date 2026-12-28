import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import esbuild from 'esbuild';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

// Exercise the actual note writers with an in-memory vault and no Obsidian runtime.
const bundle = await esbuild.build({
  stdin: {
    contents: `
      export { VisualReader } from './src/core/VisualReader';
      export { NoteProcessor } from './src/utils/NoteProcessor';
      export { setInterfaceLanguage } from './src/utils/i18n';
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
  assert.deepEqual(
    await reread(links, { redirects, shared: [shared], body: `![[${repeated}]]` }),
    [],
  );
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
  // Only the transcript a run was given is taken out again, once the note has the run's own.
  await processor.updateNote({}, { note: 'Summary' }, 'summary');
  assert.equal(parseYaml(text.split('---\n')[1]).provided_transcript, transcript);
  await processor.updateNote({}, { note: 'Summary', video_transcript: transcript }, 'summary', {
    usedTranscript: transcript,
  });
  assert.equal(parseYaml(text.split('---\n')[1]).provided_transcript, undefined);
});

function editableNote(text) {
  const processor = new NoteProcessor({
    read: () => text,
    process: (_, edit) => {
      text = edit(text);
    },
  });
  return { processor, read: () => text, properties: () => parseYaml(text.split('---\n')[1]) };
}

for (const [name, eol] of [
  ['CRLF', '\r\n'],
  ['LF', '\n'],
]) {
  test(`empty ${name} properties keep the first section on status writes`, async () => {
    const body = ['First section', '---', 'Next section'].join(eol);
    const note = editableNote('---' + eol + '---' + eol + body);
    await note.processor.setProcessingStatus({}, 'pending');
    assert.ok(note.read().endsWith(body));
    assert.equal(note.properties().video_summary_status, 'pending');
  });
}

test('trailing spaces on a closing fence keep provided_transcript readable', () => {
  const { processor } = editableNote('');
  for (const ending of ['---  \t\nBody', '--- \t', '---\nBody']) {
    assert.equal(
      processor.extractProvidedTranscript('---\nprovided_transcript: words\n' + ending),
      'words',
    );
  }
});

test('a spaced opening fence stays in the body with later dividers', async () => {
  const body = '--- \nprovided_transcript: words\n---\nFirst section\n---\nNext section';
  const note = editableNote(body);
  assert.equal(note.processor.extractProvidedTranscript(body), null);
  await note.processor.setProcessingStatus({}, 'pending');
  assert.ok(note.read().endsWith(body));
  assert.equal(note.properties().video_summary_status, 'pending');
});

test('comment-only properties allow status and result writes', async () => {
  const original = '---\n# comment\n\n  # another comment\n---\nBody';
  const note = editableNote(original);
  await note.processor.setProcessingStatus({}, 'pending');
  assert.equal(note.properties().video_summary_status, 'pending');
  assert.ok(note.read().endsWith('Body'));
  const result = editableNote(original);
  await result.processor.updateNote({}, { note: 'Summary' }, 'summary');
  assert.match(result.read(), /Summary/);
});

test('non-mapping properties explain the opening fence in each language', async (t) => {
  t.after(() => mod.exports.setInterfaceLanguage('zh'));
  for (const [language, message] of [
    ['zh', /笔记开头的 --- 被当成了属性块，这次没有改动笔记/],
    ['en', /---.*properties.*unchanged/],
    ['ja', /---.*プロパティ.*変更していません/],
  ]) {
    mod.exports.setInterfaceLanguage(language);
    for (const yaml of ['- item', 'null', 'Text']) {
      const note = editableNote(`---\n${yaml}\n---\nBody`);
      await assert.rejects(note.processor.updateNote({}, { note: 'Summary' }, 'summary'), message);
    }
  }
});

test('scalar and list properties block status and result writes', async () => {
  for (const yaml of ['First section', 'false', '0', '- item', '[]', 'null']) {
    const original = `---\n${yaml}\n---\nBody`;
    const note = editableNote(original);
    await note.processor.setProcessingStatus({}, 'pending');
    assert.equal(note.read(), original);
    await assert.rejects(note.processor.updateNote({}, { note: 'Summary' }, 'summary'));
    assert.equal(note.read(), original);
  }
});

test('answer and rerun preserve the user question property', async () => {
  for (const question of ['mine', ['one', 'two']]) {
    const note = editableNote(`---\n${stringifyYaml({ question })}---\nBody`);
    await note.processor.updateNote(
      {},
      {
        question: 'Why?',
        note: '> [!question] My question: Why?\n> Because.',
      },
      'summary',
    );
    assert.deepEqual(note.properties().question, question);
    assert.equal(note.properties().video_question, 'Why?');
    await note.processor.updateNote({}, { note: 'New summary' }, 'summary');
    assert.deepEqual(note.properties().question, question);
    assert.ok(!('video_question' in note.properties()));
  }
});
