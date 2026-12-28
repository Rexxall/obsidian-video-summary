import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { notePreviewMarkdown } from '../src/core/NotePreview';

test('the preview shows callouts, the cover and lists the way the note will', () => {
  const note = [
    '<!-- video-summary-generated:start -->',
    '<span class="ih-sub">One line</span>',
    '',
    '![cover](https://i.ytimg.com/vi/abc/maxresdefault.jpg)',
    '',
    '> [!summary] Summary',
    '> Text with a [[link]] and ![[frame.png]]',
    '<!-- video-summary-generated:end -->',
  ].join('\n');
  assert.equal(notePreviewMarkdown(note), note.split('\n').slice(1, -1).join('\n'));
});

test('a time stays a link, and an automatic link is not taken for a tag', () => {
  const line = '[02:29](https://www.youtube.com/watch?v=a&t=149) <https://example.com/a>';
  assert.equal(notePreviewMarkdown(line), line);
});

test('nothing in a preview can load from an unknown host', () => {
  const loads = /!\[[^\n]*(?:evil|bad)|<(?:img|iframe|video|script|style|svg|link|object)\b/i;
  for (const text of [
    '![x](https://evil.example/a.png)',
    '![x](<https://evil.example/a.png>)',
    '![x](//evil.example/a.png)',
    '![x](&#104;ttps://evil.example/a.png)',
    '![x](https\\://evil.example/a.png)',
    '![x [y]](https://evil.example/a.png)',
    '![x][bad]\n\n[bad]: https://evil.example/a.png',
    '![bad]\n\n[bad]: https://evil.example/a.png',
    '<img src="https://evil.example/a.png">',
    '<im<!-- -->g src="https://evil.example/a.png">',
    '<b title="><img src=https://evil.example/a.png>">',
    '`` <img src=https://evil.example/a.png> `',
    '\\`<img src=https://evil.example/a.png>`',
    '| `a | <img src=https://evil.example/a.png>` |',
    '| `a | ![x](https://evil.example/a.png)` |',
    '<IFRAME src="https://evil.example"></IFRAME>',
    '<img src=https://evil.example/a.png',
  ])
    assert.doesNotMatch(notePreviewMarkdown(text), loads, text);
});

test('a code block is shown, never run', () => {
  for (const text of [
    '```dataviewjs\nx\n```',
    '> ```dataviewjs\n> x\n> ```',
    '- ```dataviewjs\n  x\n  ```',
    '~~~js-engine\nx\n~~~',
    '> ```\n> a\nb\n```dataviewjs\nx\n```',
  ])
    assert.doesNotMatch(notePreviewMarkdown(text), /dataviewjs|js-engine/, text);
  const chart = '```mermaid\ngraph LR; A[a<br>b] --> B\n```';
  assert.equal(notePreviewMarkdown(chart), chart);
  assert.equal(notePreviewMarkdown('a `b` c `` d ` e ``'), 'a `b` c `` d ` e ``');
});

test('a class outside the theme marks does not reach the sidebar', () => {
  assert.equal(
    notePreviewMarkdown('<span class="modal ih-sticker is-red" style="position:fixed">a</span>'),
    '<span class="ih-sticker is-red">a</span>',
  );
});

test('the preview and the written note go through the same steps', () => {
  const source = readFileSync('src/utils/NoteProcessor.ts', 'utf8');
  assert.equal(source.match(/this\.noteText\(/g)?.length, 2);
});
