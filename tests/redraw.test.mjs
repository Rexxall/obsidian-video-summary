import assert from 'node:assert/strict';
import test from 'node:test';
import esbuild from 'esbuild';

const root = new URL('../', import.meta.url).pathname;
const bundle = await esbuild.build({
  entryPoints: [`${root}src/views/redraw.ts`],
  platform: 'node',
  format: 'cjs',
  bundle: true,
  write: false,
});
const mod = {};
new Function('module', bundle.outputFiles[0].text)(mod);
const { isShown, keep, knows, part, redraw } = mod.exports;

/** As much of an element as the redraw uses. */
class El {
  constructor(tag, cls = '', text = '') {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map(cls ? [['class', cls]] : []);
    this.text = text;
    this.children = [];
    this.parentElement = null;
    this.ownerDocument = { activeElement: null };
  }
  add(...kids) {
    kids.forEach((kid) => this.insertBefore(kid, null));
    return this;
  }
  insertBefore(kid, at) {
    kid.remove();
    const index = at ? this.children.indexOf(at) : this.children.length;
    this.children.splice(index, 0, kid);
    kid.parentElement = this;
  }
  remove() {
    const around = this.parentElement?.children;
    around?.splice(around.indexOf(this), 1);
    this.parentElement = null;
  }
  get classList() {
    return (this.attrs.get('class') ?? '').split(' ');
  }
  get attributes() {
    return [...this.attrs].map(([name, value]) => ({ name, value }));
  }
  setAttribute(name, value) {
    this.attrs.set(name, value);
  }
  removeAttribute(name) {
    this.attrs.delete(name);
  }
  get childElementCount() {
    return this.children.length;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get nextElementSibling() {
    const around = this.parentElement?.children ?? [];
    return around[around.indexOf(this) + 1] ?? null;
  }
  get textContent() {
    return this.text + this.children.map((kid) => kid.textContent).join('');
  }
  set textContent(text) {
    this.children = [];
    this.text = text;
  }
  get outerHTML() {
    const inside = this.children.map((kid) => kid.outerHTML).join('');
    return `<${this.tagName} ${JSON.stringify([...this.attrs])}>${this.text}${inside}`;
  }
}
const el = (tag, cls, text) => new El(tag, cls, text);

const card = (job) =>
  part(el('div', 'card'), job.id).add(
    el('img', 'cover'),
    part(el('span', 'clock', job.clock)),
    knows(el('button', 'open', 'Open'), job.path),
    keep(el('textarea', 'paste', job.typed), 'paste'),
  );
const draw = (...jobs) => el('div').add(...jobs.map(card));

test('three events in a row change only what they say', () => {
  const host = el('div');
  redraw(host, draw({ id: 'a', clock: '0:01', path: 'a.md', typed: '' }));
  const [shown] = host.children;
  const [cover, clock, open, paste] = shown.children;
  paste.text = 'typed by the person';
  for (const time of ['0:02', '0:03', '0:04']) {
    redraw(host, draw({ id: 'a', clock: time, path: 'a.md', typed: '' }));
    assert.equal(host.children[0], shown);
    assert.deepEqual(shown.children, [cover, clock, open, paste]);
    assert.equal(clock.textContent, time);
    assert.equal(paste.text, 'typed by the person');
  }
});

test('a button is swapped when what it opens changed, though it reads the same', () => {
  const host = el('div');
  redraw(host, draw({ id: 'a', clock: '', path: 'a.md' }));
  const [shown] = host.children;
  const [cover, , open] = shown.children;
  redraw(host, draw({ id: 'a', clock: '', path: 'renamed.md' }));
  assert.equal(host.children[0], shown);
  assert.equal(shown.children[0], cover);
  assert.notEqual(shown.children[2], open);
});

test('a new card goes in and a finished one goes out around the ones that stay', () => {
  const host = el('div');
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id, clock: id, path: id }));
  redraw(host, draw(a, b));
  const [, shownB] = host.children;
  redraw(host, draw(c, b));
  assert.equal(host.children.length, 2);
  assert.equal(host.children[0].children[1].textContent, 'c');
  assert.equal(host.children[1], shownB);
});

test('a row known to be the same is not built again', () => {
  const list = el('div');
  redraw(list, el('div').add(knows(part(el('div', 'row', 'one'), 'one.md'), 1)));
  const [row] = list.children;
  assert.equal(isShown(list, 'one.md', 1), true);
  assert.equal(isShown(list, 'one.md', 2), false);
  redraw(list, el('div').add(keep(el('div', 'row'), 'one.md')));
  assert.equal(list.children[0], row);
  assert.equal(row.textContent, 'one');
});

test('a class set while in use stays until the drawing itself changes it', () => {
  const host = el('div');
  redraw(host, el('div').add(part(el('div', 'row'), 'a')));
  const [row] = host.children;
  row.setAttribute('class', 'row is-focused');
  redraw(host, el('div').add(part(el('div', 'row'), 'a')));
  assert.equal(row.attrs.get('class'), 'row is-focused');
  redraw(host, el('div').add(part(el('div', 'row is-done'), 'a')));
  assert.equal(row.attrs.get('class'), 'row is-done');
});
