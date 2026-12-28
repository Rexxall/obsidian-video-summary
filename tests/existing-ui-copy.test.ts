import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

// Views import obsidian, so these pin the copy existing users see by reading the source: the add
// box placeholder, the folder button's tooltip and the reader's external-player card stay as they
// were before subtitle files could be dropped.
const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

void test('the add box placeholder and folder button keep their wording', () => {
  const bar = source('src/views/panels/ActionBar.ts');
  for (const text of [
    "'粘贴链接（一行一个）或文稿\\n音视频可直接拖进来'",
    "'Paste links or a transcript,\\nor drop audio or video'",
    "'リンクか文字起こしを貼り付け\\n音声・動画はドロップで追加'",
    "tr('选择本机音视频', 'Choose a local audio or video file', 'この PC の音声・動画を選ぶ')",
  ]) {
    assert.ok(bar.includes(text), text);
  }
  assert.ok(!bar.includes('media or subtitle'));
});

void test('the reader still shows the external-player card for a transcript without a link', () => {
  const reader = source('src/views/panels/ReaderPanel.ts');
  const player = reader.slice(reader.indexOf('function createPlayer('));
  const fallback = player.indexOf("cls: 'vs-reader-player-fallback'");
  assert.ok(fallback > 0);
  assert.ok(!player.slice(0, fallback).includes('container.remove()'));
});
