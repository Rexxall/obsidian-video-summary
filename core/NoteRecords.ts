import { canonicalSourceIdentity } from './ArtifactStore';

/**
 * Which stored record a note owns. Every place that goes from a note to its record (reading
 * study cards, opening the reader, choosing where a save or an import goes) and from a record to
 * its note (the search menu, the import target) asks this one class, so the rules live in one
 * place and every caller sees the same answer.
 *
 * A record names its note by path (source.note_path). A note does not name its record, except
 * notes written by older versions, which carry `video_artifact_id` in their properties; a plain
 * file copy of such a note keeps that property, so it is believed only when the record agrees.
 */

export interface RecordView {
  artifact_id: string;
  source: {
    url?: string;
    local_file?: string;
    note_path?: string;
    note_created?: number;
    note_removed_at?: string;
    source_hash: string;
  };
}

/** What the class needs to know about the vault and the store; the plugin and the tests fill it. */
export interface NoteRecordWorld {
  /** A stored record by id. */
  record(id: string): RecordView | undefined;
  /** The record the links table gives for a note path (built from the records' own paths). */
  linkedId(path: string): string | undefined;
  /** The note path the links table gives for a record. */
  linkedPath(id: string): string | undefined;
  /** The `video_artifact_id` property of a note, from older versions. */
  propertyId(path: string): string | undefined;
  /** The video link in a note's properties. */
  videoLink(path: string): string | undefined;
  /** Notes whose property names this record. */
  notesNaming(id: string): string[];
  /** Every known record whose note path is this path (an old one may linger after a delete). */
  recordsAt(path: string): string[];
  /** When the note file at a path was created. */
  noteCreated(path: string): number | undefined;
  exists(path: string): boolean;
}

/**
 * What a note says about a record: it names it, its video link is the record's video, it says
 * nothing either way, or it names another record or video.
 */
export type NoteEvidence = 'names-it' | 'link-matches' | 'silent' | 'contradicts';

export type Claim =
  /** Save to the record the video's id names. */
  | { kind: 'video'; artifactId: string }
  /** Save to a record this note already owns. */
  | { kind: 'own'; artifactId: string }
  /** The video's record belongs to another note, to no note, or this note is a fresh copy. */
  | { kind: 'new' };

export class NoteRecords {
  constructor(private readonly world: NoteRecordWorld) {}

  evidence(path: string, record: RecordView): NoteEvidence {
    // An id property naming a record that is not there says nothing.
    const property = this.world.propertyId(path);
    const named = property && this.world.record(property) ? property : undefined;
    if (named && named !== record.artifact_id) return 'contradicts';
    const link = this.evidenceOfLink(path, record);
    // A note naming the record whose link has since been changed to another video says both.
    if (named) return link === 'contradicts' ? 'contradicts' : 'names-it';
    return link;
  }

  /** Whether the note at a path backs the record up: it names it, or links to its video. */
  backs(path: string, record: RecordView): boolean {
    if (!this.world.exists(path)) return false;
    // The note at that path is not the one the record was saved from (deleted, and another put
    // in its place).
    const created = this.world.noteCreated(path);
    if (record.source.note_created !== undefined && created !== undefined) {
      if (record.source.note_created !== created) return false;
    }
    const evidence = this.evidence(path, record);
    // A record without a web link (a local file, a pasted transcript) has nothing to link to: a
    // note that says nothing either way still counts.
    return (
      evidence === 'names-it' ||
      evidence === 'link-matches' ||
      (evidence === 'silent' && !record.source.url)
    );
  }

  /** A note's older id property, as written (whether or not the record agrees). */
  propertyIdOf(path: string): string | undefined {
    return this.world.propertyId(path);
  }

