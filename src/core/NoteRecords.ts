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

/** Where a note says its video comes from (its properties, or a link in its text). */
export interface NoteSource {
  url?: string;
  local_file?: string;
}

/** What the class needs to know about the vault and the store; the plugin and the tests fill it. */
export interface NoteRecordWorld {
  /** A stored record by id. */
  record(id: string): RecordView | undefined;
  /** Every known record's id. */
  recordIds(): string[];
  /** The record the links table gives for a note path (built from the records' own paths). */
  linkedId(path: string): string | undefined;
  /** The note path the links table gives for a record. */
  linkedPath(id: string): string | undefined;
  /** The `video_artifact_id` property of a note, from older versions. */
  propertyId(path: string): string | undefined;
  /** The video a note names, read the way processing reads it. */
  noteSource(path: string): NoteSource | undefined;
  /** Notes whose property names this record. */
  notesNaming(id: string): string[];
  /** Every known record whose note path is this path (an old one may linger after a delete). */
  recordsAt(path: string): string[];
  /** When the note file at a path was created. */
  noteCreated(path: string): number | undefined;
  /** How many notes in the vault were created at this exact time. */
  notesCreatedAt(created: number): number;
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

const knownTime = (time: number | undefined) =>
  typeof time === 'number' && Number.isFinite(time) && time > 0 ? time : undefined;

export class NoteRecords {
  /** Id properties a save removed whose removal the metadata cache has not caught up with yet. */
  private removedProperties = new Map<string, string>();

  constructor(readonly world: NoteRecordWorld) {}

  /**
   * Whether a note file created at `created` is known to be the one a record was saved from: a
   * rename keeps the creation time. `sharing` is how many notes may have that time: one while the
   * note is there, none once it is gone (a copy may have kept it). Not known is not a no: records
   * from before times were kept have none, and sync tools may give the same note another time on
   * another device.
   */
  private isFileOf(record: RecordView, created: number | undefined, sharing: 0 | 1): boolean {
    const saved = knownTime(record.source.note_created);
    return (
      saved !== undefined &&
      saved === knownTime(created) &&
      this.world.notesCreatedAt(saved) <= sharing
    );
  }

  private isFileAt(path: string, record: RecordView): boolean {
    return this.isFileOf(record, this.world.noteCreated(path), 1);
  }

  /** Whether that note file is known to be another record's of the same video. */
  private ownsAnother(
    path: string,
    record: RecordView,
    created: number | undefined,
    sharing: 0 | 1,
  ): boolean {
    return this.world.recordsAt(path).some((id) => {
      const other = this.world.record(id);
      return (
        id !== record.artifact_id &&
        other?.source.source_hash === record.source.source_hash &&
        this.isFileOf(other, created, sharing)
      );
    });
  }

  /** A creation time only one note has, so the note can be told apart by it. */
  private uniqueTime(created: number | undefined): number | undefined {
    const time = knownTime(created);
    return time !== undefined && this.world.notesCreatedAt(time) === 1 ? time : undefined;
  }

  /**
   * Whether a rename or delete of the note that was at `oldPath` (created at `created`) moves or
   * marks this record. A rename is the same file by definition: the record follows when it is known
   * to be this file's (by its creation time), or else when the note names the record or its video.
   * A delete marks only a record known to be that file's; otherwise the record stays.
   *
   * @param newPath where the file is now, for a rename.
   */
  followsFile(
    record: RecordView,
    oldPath: string,
    created: number | undefined,
    newPath?: string,
  ): boolean {
    if (record.source.note_path !== oldPath) return false;
    const sharing = newPath ? 1 : 0;
    if (this.isFileOf(record, created, sharing)) return true;
    // When the file has a record known to be its own, an untold one stays behind rather than make
    // two records one note's.
    if (!newPath || this.ownsAnother(oldPath, record, created, sharing)) return false;
    return this.pointsTo(newPath, record);
  }

  /**
   * The creation time a record following its renamed note should keep: the file's, when the record
   * had none yet and no other note shares it (so it can be told apart from then on).
   */
  creationOnMove(record: RecordView, created: number | undefined): number | undefined {
    return knownTime(record.source.note_created) ?? this.uniqueTime(created);
  }

