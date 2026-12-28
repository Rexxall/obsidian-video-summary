// Hashes of every default of the editable texts that has shipped, oldest first.
// Older versions saved the default text into data.json, so a stored text with one of these hashes
// was never edited and follows the new default. When a default changes, run
// `node tools/record-prompt-defaults.mjs` before releasing; a test fails until then.
import type { EditableKey } from './EditablePrompts';

export const SHIPPED_PROMPT_DEFAULTS: Record<EditableKey, readonly string[]> = {
  noteStyle: [
    '04192f14f8996f',
    '161313e92e2de2',
    '085aadbcec0fe6',
    '13dce9c6ad7cc7',
    '0ab5651716ddbd',
  ],
  readerQuoteTemplate: ['00e12754a018bc'],
};
