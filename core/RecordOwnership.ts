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
  /** Save to a record this note already has (claimed earlier in this run, or an earlier copy). */
  | { kind: 'own'; artifactId: string }
  /** The video's record belongs to another note, or this note is a fresh copy: a new record. */
  | { kind: 'fork' };

export function decideRecordOwnership(input: {
  /** The note this result is written to. */
  notePath?: string;
  /** The source hash of the result being saved. */
  sourceHash: string;
  /** The id the video names, and that record if it exists. */
  candidate?: RecordLike;
  /** The record this run already saved to (an auto-rename saves again under the new name). */
  claimed?: RecordLike;
  /** The record the links table gives for this note, when it is not the candidate. */
  linked?: RecordLike;
  /** The note was just copied for a re-run: it never takes an existing record of the video. */
  isCopy?: boolean;
  noteExists: (path: string) => boolean;
  /**
   * Notes whose properties name the candidate's id (notes written before records kept their
   * note's path), the note being saved included when it does.
   */
  carriers?: string[];
}): RecordOwnership {
  const { notePath, sourceHash, candidate, claimed, linked, isCopy, noteExists } = input;
  const carriers = input.carriers ?? [];
  if (claimed && claimed.source.source_hash === sourceHash) {
    return { kind: 'own', artifactId: claimed.artifact_id };
  }
  if (!notePath) return { kind: 'same' };
  if (
    linked &&
    linked.artifact_id !== candidate?.artifact_id &&
    linked.source.source_hash === sourceHash &&
    (!linked.source.note_path || linked.source.note_path === notePath)
  ) {
    return { kind: 'own', artifactId: linked.artifact_id };
  }
  if (!candidate) return { kind: 'same' };
  const owner = candidate.source.note_path;
  // A note that names the record outranks a path whose note does not: the path may since have
  // been taken by an unrelated note.
  if (carriers.length && !(owner && carriers.includes(owner))) {
    return carriers.includes(notePath) && !isCopy ? { kind: 'same' } : { kind: 'fork' };
  }
  // A copy made for a re-run is a new note: it never takes a record that is not already its own.
  if (isCopy) return owner === notePath ? { kind: 'same' } : { kind: 'fork' };
  if (owner === notePath) return { kind: 'same' };
  if (owner && noteExists(owner)) return { kind: 'fork' };
  // The record still names a note that is not there: renamed outside Obsidian, so it is reused.
  // A deleted note clears the record's path; such a detached record belongs to no other note.
  return owner ? { kind: 'same' } : { kind: 'fork' };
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
 * What a save keeps from before. The note's own earlier record keeps everything. A re-run copy
 * takes only the highlights of the note it was copied from (same video, same times); reviewed
 * related notes, courses and the creation date stay there, and study progress, keyed by record,
 * starts empty. Any other new note of the video starts with nothing.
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
