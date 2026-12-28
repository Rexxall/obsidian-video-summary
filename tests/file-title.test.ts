import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { bodyTitle, fileTitle } from '../src/utils/fileTitle';

test('a title keeps reading naturally once the forbidden characters are gone', () => {
  assert.equal(
    fileTitle('Philosopher David Chalmers asks: When we talk to AI, what are we talking to?'),
    'Philosopher David Chalmers asks - When we talk to AI, what are we talking to',
  );
  assert.equal(fileTitle('哲学家问：我们在和谁说话?'), '哲学家问：我们在和谁说话？');
  assert.equal(fileTitle('AIと話すとき、相手は誰か?'), 'AIと話すとき、相手は誰か？');
  assert.equal(fileTitle('Part 1/2: "Mind" <live>*'), 'Part 1 - 2 - Mind live');
  assert.equal(fileTitle('Lecture 3: 12:30 slot'), 'Lecture 3 - 12-30 slot');
  assert.equal(fileTitle('   ...   '), '');
});

test('auto-rename falls back on the first line exactly as before, callouts and markers included', () => {
  // Existing notes keep their old rename result; only jobs from a dropped subtitle file get a
  // title of their own (titleFromSubtitleFile), so they never reach this fallback.
  assert.equal(bodyTitle('> [!note] Read later\nSome body text'), '> [!note] Read later');
  assert.equal(
    bodyTitle(
      '<!-- video-summary-transcript:start -->\n> [00:01] hi\n<!-- video-summary-transcript:end -->',
    ),
    '<!-- video-summary-transcript:start -->',
  );
  assert.equal(bodyTitle('---\nvideo_title: x\n---\nintro\n## Section'), 'Section');
  assert.equal(bodyTitle('# Top\n## Second'), 'Top');
  assert.equal(bodyTitle('\n\n  Plain text first  \nsecond'), 'Plain text first');
  assert.equal(bodyTitle('a'.repeat(120))?.length, 80);
  assert.equal(bodyTitle('   \n\n'), null);
});
