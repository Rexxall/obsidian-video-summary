import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../', `file://${process.cwd()}/tests/`);

void test('every setting name on the settings page is searchable', async () => {
  const { settingsTerms } = (await import(new URL('tools/settings-terms.mjs', root).href)) as {
    settingsTerms: () => string[];
  };
  const terms = settingsTerms();
  // One name from each way a row is written, in both languages.
  for (const name of [
    '写作风格',
    'Writing style',
    '默认语言',
    'Default language',
    '① 连接码',
    '安装并启动',
    'Install and start',
    '缓存内容预览',
    '总结超时时间',
    'Transcript timeout',
    '手动文稿键',
    '请求字段名',
    '端口',
  ])
    assert.ok(terms.includes(name), name);
  assert.ok(terms.length > 150, 'the pattern still finds the setting names');
  const bundle = readFileSync(new URL('main.js', root), 'utf8');
  assert.ok(bundle.includes('SETTINGS_TERMS_default = ['), 'the build carries the names');
});
