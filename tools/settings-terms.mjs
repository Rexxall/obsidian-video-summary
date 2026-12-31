import fs from 'node:fs';

const FILES = ['SettingsTab', 'BackendSettings', 'CacheSettings'];
/** Rows of the shared model group, and names people look for that are not written on the page. */
const OTHERS =
  '总结模型|Summary model|总结密钥|Summary key|浏览器扩展|Browser extension|哔哩哔哩登录|Bilibili login|笔记|Notes|④ 哔哩哔哩登录（可选）|④ Bilibili login (optional)';

/**
 * Every group and setting name on the settings page, in both languages, for Obsidian's settings
 * search. Read from the page's source at build time, so there is no list to keep in step by hand.
 */
export function settingsTerms() {
  const source = FILES.map((name) =>
    fs.readFileSync(new URL(`../src/views/${name}.ts`, import.meta.url), 'utf8'),
  ).join('\n');
  // A name is written as tr('中文', 'English') where a row or group is made, as `const name`, or in a list of rows.
  const names = [
    ...source.matchAll(
      /(?:\.setName\(\s*|this\.(?:row|toggle|text|choice|slider|section|group)\(\s*\w+,\s*|const name = |^ {6}\w+: )tr\(\s*(['"])(.*?)\1,\s*(['"])(.*?)\3,?\s*\)/gm,
    ),
  ].filter((m) => m[4].length < 45); // the rest are descriptions
  return [...new Set(names.flatMap((m) => [m[2], m[4]]).concat(OTHERS.split('|')))];
}
