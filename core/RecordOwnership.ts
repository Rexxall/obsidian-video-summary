/**
 * Ids and carried-over state for a note's own record. Which record a note owns is decided in
 * NoteRecords; this file makes a copy's id and says what a new record keeps from before.
 */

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