  /** The record this note owns, if any. The one way from a note to its record. */
  recordIdFor(path: string): string | undefined {
    if (!this.world.exists(path)) return undefined;
    // The records that name this path (the links table's pick first); the note now at the path
    // must back one up: an old record may still name it after its note was replaced.
    const linked = this.world.linkedId(path);
    const atPath = [...new Set([linked, ...this.world.recordsAt(path)])].filter(
      (id): id is string => !!id,
    );
    for (const id of atPath) {
      const record = this.world.record(id);
      if (record && record.source.note_path === path && this.backs(path, record)) return id;
    }
    // An older note's property, only when the record agrees it is this note's: the record names
    // this note, or the note at the record's path does not back it (gone, or a different note
    // since) and this is the only note naming the record. A record with no note belongs to none.
    const named = this.world.propertyId(path);
    const record = named ? this.world.record(named) : undefined;
    if (!named || !record || this.evidence(path, record) === 'contradicts') return undefined;
    const owner = record.source.note_path;
    // At the record's own path the first pass already asked the note there; if it did not back
    // the record up (another file put there since), the property it copied does not change that.
    if (owner === path || !owner || this.backs(owner, record)) return undefined;
    // A note renamed outside Obsidian keeps its creation time; a plain file copy, whose original
    // was then deleted, has its own.
    if (!savedFromNote(record, this.world.noteCreated(path))) return undefined;
    const naming = this.world.notesNaming(named);
    if (naming.length !== 1 || naming[0] !== path) return undefined;
    return named;
  }

  /**
   * The record whose saved inputs a note may re-process from: its own, or, for a plain file copy
   * of an older note, the record its id property names when its link does not say otherwise.
   * Reading only: the save that follows still goes where `claim` says (a copy gets its own).
   */
  inputRecordFor(path: string): string | undefined {
    const own = this.recordIdFor(path);
    if (own) return own;
    const named = this.world.propertyId(path);
    const record = named ? this.world.record(named) : undefined;
    return record && this.evidence(path, record) !== 'contradicts' ? named : undefined;
  }

  /** The note that owns this record, if any. The one way from a record to its note. */
  noteFor(id: string): string | undefined {
    const record = this.world.record(id);
    if (!record) return undefined;
    const candidates = [
      record.source.note_path,
      this.world.linkedPath(id),
      ...this.world.notesNaming(id),
    ];
    for (const path of candidates) {
      if (path && this.recordIdFor(path) === id) return path;
    }
    return undefined;
  }

  /**
   * Where a save of a note's result goes. The one way a save picks its record.
   *
   * @param videoId the id the video names (the first note of a video uses it).
   * @param claimedId the record an earlier save of the same run went to (auto-rename saves again).
   * @param isCopy the note was just copied for a re-run: it never takes a record not yet its own.
   */
  claim(input: {
    notePath: string;
    sourceHash: string;
    videoId: string;
    claimedId?: string;
    isCopy?: boolean;
  }): Claim {
    const { notePath, sourceHash, videoId, claimedId, isCopy } = input;
    const sameVideo = (id: string | undefined) =>
      !!id && this.world.record(id)?.source.source_hash === sourceHash;
    if (claimedId && sameVideo(claimedId)) return { kind: 'own', artifactId: claimedId };
    const own = this.recordIdFor(notePath);
    if (own && sameVideo(own)) return { kind: 'own', artifactId: own };
    const video = this.world.record(videoId);
    if (!video) return { kind: 'video', artifactId: videoId };
    const owner = this.noteFor(videoId);
    if (owner === notePath) return { kind: 'video', artifactId: videoId };
    if (owner || isCopy) return { kind: 'new' };
    // No note owns the video's record: its note was deleted, renamed or replaced while the plugin
    // was off, or is something else now. The record is kept as it is, and this note starts its own.
    return { kind: 'new' };
  }

  private evidenceOfLink(path: string, record: RecordView): NoteEvidence {
    const link = this.world.videoLink(path);
    if (!link) return 'silent';
    const linkIdentity = canonicalSourceIdentity({ url: link });
    const recordIdentity = canonicalSourceIdentity(record.source);
    if (!linkIdentity || !recordIdentity) return 'silent';
    return linkIdentity === recordIdentity ? 'link-matches' : 'contradicts';
  }
}

