import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { feedbackUrl, platformName } from '../src/utils/feedback';

test('a feedback link opens the issue form with only the three versions filled in', () => {
  const url = new URL(
    feedbackUrl('Rexxall/obsidian-video-summary', 'bug', {
      pluginVersion: '2.15.0',
      obsidianVersion: '1.13.2',
      os: 'macOS',
    }),
  );
  assert.equal(
    url.origin + url.pathname,
    'https://github.com/Rexxall/obsidian-video-summary/issues/new',
  );
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    template: '2-bug.yml',
    'plugin-version': '2.15.0',
    'obsidian-version': '1.13.2',
    os: 'macOS',
  });
  assert.equal(
    new URL(
      feedbackUrl('a/b', 'feature', { pluginVersion: '1', obsidianVersion: '1', os: '' }),
    ).searchParams.get('template'),
    '3-feature.yml',
  );
});

test('the platform name prefers the mobile app over the desktop system', () => {
  assert.equal(platformName({ isMacOS: true, isIosApp: true }), 'iOS');
  assert.equal(platformName({ isWin: true }), 'Windows');
  assert.equal(platformName({}), '');
});
