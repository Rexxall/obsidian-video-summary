/** Properties a re-run copy does not take over from the original. */
const COPY_DROPS = [
  'video_artifact_id',
  'video_course_id',
  'video_course_ids',
  'video_course_item_id',
  'video_course_position',
  'video_review_due',
  // Notes made by older versions carry these; which note holds a video is the plugin's to keep.
  'video_source_identity',
  'video_source_hash',
  'video_expected_artifact_id',
  'video_capture_action',
  'video_captured_at',
];

/** The answer block the plugin writes at the top of a note for a question brought to the video. */
const PLUGIN_QUESTION_BLOCK = /^> \[!question\] (?:我的问题：|My question: |私の問い：)/m;

export function hasPluginQuestionBlock(body: string): boolean {
  return PLUGIN_QUESTION_BLOCK.test(body);
}

/**
 * The copy's properties: pending again, without what belongs to the original alone. A question the
 * plugin answered goes too: the run rebuilds its input from the link, transcript and file only, so
 * the copy gets no answer. A `question` property of the person's own stays. `perRun`: what the last
 * result filled in (a title, a takeaway), which the new one, maybe in another language, writes anew.
 */
export function rerunCopyFrontmatter(
  fm: Record<string, unknown>,
  body = '',
  perRun: string[] = [],
): void {
  fm.video_summary_status = 'pending';
  if ('status' in fm && !Array.isArray(fm.status)) fm.status = 'pending';
  for (const key of [...COPY_DROPS, ...perRun]) delete fm[key];
  if (hasPluginQuestionBlock(body)) delete fm.video_question;
}
