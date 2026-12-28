import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_SETTINGS, isFreshInstall, withDefaultSettings } from '../src/constants';
import type { VideoSummarySettings } from '../src/types';

const languages = (settings: VideoSummarySettings) => [
  settings.defaultLanguage,
  settings.quickSummaryOptions.language,
  settings.quickTranscriptOptions.language,
];

test('a fresh install writes notes in the language Obsidian is set to', () => {
  assert.deepEqual(languages(withDefaultSettings({}, { freshInstallLanguage: 'en' })), [
    'en',
    'en',
    'en',
  ]);
  assert.deepEqual(languages(withDefaultSettings({}, { freshInstallLanguage: 'ja' })), [
    'ja',
    'ja',
    'ja',
  ]);
  assert.deepEqual(languages(withDefaultSettings({}, { freshInstallLanguage: 'zh' })), [
    'zh',
    'zh',
    'zh',
  ]);
  assert.deepEqual(languages(withDefaultSettings({}, { freshInstallLanguage: 'zh-TW' })), [
    'zh',
    'zh',
    'zh',
  ]);
});

test('a fresh install in any other interface language writes English', () => {
  for (const code of ['fr', 'de', 'ko', 'pt-BR', '']) {
    assert.deepEqual(languages(withDefaultSettings({}, { freshInstallLanguage: code })), [
      'en',
      'en',
      'en',
    ]);
  }
});

test('the rest of the one-step options keep their defaults on a fresh install', () => {
  const settings = withDefaultSettings({}, { freshInstallLanguage: 'en' });
  assert.deepEqual(settings.quickSummaryOptions, {
    ...DEFAULT_SETTINGS.quickSummaryOptions,
    language: 'en',
  });
  assert.deepEqual(settings.quickTranscriptOptions, {
    ...DEFAULT_SETTINGS.quickTranscriptOptions,
    language: 'en',
  });
  // The shared defaults are not changed for the next load.
  assert.equal(DEFAULT_SETTINGS.defaultLanguage, 'zh');
  assert.equal(DEFAULT_SETTINGS.quickSummaryOptions.language, 'zh');
  assert.equal(DEFAULT_SETTINGS.quickTranscriptOptions.language, 'zh');
});

test('an existing install keeps the languages it saved', () => {
  const stored = {
    defaultLanguage: 'en' as const,
    quickSummaryOptions: { ...DEFAULT_SETTINGS.quickSummaryOptions, language: 'ja' as const },
    quickTranscriptOptions: { ...DEFAULT_SETTINGS.quickTranscriptOptions, language: 'zh' as const },
  };
  assert.deepEqual(languages(withDefaultSettings(stored)), ['en', 'ja', 'zh']);
});

test('an existing install that never saved a language keeps getting Chinese', () => {
  // Saved data from before these keys existed, read under an English or Japanese interface.
  assert.deepEqual(languages(withDefaultSettings({ timeoutMinutes: 45 })), ['zh', 'zh', 'zh']);
});

test('a stored language wins even if the load is wrongly taken for a fresh install', () => {
  const stored = {
    defaultLanguage: 'zh' as const,
    quickSummaryOptions: { ...DEFAULT_SETTINGS.quickSummaryOptions },
    quickTranscriptOptions: { ...DEFAULT_SETTINGS.quickTranscriptOptions },
  };
  assert.deepEqual(languages(withDefaultSettings(stored, { freshInstallLanguage: 'en' })), [
    'zh',
    'zh',
    'zh',
  ]);
});

test('only a vault with no settings, no history and no old install counts as fresh', () => {
  assert.equal(
    isFreshInstall({ settingsFile: false, historyFile: false, legacyImported: false }),
    true,
  );
  assert.equal(
    isFreshInstall({ settingsFile: true, historyFile: false, legacyImported: false }),
    false,
  );
  assert.equal(
    isFreshInstall({ settingsFile: false, historyFile: true, legacyImported: false }),
    false,
  );
  assert.equal(
    isFreshInstall({ settingsFile: false, historyFile: false, legacyImported: true }),
    false,
  );
});
