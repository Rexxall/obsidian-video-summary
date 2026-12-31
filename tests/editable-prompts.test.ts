import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EDITABLE_DEFAULTS,
  EDITABLE_KEYS,
  editableState,
  editableText,
  keepMine,
  mergedDraft,
  migrateEditablePrompts,
  resetEditable,
  saveEditable,
  useIthacaPreset,
} from '../src/core/EditablePrompts';
import type { EditablePromptSettings } from '../src/core/EditablePrompts';
import { ITHACA_NOTE_STYLE, fillNoteStyle } from '../src/core/NoteStyle';
import { LEGACY_ITHACA_NOTE_STYLE } from './fixtures-legacy-style';
import { SHIPPED_PROMPT_DEFAULTS } from '../src/core/PromptDefaultsShipped';
import {
  baseOf,
  diffLines,
  hasConflictMarks,
  mergePrompts,
  promptHash,
} from '../src/core/PromptVersions';
import { DEFAULT_QUOTE_TEMPLATE } from '../src/core/TranscriptQuote';

// An "old default": the current one with its first line reworded, as a release would ship it.
const older = (text: string) => ['OLD FIRST LINE', ...text.split('\n').slice(1)].join('\n');
const labels = { mine: 'yours', theirs: 'new default' };

test('every default that ships is recorded, so saved copies of it count as unedited', () => {
  for (const key of EDITABLE_KEYS)
    assert.ok(
      SHIPPED_PROMPT_DEFAULTS[key].includes(promptHash(EDITABLE_DEFAULTS[key])),
      `${key}: run node tools/record-prompt-defaults.mjs`,
    );
});

test('a saved copy of an earlier Ithaca preset follows the current preset', () => {
  // The exact text 2.13.x saved when "Use Ithaca notebook" was clicked.
  const settings: EditablePromptSettings = {
    noteStyle: LEGACY_ITHACA_NOTE_STYLE,
    readerQuoteTemplate: DEFAULT_QUOTE_TEMPLATE,
  };
  assert.equal(migrateEditablePrompts(settings), true);
  assert.equal(settings.noteStylePreset, 'ithaca');
  assert.equal(settings.noteStyle, '');
  assert.equal(settings.readerQuoteTemplate, '', 'the saved default quote format is dropped');
  assert.equal(settings.promptBases, undefined);
  assert.equal(editableState(settings, 'noteStyle').status, 'default');
  assert.equal(editableText(settings, 'noteStyle'), ITHACA_NOTE_STYLE);
  assert.equal(editableText(settings, 'readerQuoteTemplate'), DEFAULT_QUOTE_TEMPLATE);
  // The note request is the same as before the move.
  assert.equal(
    fillNoteStyle(editableText(settings, 'noteStyle'), { language: 'zh' }),
    fillNoteStyle(LEGACY_ITHACA_NOTE_STYLE, { language: 'zh' }),
  );
  assert.equal(migrateEditablePrompts(settings), false, 'a second run changes nothing');
});

test('never edited: a preset with no edit uses the current preset, and so does the quote format', () => {
  const settings: EditablePromptSettings = {};
  useIthacaPreset(settings);
  assert.equal(editableState(settings, 'noteStyle').status, 'default');
  assert.equal(editableText(settings, 'noteStyle'), ITHACA_NOTE_STYLE);
  assert.equal(editableState(settings, 'readerQuoteTemplate').status, 'default');
});

test('only the reader changed it: the edit is kept with its base and nothing is flagged', () => {
  const settings: EditablePromptSettings = {};
  useIthacaPreset(settings);
  saveEditable(settings, 'noteStyle', ITHACA_NOTE_STYLE + '\n- My own rule.');
  const state = editableState(settings, 'noteStyle');
  assert.equal(state.status, 'custom');
  assert.ok(state.text.endsWith('My own rule.'));
  assert.deepEqual(settings.promptBases?.noteStyle, baseOf(ITHACA_NOTE_STYLE, 'en'));
  // A later edit keeps the same base.
  saveEditable(settings, 'noteStyle', ITHACA_NOTE_STYLE + '\n- My own rule, v2.');
  assert.equal(settings.promptBases?.noteStyle?.hash, promptHash(ITHACA_NOTE_STYLE));
  saveEditable(settings, 'readerQuoteTemplate', '> {{text}} — {{time}}');
  assert.equal(editableState(settings, 'readerQuoteTemplate').status, 'custom');
  assert.equal(editableText(settings, 'readerQuoteTemplate'), '> {{text}} — {{time}}');
});

test('both changed: the edit stays in use, marked updated, until the reader chooses', () => {
  const old = older(ITHACA_NOTE_STYLE);
  const mine = old + '\n- MY EXTRA LINE';
  const settings: EditablePromptSettings = {
    noteStyle: mine,
    noteStylePreset: 'ithaca',
    promptBases: { noteStyle: baseOf(old, 'en') },
  };
  assert.equal(migrateEditablePrompts(settings), false, 'loading changes nothing');
  const state = editableState(settings, 'noteStyle');
  assert.equal(state.status, 'updated');
  assert.equal(state.text, mine, 'the reader text is what is sent');
  assert.equal(state.current, ITHACA_NOTE_STYLE);
  assert.equal(state.base, old);
  // Edit merged: both changes, no conflict, and the base moves to the new default.
  const merged = mergedDraft(settings, 'noteStyle', labels);
  assert.equal(merged.conflicts, 0);
  assert.ok(merged.text.startsWith(ITHACA_NOTE_STYLE.split('\n')[0]));
  assert.ok(merged.text.endsWith('MY EXTRA LINE'));
  saveEditable(settings, 'noteStyle', merged.text, true);
  assert.equal(editableState(settings, 'noteStyle').status, 'custom');
  assert.equal(settings.promptBases?.noteStyle?.hash, promptHash(ITHACA_NOTE_STYLE));
});

