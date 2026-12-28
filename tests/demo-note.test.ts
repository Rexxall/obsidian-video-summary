import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { demoNoteContent, demoNotePath, DEMO_NOTE_NAME } from '../src/core/DemoNote';
import { setInterfaceLanguage } from '../src/utils/i18n';

test('the demo note is marked as a demo and carries a full processed result', () => {
  const note = demoNoteContent();
  const frontmatter = note.slice(4, note.indexOf('\n---\n', 4));
  assert.match(frontmatter, /^video_summary_demo: true$/m);
  assert.match(frontmatter, /^source_type: demo$/m);
  // The transcript is a folded callout at the end of the note, not a property.
  assert.doesNotMatch(frontmatter, /video_transcript/);
  assert.match(note, /<!-- video-summary-transcript:start -->\n> \[!quote\]- 原始文稿\n> 主持人：/);
  assert.match(note, /演示笔记，没有连接任何后端/);
  assert.match(
    note,
    /<!-- video-summary-generated:start -->[\s\S]+<!-- video-summary-generated:end -->/,
  );
  assert.equal(DEMO_NOTE_NAME(), '视频总结示例（演示，可删除）.md');
});

const cjk = (text: string) => (text.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length;

test('the demo note is written in English when Obsidian is in English', () => {
  setInterfaceLanguage('en');
  try {
    const note = demoNoteContent();
    assert.match(note, /This is a Video Summary demo note/);
    assert.match(note, /^video_title: Reading a paper in three passes \(demo\)$/m);
    assert.match(note, /^> \[!summary\] Summary$/m);
    assert.match(
      note,
      /<!-- video-summary-transcript:start -->\n> \[!quote\]- Transcript\n> Host:/,
    );
    // Body, summary and transcript are English, not only the title and the callout.
    assert.equal(cjk(note), 0);
    assert.equal(DEMO_NOTE_NAME(), 'Video Summary example (demo, safe to delete).md');
  } finally {
    setInterfaceLanguage('zh');
  }
});

test('the demo note is written in Japanese when Obsidian is in Japanese', () => {
  setInterfaceLanguage('ja');
  try {
    const note = demoNoteContent();
    assert.match(note, /Video Summary のデモノートです/);
    assert.match(note, /^> \[!summary\] 要点まとめ$/m);
    assert.match(
      note,
      /<!-- video-summary-transcript:start -->\n> \[!quote\]- 文字起こし\n> 司会：/,
    );
    // Japanese, not the Chinese example: kana throughout, none of the Chinese-only wording.
    assert.ok((note.match(/[\u3040-\u30ff]/g) || []).length > 1000);
    assert.doesNotMatch(note, /核心摘要|原始文稿|主持人|嘉宾|三遍读法/);
    assert.equal(DEMO_NOTE_NAME(), 'Video Summary サンプル（デモ・削除可）.md');
  } finally {
    setInterfaceLanguage('zh');
  }
});

test('every language has the same note shape as the Chinese example', () => {
  const shape = (note: string) => ({
    sections: (note.match(/^#{2,4} /gm) || []).length,
    tables: (note.match(/^\| :--- /gm) || []).length,
    callouts: (note.match(/^> \[!\w+\]/gm) || []).length,
    rows: (note.match(/^\| /gm) || []).length,
  });
  const zh = shape(demoNoteContent());
  for (const code of ['en', 'ja']) {
    setInterfaceLanguage(code);
    try {
      assert.deepEqual(shape(demoNoteContent()), zh, code);
    } finally {
      setInterfaceLanguage('zh');
    }
  }
});

test('the demo note points to the Connection settings, in every language', () => {
  assert.match(demoNoteContent(), /打开 设置 → Video Summary → 连接。/);
  assert.doesNotMatch(demoNoteContent(), /首次配置/);
  for (const code of ['en', 'ja']) {
    setInterfaceLanguage(code);
    try {
      const note = demoNoteContent();
      assert.match(note, /→ Video Summary → Connection/);
      assert.doesNotMatch(note, /first-run setup/i);
    } finally {
      setInterfaceLanguage('zh');
    }
  }
});

test('a Japanese UI opens the example note made earlier under the English name', () => {
  const earlier = 'Video Summary example (demo, safe to delete).md';
  setInterfaceLanguage('ja');
  try {
    assert.equal(
      demoNotePath((path) => path === earlier),
      earlier,
    );
    // No earlier note: a new one gets the Japanese name.
    assert.equal(
      demoNotePath(() => false),
      DEMO_NOTE_NAME(),
    );
    // A Japanese note already there is the one opened.
    assert.equal(
      demoNotePath(() => true),
      DEMO_NOTE_NAME(),
    );
  } finally {
    setInterfaceLanguage('zh');
  }
  setInterfaceLanguage('en');
  try {
    assert.equal(
      demoNotePath(() => false),
      earlier,
    );
  } finally {
    setInterfaceLanguage('zh');
  }
  // Re-review 2026-12-11: any example already there is opened, whatever language made it.
  assert.equal(
    demoNotePath((path) => path === earlier),
    earlier,
  );
  setInterfaceLanguage('en');
  try {
    const chinese = '视频总结示例（演示，可删除）.md';
    assert.equal(
      demoNotePath((path) => path === chinese),
      chinese,
    );
  } finally {
    setInterfaceLanguage('zh');
  }
});
