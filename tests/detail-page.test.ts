import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { platformLabel } from '../src/core/Platform';
import { refusedByYouTube } from '../src/core/VideoOEmbed';
import { doubtOf, hasPoints, pointsInOrder } from '../src/core/PointList';
import type { ProcessingResult } from '../src/types';

const source = (path: string) => readFileSync(path, 'utf8');

test('a local file is named as one, not as a link', () => {
  assert.notEqual(platformLabel('local'), platformLabel(undefined));
});

test('a result with neither points, frames nor a verdict has no Points page', () => {
  assert.equal(hasPoints({ success: true } as ProcessingResult), false);
  assert.equal(
    hasPoints({ success: true, evidence_claims: [{ id: 'a' }] } as unknown as ProcessingResult),
    true,
  );
});

test('switching pages in a result does not redraw the view, which would restart the video', () => {
  const detail = source('src/views/panels/DetailPanel.ts');
  const page = detail.slice(
    detail.indexOf('function renderResultDetail('),
    detail.indexOf('function renderDetailBar('),
  );
  assert.ok(page.length > 0);
  assert.doesNotMatch(page, /renderPanels\(/);
});

test('every class the detail page and its cards use for a box has a style', () => {
  const css = source('styles.css');
  for (const name of ['vs-error-box', 'vs-source-health', 'vs-hint', 'vs-log-box', 'vs-point']) {
    assert.match(css, new RegExp(`\\.${name}\\b`), name);
  }
});

const claim = (id: string, segment: string, more = {}) => ({
  id,
  claim: id,
  evidence: segment ? [{ segment_id: segment, quote: '' }] : [],
  confidence: 0.9,
  review_state: 'needs-review',
  ...more,
});
const result = (more = {}) =>
  ({
    success: true,
    video_segments: [
      { id: 's1', start: 10, text: 'one' },
      { id: 's2', start: 50, text: 'two' },
    ],
    evidence_claims: [claim('later', 's2'), claim('unsourced', ''), claim('first', 's1')],
    ...more,
  }) as unknown as ProcessingResult;

test('points follow the video; one without a time comes last', () => {
  const points = pointsInOrder(result());
  assert.deepEqual(
    points.map((item) => [item.claim.id, item.start]),
    [
      ['first', 10],
      ['later', 50],
      ['unsourced', null],
    ],
  );
  assert.deepEqual(points[0].quotes, [{ text: 'one', start: 10 }]);
});

test('a transcript without reliable times gives no times to press', () => {
  const points = pointsInOrder(result({ timing_quality: 'none' }));
  assert.ok(points.every((item) => item.start === null));
  assert.deepEqual(points[0].claim.id, 'later');
});

test('only doubtful points are marked, and a missing transcript is not held against them', () => {
  const [first, , unsourced] = pointsInOrder(result());
  assert.equal(doubtOf(first.claim, first.sourced), '');
  assert.notEqual(doubtOf(unsourced.claim, unsourced.sourced), '');
  assert.notEqual(doubtOf({ ...first.claim, confidence: 0.4 }, true), '');
  const bare = pointsInOrder(result({ video_segments: [] }));
  assert.ok(bare.every((item) => item.sourced));
});

test('a failed job has the same bar as a result, and no empty box where a cover would be', () => {
  const detail = source('src/views/panels/DetailPanel.ts');
  assert.doesNotMatch(detail + source('styles.css'), /vs-banner/);
  assert.match(detail, /if \(run\.cover\) \{/);
});

test('the Bilibili player waits for the person before it plays', () => {
  assert.match(
    source('src/views/panels/ReaderPanel.ts'),
    /loadAt\(startAt \?\? 0, startAt !== undefined\)/,
  );
});

test('a video YouTube will not play here is told from one that only has a hiccup', () => {
  const error = (info: unknown) => refusedByYouTube({ event: 'onError', info });
  assert.ok([100, 101, 150].every(error));
  // 5 is the player's own trouble; a later try can work.
  assert.ok(![2, 5, null].some(error));
  assert.equal(refusedByYouTube({ event: 'infoDelivery', info: 150 }), false);
});
