/**
 * One stored record per note. A record's id comes from its video, so a second note of the same
 * video (a re-run written into a copy) would otherwise take over the first note's record: its
 * evidence, study cards, highlights and progress. These rules decide which record a save goes to.
 */

interface RecordLike {
  artifact_id: string;
  source: { note_path?: string; source_hash: string };
}

export type RecordOwnership =
  /** Save to the record the video's id names. */
  | { kind: 'same' }
  /** This note already has its own record of this video (an earlier copy): save there. */
  | { kind: 'own'; artifactId: string }
  /** The video's record belongs to another note that still exists: this note gets a new record. */
  | { kind: 'fork' };

export function decideRecordOwnership(input: {
  /** The note this result is written to. */
  notePath?: string;
  /** The source hash of the result being saved. */
  sourceHash: string;
  /** The id the video names, and that record if it exists. */
  candidate?: RecordLike;
  /** The record the links table gives for this note, when it is not the candidate. */
  linked?: RecordLike;
  noteExists: (path: string) => boolean;
  /**
   * Another note whose properties still carry the candidate's id (notes written before records
   * kept their note's path). Such a note owns the record even when the record's path is stale.
   */
  propertyOwner?: string;
}): RecordOwnership {
  const { notePath, sourceHash, candidate, linked, noteExists, propertyOwner } = input;
  if (!notePath) return { kind: 'same' };
  if (
    linked &&
    linked.artifact_id !== candidate?.artifact_id &&
    linked.source.source_hash === sourceHash &&
    (!linked.source.note_path || linked.source.note_path === notePath)
  ) {
    return { kind: 'own', artifactId: linked.artifact_id };
  }
  const owner = candidate?.source.note_path;
  // A rename leaves the old path empty, so only a note that is still there keeps its record.
  if (owner && owner !== notePath && noteExists(owner)) return { kind: 'fork' };
  if (candidate && propertyOwner && propertyOwner !== notePath) return { kind: 'fork' };
  return { kind: 'same' };
}

/** A new id for a copy: the video's id with a short random tail, within the store's id rules. */
export function forkArtifactId(baseId: string, randomHex: () => string): string {
  const tail = randomHex()
    .toLowerCase()
    .replace(/[^a-f0-9]/g, '')
    .slice(0, 8)
    .padEnd(8, '0');
  return `${baseId.slice(0, 118)}-n${tail}`;
}

export function randomHex(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface CarriedRecord {
  highlights?: unknown[];
  segments?: unknown[];
  related_notes?: unknown[];
  course_ids?: string[];
  created_at?: string;
}

/**
 * What a save keeps from before. The note's own earlier record keeps everything. A copy takes
 * only the original's highlights (same video, same times); reviewed related notes, courses and
 * the creation date stay with the original, and study progress, keyed by record, starts empty.
 */
export function carriedOver<T extends CarriedRecord>(
  previous: T | undefined,
  forkedFrom: T | undefined,
) {
  const highlightsFrom = previous ?? forkedFrom;
  return {
    highlights: (highlightsFrom?.highlights ?? []) as NonNullable<T['highlights']>,
    highlightSegments: (highlightsFrom?.segments ?? []) as NonNullable<T['segments']>,
    relatedNotes: (previous?.related_notes ?? []) as NonNullable<T['related_notes']>,
    previousForCourses: previous,
    createdAt: previous?.created_at,
  };
}

/** Whether `id` is a copy's id made from `baseId` by forkArtifactId. */
export function isCopyArtifactId(id: string, baseId: string): boolean {
  return (
    id.startsWith(`${baseId.slice(0, 118)}-n`) && /-n[0-9a-f]{8}$/.test(id) && id.length <= 128
  );
}