test('keep mine moves the base; use new default drops the edit; a plain edit keeps the mark', () => {
  const old = older(DEFAULT_QUOTE_TEMPLATE + '\nsecond');
  const settings: EditablePromptSettings = {
    readerQuoteTemplate: 'mine {{text}}',
    promptBases: { readerQuoteTemplate: baseOf(old, 'en') },
  };
  assert.equal(editableState(settings, 'readerQuoteTemplate').status, 'updated');
  saveEditable(settings, 'readerQuoteTemplate', 'mine, edited {{text}}');
  assert.equal(editableState(settings, 'readerQuoteTemplate').status, 'updated');
  keepMine(settings, 'readerQuoteTemplate');
  assert.equal(editableState(settings, 'readerQuoteTemplate').status, 'custom');
  assert.equal(settings.readerQuoteTemplate, 'mine, edited {{text}}');
  resetEditable(settings, 'readerQuoteTemplate');
  assert.equal(editableState(settings, 'readerQuoteTemplate').status, 'default');
  assert.equal(settings.readerQuoteTemplate, '');
  assert.equal(settings.promptBases?.readerQuoteTemplate, undefined);
});

test('an edit of the preset saved before bases were kept compares with the current preset and claims no update', () => {
  const edited = LEGACY_ITHACA_NOTE_STYLE.replace('at most twice', 'at most once');
  const settings: EditablePromptSettings = { noteStyle: edited };
  assert.equal(migrateEditablePrompts(settings), true);
  assert.equal(settings.noteStylePreset, 'ithaca');
  const state = editableState(settings, 'noteStyle');
  assert.equal(state.status, 'unknown');
  assert.equal(state.text, edited, 'not one character of the reader text is lost');
  assert.equal(state.current, ITHACA_NOTE_STYLE);
  assert.equal(state.base, undefined);
  assert.equal(mergedDraft(settings, 'noteStyle', labels).text, edited);
  keepMine(settings, 'noteStyle');
  assert.equal(editableState(settings, 'noteStyle').status, 'custom');
});

test('a style the reader wrote from nothing is left as it is, with nothing to compare', () => {
  const settings: EditablePromptSettings = { noteStyle: 'Examples in > [!example].' };
  assert.equal(migrateEditablePrompts(settings), false);
  assert.equal(settings.noteStylePreset, undefined);
  assert.equal(editableState(settings, 'noteStyle').status, 'own');
  assert.equal(editableText(settings, 'noteStyle'), 'Examples in > [!example].');
  keepMine(settings, 'noteStyle');
  assert.equal(settings.promptBases, undefined);
  saveEditable(settings, 'noteStyle', 'Quotes in > [!quote].');
  assert.equal(editableText(settings, 'noteStyle'), 'Quotes in > [!quote].');
  assert.equal(editableState(settings, 'noteStyle').status, 'own');
});

test('saving the default itself, or emptying the box, leaves nothing stored', () => {
  const settings: EditablePromptSettings = {};
  useIthacaPreset(settings);
  saveEditable(settings, 'noteStyle', 'custom');
  saveEditable(settings, 'noteStyle', ITHACA_NOTE_STYLE);
  assert.equal(settings.noteStyle, '');
  assert.equal(editableState(settings, 'noteStyle').status, 'default');
  saveEditable(settings, 'noteStyle', '   ');
  assert.equal(settings.noteStylePreset, undefined, 'an empty box turns the style off');
  assert.equal(editableText(settings, 'noteStyle'), '');
  saveEditable(settings, 'readerQuoteTemplate', 'x {{text}}');
  saveEditable(settings, 'readerQuoteTemplate', '');
  assert.equal(editableText(settings, 'readerQuoteTemplate'), DEFAULT_QUOTE_TEMPLATE);
  // Pasting the preset into an empty box counts as choosing it.
  saveEditable(settings, 'noteStyle', ITHACA_NOTE_STYLE);
  assert.equal(settings.noteStylePreset, 'ithaca');
  assert.equal(settings.noteStyle, '');
});

test('a broken base reads as unknown, not as an update', () => {
  const settings = {
    noteStyle: 'custom',
    noteStylePreset: 'ithaca',
    promptBases: { noteStyle: { hash: 3 } },
  } as unknown as EditablePromptSettings;
  assert.equal(editableState(settings, 'noteStyle').status, 'unknown');
});

test('line diff and three-way merge', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nB\nc'), [
    { type: 'same', text: 'a' },
    { type: 'del', text: 'b' },
    { type: 'add', text: 'B' },
    { type: 'same', text: 'c' },
  ]);
  const base = '1\n2\n3\n4\n5\n6';
  assert.deepEqual(mergePrompts(base, '1x\n2\n3\n4\n5\n6', '1\n2\n3\n4\n5\n6y', labels), {
    text: '1x\n2\n3\n4\n5\n6y',
    conflicts: 0,
  });
  const c = mergePrompts(base, '1\n2\nmine\n4\n5\n6', '1\n2\ntheirs\n4\n5\n6', labels);
  assert.equal(c.conflicts, 1);
  assert.equal(c.text, '1\n2\n<<<<<<< yours\nmine\n=======\ntheirs\n>>>>>>> new default\n4\n5\n6');
  assert.ok(hasConflictMarks(c.text));
  assert.ok(!hasConflictMarks(base));
});