  evidence(path: string, record: RecordView): NoteEvidence {
    // An id property naming a record that is not there says nothing.
    const property = this.propertyIdOf(path);
    const named = property && this.world.record(property) ? property : undefined;
    if (named && named !== record.artifact_id) return 'contradicts';
    const link = this.evidenceOfSource(path, record);
    // A note naming the record whose link has since been changed to another video says both.
    return named && link !== 'contradicts' ? 'names-it' : link;
  }

  private evidenceOfSource(path: string, record: RecordView): NoteEvidence {
    const { url, local_file } = this.world.noteSource(path) ?? {};
    const stated = canonicalSourceIdentity(url ? { url } : { local_file });
    const recorded = stated && canonicalSourceIdentity(record.source);
    if (!recorded) return 'silent';
    return stated === recorded ? 'link-matches' : 'contradicts';
  }

  private pointsTo(path: string, record: RecordView): boolean {
    return ['names-it', 'link-matches'].includes(this.evidence(path, record));
  }

  /**
   * Whether the note at a path backs the record up. The record's own file does, unless it now names
   * another video; when the file cannot be told apart, the note must name the record or its video.
   */
  private backs(path: string, record: RecordView): boolean {
    if (!this.world.exists(path)) return false;
    const evidence = this.evidence(path, record);
    return evidence === 'silent' ? this.isFileAt(path, record) : evidence !== 'contradicts';
  }

  /** A note's older id property, as written (whether or not the record agrees). */
  propertyIdOf(path: string): string | undefined {
    const property = this.world.propertyId(path);
    const removed = this.removedProperties.get(this.removalKey(path));
    if (removed === undefined) return property;
    if (removed === property) return undefined;
    // The cache has caught up (or the property changed since): forget the removal.
    this.removedProperties.delete(this.removalKey(path));
    return property;
  }

  /** A save removed this note's id property; it no longer counts, even before the cache sees it. */
  propertyRemoved(path: string, id: string): void {
    this.removedProperties.set(this.removalKey(path), id);
  }

  private removalKey(path: string): string {
    return `${path}\u0000${this.world.noteCreated(path) ?? ''}`;
  }

  /** The record a note's older id property names, unless the note's own source says otherwise. */
  private namedRecord(path: string): RecordView | undefined {
    const named = this.propertyIdOf(path);
    const record = named ? this.world.record(named) : undefined;
    return record && this.evidence(path, record) !== 'contradicts' ? record : undefined;
  }

  /** The record this note owns, if any. The one way from a note to its record. */
  recordIdFor(path: string): string | undefined {
    if (!this.world.exists(path)) return undefined;
    // The records that name this path (the links table's pick first); the note now at the path
    // must back one up: an old record may still name it after its note was replaced.
    const backing = [...new Set([this.world.linkedId(path), ...this.world.recordsAt(path)])]
      .map((id) => (id ? this.world.record(id) : undefined))
      .filter(
        (record): record is RecordView =>
          record?.source.note_path === path && this.backs(path, record),
      );
    // The record known to be this file's (by its creation time) comes before one that only matches
    // by what the note says (a record from before times were kept).
    const own = backing.find((record) => this.isFileAt(path, record)) ?? backing[0];
    if (own) return own.artifact_id;
    // An older note renamed while the plugin was off: its id property leads back to its record
    // only when this is the record's own file (same creation time, shared with no other note),
    // and the note at the record's path does not back it up. Anything less is left for the user to
    // reconnect.
    const record = this.namedRecord(path);
    const owner = record?.source.note_path;
    if (!record || !owner || owner === path || this.backs(owner, record)) return undefined;
    return this.isFileAt(path, record) ? record.artifact_id : undefined;
  }

  /**
   * The record whose saved inputs a note may re-process from: its own, or, for a plain file copy
   * of an older note, the record its id property names when its source does not say otherwise.
   * Reading only: the save that follows still goes where `claim` says (a copy gets its own).
   */
  inputRecordFor(path: string): string | undefined {
    return this.recordIdFor(path) ?? this.namedRecord(path)?.artifact_id;
  }

