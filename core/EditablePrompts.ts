/**
 * The two texts in settings that ship with a default the reader can edit: the Ithaca writing
 * style (a preset for `noteStyle`) and the transcript quote format. An edit keeps the default it
 * was made from, so a release that changes the default updates untouched copies and leaves edited
 * ones alone, offering a compare (see PromptVersions.ts). Pure functions on the settings object:
 * nothing here reads the vault or the network.
 */

import { DEFAULT_QUOTE_TEMPLATE } from './TranscriptQuote';
import { ITHACA_NOTE_STYLE } from './NoteStyle';
import { SHIPPED_PROMPT_DEFAULTS } from './PromptDefaultsShipped';
import { baseOf, mergePrompts, promptHash, resolvePrompt } from './PromptVersions';
import type { MergeResult, PromptBase, PromptState, PromptStatus } from './PromptVersions';

export const EDITABLE_KEYS = ['noteStyle', 'readerQuoteTemplate'] as const;
export type EditableKey = (typeof EDITABLE_KEYS)[number];

/** The current default of each text. Both are written once for every language. */
export const EDITABLE_DEFAULTS: Record<EditableKey, string> = {
  noteStyle: ITHACA_NOTE_STYLE,
  readerQuoteTemplate: DEFAULT_QUOTE_TEMPLATE,
};

/** The settings fields this module reads and writes. */
export interface EditablePromptSettings {
  /** The reader's own style, or their edit of the preset; '' means none. */
  noteStyle?: string;
  /** Set when the reader chose the Ithaca preset; `noteStyle` then holds only an edit of it. */
  noteStylePreset?: 'ithaca';
  /** Only an edited format is kept; '' means the default. */
  readerQuoteTemplate?: string;
  promptBases?: Partial<Record<EditableKey, PromptBase>>;
}

/** 'own': a style the reader wrote from nothing, which has no default to follow or compare. */
export type EditableStatus = PromptStatus | 'own';

export interface EditableState extends Omit<PromptState, 'status'> {
  status: EditableStatus;
}

const LANG = 'en';
// An edit of the preset saved before bases were kept still opens with its first line.
const PRESET_FIRST_LINE = ITHACA_NOTE_STYLE.split('\n')[0];

const isShipped = (key: EditableKey, text: string): boolean => {
  const hash = promptHash(text);
  return hash === promptHash(EDITABLE_DEFAULTS[key]) || SHIPPED_PROMPT_DEFAULTS[key].includes(hash);
};

function dropEdit(settings: EditablePromptSettings, key: EditableKey): void {
  settings[key] = '';
  if (!settings.promptBases) return;
  delete settings.promptBases[key];
  if (Object.keys(settings.promptBases).length === 0) delete settings.promptBases;
}

/**
 * Brings older settings to this shape: a saved copy of a shipped default is dropped so the text
 * follows the current one, and a style that is the preset or an edit of it is marked as such.
 * Returns true when anything changed.
 */
export function migrateEditablePrompts(settings: EditablePromptSettings): boolean {
  const before = JSON.stringify([
    settings.noteStyle,
    settings.noteStylePreset,
    settings.readerQuoteTemplate,
    settings.promptBases,
  ]);
  const style = settings.noteStyle?.trim() ? settings.noteStyle : '';
  if (settings.noteStylePreset !== 'ithaca') {
    delete settings.noteStylePreset;
    if (style && (isShipped('noteStyle', style) || style.startsWith(PRESET_FIRST_LINE)))
      settings.noteStylePreset = 'ithaca';
  }
  for (const key of EDITABLE_KEYS) editableState(settings, key);
  if (settings.promptBases && Object.keys(settings.promptBases).length === 0)
    delete settings.promptBases;
  return (
    before !==
    JSON.stringify([
      settings.noteStyle,
      settings.noteStylePreset,
      settings.readerQuoteTemplate,
      settings.promptBases,
    ])
  );
}

/** Where a text stands. Drops a saved copy of a shipped default on the way, as it is not an edit. */
export function editableState(settings: EditablePromptSettings, key: EditableKey): EditableState {
  const stored = settings[key]?.trim() ? settings[key] : undefined;
  if (key === 'noteStyle' && settings.noteStylePreset !== 'ithaca') {
    return stored === undefined
      ? { status: 'default', text: '', current: '', lang: LANG }
      : { status: 'own', text: stored, current: '', lang: LANG };
  }
  const current = EDITABLE_DEFAULTS[key];
  const state = resolvePrompt({
    stored,
    base: settings.promptBases?.[key],
    defaults: { zh: current, en: current },
    lang: LANG,
    known: SHIPPED_PROMPT_DEFAULTS[key],
  });
  if (state.stale) dropEdit(settings, key);
  return state;
}

/** The text sent to the model or used for a quote. */
export function editableText(settings: EditablePromptSettings, key: EditableKey): string {
  return editableState(settings, key).text;
}

/** Saves the reader's text. `rebase` records the current default as its base (after "edit merged"). */
export function saveEditable(
  settings: EditablePromptSettings,
  key: EditableKey,
  text: string,
  rebase = false,
): void {
  const state = editableState(settings, key);
  if (!text.trim()) {
    // An emptied style box means no style at all; an emptied quote format means the default.
    if (key === 'noteStyle') delete settings.noteStylePreset;
    dropEdit(settings, key);
    return;
  }
  if (key === 'noteStyle' && settings.noteStylePreset !== 'ithaca') {
    settings.noteStyle = text;
    migrateEditablePrompts(settings);
    return;
  }
  if (text === state.current) {
    dropEdit(settings, key);
    return;
  }
  settings[key] = text;
  const bases = settings.promptBases || (settings.promptBases = {});
  if (rebase || state.status === 'default') bases[key] = baseOf(state.current, LANG);
}

/** Starts the style from the current Ithaca preset, replacing what was there. */
export function useIthacaPreset(settings: EditablePromptSettings): void {
  settings.noteStylePreset = 'ithaca';
  dropEdit(settings, 'noteStyle');
}

/** Keeps the reader's text and takes the current default as its new base. */
export function keepMine(settings: EditablePromptSettings, key: EditableKey): void {
  const state = editableState(settings, key);
  if (state.status === 'default' || state.status === 'own') return;
  const bases = settings.promptBases || (settings.promptBases = {});
  bases[key] = baseOf(state.current, LANG);
}

/** Drops the reader's edit: the current default is used from now on. */
export function resetEditable(settings: EditablePromptSettings, key: EditableKey): void {
  dropEdit(settings, key);
}

/** The reader's text and the new default merged line by line, with marks where both changed the same lines. */
export function mergedDraft(
  settings: EditablePromptSettings,
  key: EditableKey,
  labels: { mine: string; theirs: string },
): MergeResult {
  const state = editableState(settings, key);
  if (state.status !== 'updated' || state.base === undefined)
    return { text: state.text, conflicts: 0 };
  return mergePrompts(state.base, state.text, state.current, labels);
}
