import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CONNECTION_BODY_CLASS,
  CONNECTION_LINE_CLASS,
  type FoldNode,
  openFoldsAround,
} from '../src/views/settingsReveal';

function node(parent: FoldNode | null, tag = 'DIV', classes: string[] = []): FoldNode {
  return {
    parentElement: parent,
    tagName: tag,
    classList: { contains: (c) => classes.includes(c) },
  };
}

test('a row inside the folded connection section opens that section', () => {
  const host = node(null);
  const body = node(host, 'DIV', [CONNECTION_BODY_CLASS]);
  const group = node(body);
  const row = node(group);
  let opened = 0;
  openFoldsAround(row, host, () => (opened += 1));
  assert.equal(opened, 1);
});

test('the connection line itself also opens its section', () => {
  const host = node(null);
  const section = node(host, 'DIV', [CONNECTION_LINE_CLASS]);
  const row = node(section);
  let opened = 0;
  openFoldsAround(row, host, () => (opened += 1));
  assert.equal(opened, 1);
});

test('a row in a details fold opens the fold and leaves the connection alone', () => {
  const host = node(null);
  const details = node(host, 'DETAILS');
  const row = node(node(details));
  let opened = 0;
  openFoldsAround(row, host, () => (opened += 1));
  assert.equal(details.open, true);
  assert.equal(opened, 0);
});

test('nothing above the settings page is touched', () => {
  const outer = node(null, 'DETAILS', [CONNECTION_BODY_CLASS]);
  const host = node(outer);
  const row = node(host);
  let opened = 0;
  openFoldsAround(row, host, () => (opened += 1));
  assert.equal(opened, 0);
  assert.notEqual(outer.open, true);
});