  /** The note that owns this record, if any. The one way from a record to its note. */
  noteFor(id: string): string | undefined {
    const record = this.world.record(id);
    if (!record) return undefined;
    return [record.source.note_path, this.world.linkedPath(id), ...this.world.notesNaming(id)].find(
      (path) => path && this.recordIdFor(path) === id,
    );
  }

  /**
   * The note an import of a video goes to: the owner of the video's record, else the only note that
   * owns a record of the same video. Undefined when there is none, or several to choose from.
   */
  noteForVideo(videoId: string): string | undefined {
    const owner = this.noteFor(videoId);
    if (owner) return owner;
    const hash = this.world.record(videoId)?.source.source_hash;
    if (!hash) return undefined;
    const owners = new Set(
      this.world
        .recordIds()
        .filter((id) => this.world.record(id)?.source.source_hash === hash)
        .map((id) => this.noteFor(id))
        .filter(Boolean),
    );
    return owners.size === 1 ? [...owners][0] : undefined;
  }

  /**
   * Records a note may be reconnected to by hand: of its video, owned by no note. Used when the
   * plugin could not tell on its own (renamed while it was off, no creation time to go by).
   */
  reconnectable(path: string): string[] {
    if (!this.world.exists(path) || this.recordIdFor(path)) return [];
    return this.world.recordIds().filter((id) => {
      const record = this.world.record(id);
      return !!record && !this.noteFor(id) && this.pointsTo(path, record);
    });
  }

  /**
   * A record without a creation time (saved by an older version) whose note is at its path and
   * names it or its video: the time to stamp it with, so later renames and copies can be told
   * apart. Nothing when that cannot be told.
   */
  creationToStamp(id: string): number | undefined {
    const record = this.world.record(id);
    const path = record?.source.note_path;
    if (!record || !path || knownTime(record.source.note_created) !== undefined) return undefined;
    const created = this.uniqueTime(this.world.noteCreated(path));
    if (created === undefined || !this.backs(path, record)) return undefined;
    // A note that already owns a record of this video (known by its time) keeps that one: the old
    // record stays unclaimed rather than make two records of one video one note's.
    return this.ownsAnother(path, record, created, 1) ? undefined : created;
  }