/**
 * Whether a record was saved from this note file (by its creation time), so a rename or delete
 * of it moves or marks the record. A record of an earlier note deleted while the plugin was off
 * can still name the same path; it stays as it is. Records from before creation times were kept
 * follow the path as before.
 */
export function savedFromNote(record: RecordView, created: number | undefined): boolean {
  const saved = record.source.note_created;
  return saved === undefined || created === undefined || saved === created;
}

/** One claim per key at a time (saves of one video wait for each other; others run freely). */
export class ClaimLocks {
  private claims = new Map<string, Promise<void>>();

  async acquire(key: string): Promise<() => void> {
    const before = this.claims.get(key) ?? Promise.resolve();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const chained = before.then(() => held);
    this.claims.set(key, chained);
    await before;
    return () => {
      release();
      if (this.claims.get(key) === chained) this.claims.delete(key);
    };
  }
}

interface StoredRecord {
  artifact_id: string;
  source: { source_hash: string };
}

/**
 * The record a save writes to, and what it starts from. Used by every save (the plugin's job
 * service and the tests run the same code). Call it while holding the video's claim lock.
 *
 * @param copiedFromId undefined when the note is not a re-run copy; the record it was copied from
 *   ('' when that note had none) when it is.
 * @param previous a record the run already loaded (no-fetch reprocessing reads its inputs).
 */
export async function chooseSaveTarget<T extends StoredRecord>(
  deps: {
    records: NoteRecords;
    load: (id: string) => Promise<T | undefined>;
    freeId: (videoId: string) => Promise<string>;
    /** Whether other saved data (study progress, a reproducibility manifest) still uses an id. */
    occupied?: (id: string) => Promise<boolean>;
  },
  input: {
    notePath?: string;
    sourceHash: string;
    videoId: string;
    claimedId?: string;
    copiedFromId?: string;
    previous?: T;
  },
): Promise<{ artifactId: string; previous?: T; forkedFrom?: T; replacedId?: string }> {
  const isCopy = input.copiedFromId !== undefined;
  const claim: Claim = input.notePath
    ? deps.records.claim({
        notePath: input.notePath,
        sourceHash: input.sourceHash,
        videoId: input.videoId,
        claimedId: input.claimedId,
        isCopy,
      })
    : { kind: 'video', artifactId: input.videoId };
  // An older id property naming any other record is out of date once the note saves elsewhere
  // (its link changed to another video, or it is a copy): left, it would deny the note's new record.
  const staleProperty = (artifactId: string) => {
    const property = input.notePath ? deps.records.propertyIdOf(input.notePath) : undefined;
    return property && property !== artifactId ? property : undefined;
  };
  if (claim.kind !== 'new') {
    const previous =
      input.previous?.artifact_id === claim.artifactId
        ? input.previous
        : await deps.load(claim.artifactId);
    // The video's id with no record behind it, while progress or a manifest of a lost record still
    // use it: a new note must not pick those up, so it takes a fresh id.
    const reused = claim.kind === 'video' && !previous && (await deps.occupied?.(claim.artifactId));
    if (!reused) {
      return {
        artifactId: claim.artifactId,
        previous,
        replacedId: staleProperty(claim.artifactId),
      };
    }
  }
  // Only a re-run copy starts from another record: the note it was copied from, when that is the
  // same video (the video dialog lets the link change). Any other new note starts empty.
  const copiedFrom = input.copiedFromId ? await deps.load(input.copiedFromId) : undefined;
  const artifactId = await deps.freeId(input.videoId);
  return {
    artifactId,
    forkedFrom: copiedFrom?.source.source_hash === input.sourceHash ? copiedFrom : undefined,
    replacedId: staleProperty(artifactId),
  };
}
