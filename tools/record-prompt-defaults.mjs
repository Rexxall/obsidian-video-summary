#!/usr/bin/env node
// Adds the hashes of the current editable defaults (the Ithaca writing style, the quote format) to
// src/core/PromptDefaultsShipped.ts. Run whenever one of them changes, so edited copies get the compare
// view and untouched ones follow the new default.  node tools/record-prompt-defaults.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import esbuild from 'esbuild';

const ROOT = new URL('../', import.meta.url);
const built = await esbuild.build({
  stdin: {
    contents:
      "export { EDITABLE_DEFAULTS, EDITABLE_KEYS } from './src/core/EditablePrompts'; export { promptHash } from './src/core/PromptVersions'; export { SHIPPED_PROMPT_DEFAULTS } from './src/core/PromptDefaultsShipped';",
    resolveDir: ROOT.pathname,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  logLevel: 'silent',
});
const url = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`;
const { EDITABLE_DEFAULTS, EDITABLE_KEYS, promptHash, SHIPPED_PROMPT_DEFAULTS } = await import(url);

const file = new URL('src/core/PromptDefaultsShipped.ts', ROOT);
let text = readFileSync(file, 'utf8');
let added = 0;
for (const key of EDITABLE_KEYS) {
  const list = [...SHIPPED_PROMPT_DEFAULTS[key]];
  const hash = promptHash(EDITABLE_DEFAULTS[key]);
  if (!list.includes(hash)) {
    list.push(hash);
    added++;
  }
  text = text.replace(
    new RegExp(`(  ${key}: )\\[[^\\]]*\\]`),
    `$1[${list.map((h) => `'${h}'`).join(', ')}]`,
  );
}
writeFileSync(file, text);
console.log(
  added
    ? `Recorded ${added} new default hash(es); run npx prettier --write src/core/PromptDefaultsShipped.ts.`
    : 'Every current default is already recorded.',
);
