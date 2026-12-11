/** Properties a re-run copy does not take over from the original. */
export const COPY_DROPS = [
  'video_artifact_id',
  'video_course_id',
  'video_course_ids',
  'video_course_item_id',
  'video_course_position',
  'video_review_due',
  // The run rebuilds its input from the link, transcript and file only, so the copy gets no
  // answer: a question left on it would name an answer the note does not have.
  'question',
];

/** The copy's properties: pending again, without what belongs to the original alone. */
export function rerunCopyFrontmatter(fm: Record<string, unknown>): void {
  fm.video_summary_status = 'pending';
  if ('status' in fm) fm.status = 'pending';
  for (const key of COPY_DROPS) delete fm[key];
}
