import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { playlistItemStatus } from '../src/core/PlaylistStatus';
import { setInterfaceLanguage } from '../src/utils/i18n';

void test('the playlist status line speaks the interface language, Japanese included', () => {
  assert.equal(playlistItemStatus(true, false, 'BV1'), '新增 · 将进入待处理 · BV1');
  try {
    setInterfaceLanguage('ja');
    assert.equal(playlistItemStatus(true, false, 'BV1'), '新規 · 未処理に追加 · BV1');
    assert.equal(
      playlistItemStatus(false, true, 'BV2'),
      'コース登録済み · 未処理ノートを追加できます · BV2',
    );
    assert.equal(playlistItemStatus(false, false, 'BV3'), '取り込み済み · 重複なし · BV3');
    setInterfaceLanguage('en');
    assert.equal(
      playlistItemStatus(false, false, 'BV3'),
      'Already imported · not created again · BV3',
    );
  } finally {
    setInterfaceLanguage('zh');
  }
});
