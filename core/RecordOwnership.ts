/**
 * One stored record per note. A record's id comes from its video, so a second note of the same
 * video (a re-run written into a copy) would otherwise take over the first note's record: its
 * evidence, study cards, highlights and progress. These rules decide which record a save goes to.
 */

interface RecordLike {
  artifact_id: string;
  source: { note_path?: string; note_removed_at?: string; source_hash: string };
}

/**
 * What the note at a record's path says about it: it names the record in its properties, its
 * video link is the record's video, it says nothing either way, or it names another record or
 * video. Undefined when no note is at that path.
 */
export type OwnerEvidence = 'names-it' | 'link-matches' | 'silent' | 'contradicts';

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
  /** What the note at the candidate's path says about it (see OwnerEvidence). */
  ownerEvidence?: OwnerEvidence;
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
  // A note at the path that was not examined counts as saying nothing either way.
  const ownerEvidence = input.ownerEvidence ?? (owner && noteExists(owner) ? 'silent' : undefined);
  const ownerOnly = (): RecordOwnership =>
    owner === notePath ? { kind: 'same' } : { kind: 'fork' };
  // A record with no note (its note was deleted; older versions left no mark) is kept for it,
  // and no other note takes it over.
  if (!owner) return { kind: 'fork' };
  // The note at the record's path backs it up: it keeps the record.
  if (owner && (ownerEvidence === 'names-it' || ownerEvidence === 'link-matches'))
    return ownerOnly();
  // A note naming the record outranks a path whose note does not back it up.
  if (carriers.length && !(owner && carriers.includes(owner))) {
    return carriers.includes(notePath) && !isCopy ? { kind: 'same' } : { kind: 'fork' };
  }
  // A copy made for a re-run is a new note: it never takes a record that is not already its own.
  if (isCopy) return ownerOnly();
  // A note at the path that says nothing either way still holds it; one that names another
  // record or video does not, and then nobody takes it.
  if (owner && ownerEvidence === 'silent') return ownerOnly();
  if (owner && ownerEvidence === 'contradicts') return { kind: 'fork' };
  // No note at the path: renamed outside Obsidian, so the record is reused. With no path at all
  // the record belongs to no note, and no other note takes it.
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
