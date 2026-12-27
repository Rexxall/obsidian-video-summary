import { EvidenceClaim, ProcessingResult } from '../types';
import { tr } from '../utils/i18n';

export interface PointItem {
  claim: EvidenceClaim;
  /** Null when the transcript has no reliable times. */
  start: number | null;
  /** The words it came from. */
  quotes: Array<{ text: string; start: number | null }>;
  /** False only when there is a transcript and none of it backs this point. */
  sourced: boolean;
}

/** Whether there is anything for the page to hold. */
export function hasPoints(result: ProcessingResult): boolean {
  return Boolean(
    result.evidence_claims?.length || result.visual_evidence?.length || result.attention,
  );
}

/** The points in the order they are said; the ones without a time come last. */
export function pointsInOrder(result: ProcessingResult): PointItem[] {
  const timed = result.timing_quality !== 'none';
  const segments = new Map((result.video_segments || []).map((segment) => [segment.id, segment]));
  return (result.evidence_claims || [])
    .map((claim) => {
      const from = claim.evidence.map((item) => segments.get(item.segment_id)).find(Boolean);
      const start = typeof claim.start === 'number' ? claim.start : (from?.start ?? null);
      const quotes = claim.evidence
        .map((item) => {
          const segment = segments.get(item.segment_id);
          return {
            text: item.quote || segment?.text || '',
            start: timed ? (segment?.start ?? null) : null,
          };
        })
        .filter((item) => item.text);
      return {
        claim,
        start: timed ? start : null,
        quotes,
        sourced: quotes.length > 0 || segments.size === 0,
      };
    })
    .sort((left, right) => (left.start ?? Infinity) - (right.start ?? Infinity) || 0);
}

/**
 * Only points a reader should really doubt. Nearly every point is stored as "needs-review" (no
 * one has reviewed it), so that state alone says nothing.
 */
export function doubtOf(claim: EvidenceClaim, sourced: boolean): string {
  if (!sourced) return tr('没有对应的原文', 'No matching words', '対応する発言なし');
  if (claim.review_state === 'inference') return tr('AI 推断', 'AI inference', 'AI の推測');
  if (typeof claim.confidence === 'number' && claim.confidence < 0.6) {
    return tr('不太确定', 'Not certain', '確度が低い');
  }
  return '';
}
