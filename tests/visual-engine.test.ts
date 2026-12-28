import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { codexArgs, readerName, readersFor, visualEngine } from '../src/core/VisualEngine';
import { framesPrompt, momentsPrompt, parseMoments } from '../src/core/VisualSection';

void test('settings saved before the choice existed keep using agy', () => {
  assert.equal(visualEngine(undefined), 'agy');
  assert.equal(visualEngine('other'), 'agy');
  assert.equal(visualEngine('codex'), 'codex');
});

void test('Codex is used only when chosen, or after agy when both are', () => {
  assert.deepEqual(readersFor('agy'), ['agy']);
  assert.deepEqual(readersFor('codex'), ['codex']);
  assert.deepEqual(readersFor('agy-codex'), ['agy', 'codex']);
});

void test('Codex can change nothing, and the prompt is not taken for an image', () => {
  const args = codexArgs(['a.jpg', 'b.jpg']);
  assert.equal(args[args.indexOf('-s') + 1], 'read-only');
  assert.ok(args.includes('--ephemeral'));
  assert.deepEqual(args.slice(-6), ['-i', 'a.jpg', '-i', 'b.jpg', '--', '-']);
});

void test('each program gets its own way of watching', () => {
  assert.match(momentsPrompt('watch.mp4', 'zh', 60, 'codex'), /video understanding tool/);
  assert.doesNotMatch(momentsPrompt('watch.mp4', 'zh', 60, 'codex'), /read_file/);
  assert.match(momentsPrompt('watch.mp4', 'zh', 60), /read_file/);
});

void test('attached frames are named in the order they are attached', () => {
  const moments = [{ title: 't', what: 'w', files: ['m01_a.jpg', 'm01_b.jpg'] }];
  assert.match(framesPrompt(moments, 'zh', 'codex'), /in this order: m01_a\.jpg, m01_b\.jpg/);
  assert.match(framesPrompt(moments, 'zh'), /The images in this folder/);
});

void test('a reply that says it could not watch is a failure, not an empty screen', () => {
  assert.equal(parseMoments('{"moments":[],"error":"no video tool"}'), null);
  assert.equal(parseMoments('{"error":"no video tool"}'), null);
  assert.deepEqual(parseMoments('{"moments":[]}'), []);
});

void test('the note names who read the screen', () => {
  assert.equal(readerName('codex', 'g'), 'Codex (gpt-6.3-astra)');
  assert.equal(readerName('agy', 'g'), 'agy (g)');
});