  /**
   * Where a save of a note's result goes. The one way a save picks its record.
   *
   * @param videoId the id the video names (the first note of a video uses it).
   * @param claimedId the record an earlier save of the same run went to (auto-rename saves again).
   */
  claim(input: {
    notePath: string;
    sourceHash: string;
    videoId: string;
    claimedId?: string;
  }): Claim {
    const { notePath, sourceHash, videoId, claimedId } = input;
    const sameVideo = (id: string) => this.world.record(id)?.source.source_hash === sourceHash;
    // The record this run already saved to, unless another note owns it by now.
    if (claimedId && sameVideo(claimedId)) {
      const owner = this.noteFor(claimedId);
      if (!owner || owner === notePath) return { kind: 'own', artifactId: claimedId };
    }
    const own = this.recordIdFor(notePath);
    if (own && sameVideo(own)) return { kind: 'own', artifactId: own };
    // A video's record with another note, or with none (its note was deleted, renamed or replaced
    // while the plugin was off), is kept as it is, and this note starts its own.
    return !this.world.record(videoId) || this.noteFor(videoId) === notePath
      ? { kind: 'video', artifactId: videoId }
      : { kind: 'new' };
  }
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

type StoredRecord = Pick<RecordView, 'artifact_id' | 'source'>;

/** The note a save was started for is gone or is another file now: nothing is written. */
export class NoteChangedError extends Error {
  constructor(path: string) {
    super(`The note changed before its result was saved: ${path}`);
    this.name = 'NoteChangedError';
  }
}

export interface SaveTargetDeps<T extends StoredRecord> {
  records: NoteRecords;
  /** A stored record by id; undefined only when it is known not to exist (a failed read throws). */
  load: (id: string) => Promise<T | undefined>;
  freeId: (videoId: string) => Promise<string>;
  /** Whether other saved data (study progress, a reproducibility manifest) still uses an id. */
  occupied?: (id: string) => Promise<boolean>;
  /** A record on disk the known records missed (a read that failed at start-up): add it. */
  adopt?: (record: T) => void;
  /**
   * Reads again the record files that could not be read at start-up and adds them; throws while
   * any still cannot be read, so no save decides without them (one may be this note's own).
   */
  recoverUnread?: () => Promise<void>;
}

export interface SaveTargetInput<T> {
  notePath?: string;
  sourceHash: string;
  videoId: string;
  claimedId?: string;
  copiedFromId?: string;
  previous?: T;
}

export interface SaveTarget<T> {
  artifactId: string;
  previous?: T;
  forkedFrom?: T;
  replacedId?: string;
}

/**
 * The record a save writes to, and what it starts from. Call it while holding the video's claim
 * lock (`saveNoteRecord` does both).
 *
 * @param copiedFromId undefined when the note is not a re-run copy; the record it was copied from
 *   ('' when that note had none) when it is.
 * @param previous a record the run already loaded (no-fetch reprocessing reads its inputs).
 */
export async function chooseSaveTarget<T extends StoredRecord>(
  deps: SaveTargetDeps<T>,
  input: SaveTargetInput<T>,
): Promise<SaveTarget<T>> {
  await deps.recoverUnread?.();
  const claimNow = (): Claim =>
    input.notePath
      ? deps.records.claim({
          notePath: input.notePath,
          sourceHash: input.sourceHash,
          videoId: input.videoId,
          claimedId: input.claimedId,
        })
      : { kind: 'video', artifactId: input.videoId };
  const load = async (id: string) =>
    input.previous?.artifact_id === id ? input.previous : deps.load(id);
  const known = (id: string) => deps.records.world.record(id) !== undefined;
  let claim = claimNow();
  // An older id property naming any other record is out of date once the note saves elsewhere
  // (its link changed to another video, or it is a copy): left, it would deny the note's new record.
  const staleProperty = (artifactId: string) => {
    const property = input.notePath ? deps.records.propertyIdOf(input.notePath) : undefined;
    return property && property !== artifactId ? property : undefined;
  };
  if (claim.kind === 'video') {
    const onDisk = await load(claim.artifactId);
    // The store has the video's record although the known records did not (its read failed at
    // start-up): it may well have a note. Known again, the claim is decided as for any record.
    if (onDisk && !known(claim.artifactId)) {
      deps.adopt?.(onDisk);
      if (!known(claim.artifactId)) throw new Error('Could not index a stored record');
      claim = claimNow();
    }
  }
  if (claim.kind !== 'new') {
    const previous = await load(claim.artifactId);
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

/**
 * Every save of a note's result, start to finish, under the video's claim lock: check the note is
 * still the file the run was started for, choose the record, write it, and drop an out-of-date id
 * property, all before another save of the same video may choose. The plugin's job service and the
 * tests run this same code.
 *
 * @param expectedCreated the creation time of the note the run was started for, when known.
 * @param write writes the record; gets the target and the note's creation time.
 * @param dropProperty removes the note's out-of-date id property (only if the note is still
 *   that file).
 */
export async function saveNoteRecord<T extends StoredRecord, S>(
  deps: SaveTargetDeps<T> & {
    locks: ClaimLocks;
    dropProperty?: (path: string, id: string, created: number | undefined) => Promise<void>;
  },
  input: SaveTargetInput<T> & { expectedCreated?: number },
  write: (target: SaveTarget<T>, created: number | undefined) => Promise<S>,
): Promise<S> {
  const release = await deps.locks.acquire(input.sourceHash);
  try {
    const path = input.notePath;
    const { world } = deps.records;
    const created = path ? world.noteCreated(path) : undefined;
    // The note is gone, or another file is at its path now: the result is not this one's.
    const expected = input.expectedCreated;
    if (path && (!world.exists(path) || (expected !== undefined && expected !== created))) {
      throw new NoteChangedError(path);
    }
    const target = await chooseSaveTarget(deps, input);
    const saved = await write(target, created);
    if (path && target.replacedId) {
      // Counted as gone at once, before the metadata cache sees the change.
      deps.records.propertyRemoved(path, target.replacedId);
      await deps.dropProperty?.(path, target.replacedId, created);
    }
    return saved;
  } finally {
    release();
  }
}
