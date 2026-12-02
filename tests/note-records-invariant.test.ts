import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ListedFiles } from 'obsidian';

import {
  ArtifactNotFoundError,
  ArtifactStore,
  type ArtifactStoreAdapter,
  VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION,
  rebaseHighlightsForSegments,
  stableArtifactId,
  stableSourceHash,
} from '../core/ArtifactStore';
import { NoteArtifactLinks } from '../core/NoteArtifactLinks';
import {
  ClaimLocks,
  NoteChangedError,
  NoteRecords,
  type NoteSource,
  saveNoteRecord,
} from '../core/NoteRecords';
import { carriedOver, forkArtifactId } from '../core/RecordOwnership';
import type { VideoKnowledgeArtifact } from '../types';

/**
 * Random sequences of what people do to video notes (make, process, re-run, rename, move, delete,
 * copy a file, run two notes of one video at once, lose a record file, restart), run through the
 * same code the plugin uses to decide which record a note reads and writes (NoteRecords and
 * chooseSaveTarget, the real store and links table). After every step:
 *   1. no two notes own the same record;
 *   2. the note a record names and the record a note names agree;
 *   3. every read and write of a note goes to a record that note made;
 *   4. a record's highlights were made by its own note, or came with the copy it was made from;
 *   5. a deleted note's record never changes again;
 *   6. a run whose note was replaced or removed before its result was saved writes nothing.
 * Creation times are sometimes missing (records from older versions), sometimes shared (a copy
 * that kept the original's), notes give their video in a property, a list, only in their text, or
 * as a local file; record files may fail to read at start-up, and a save's id-property cleanup
 * reaches the metadata cache late.
 */

/** Scenarios can be switched off one by one (VS_INVARIANT_OFF=body,local,...) to see what each catches. */
const OFF = new Set((process.env.VS_INVARIANT_OFF || '').split(',').filter(Boolean));
const on = (feature: string) => !OFF.has(feature);
const VIDEOS = [
  'https://www.youtube.com/watch?v=InvariantA1',
  'https://youtu.be/InvariantB2',
  'https://www.bilibili.com/video/BV1Invariant3',
  'local:Lecture 04.mp4',
].filter((video) => on('local') || !video.startsWith('local:'));
const sourceOf = (video: string): NoteSource =>
  video.startsWith('local:') ? { local_file: video.slice(6) } : { url: video };
const FOLDERS = ['Inbox', 'Notes', 'Archive/2026'];

class MemoryAdapter implements ArtifactStoreAdapter {
  readonly files = new Map<string, string>();
  readonly folders = new Set<string>();
  async exists(path: string) {
    return this.files.has(path) || this.folders.has(path);
  }
  async list(path: string): Promise<ListedFiles> {
    const prefix = `${path.replace(/\/$/, '')}/`;
    return {
      files: [...this.files.keys()].filter(
        (file) => file.startsWith(prefix) && !file.slice(prefix.length).includes('/'),
      ),
      folders: [],
    };
  }
  /** Record files whose next read fails (a sync tool holding them, a disk error). */
  readonly failing = new Set<string>();
  async read(path: string) {
    if (this.failing.delete(path)) throw new Error(`EIO: ${path}`);
    const value = this.files.get(path);
    if (value === undefined) throw new Error(`Missing file: ${path}`);
    return value;
  }
  async write(path: string, data: string) {
    this.files.set(path, data);
  }
  async mkdir(path: string) {
    this.folders.add(path);
  }
  async remove(path: string) {
    this.files.delete(path);
  }
  async rename(path: string, newPath: string) {
    const value = await this.read(path);
    this.files.set(newPath, value);
    this.files.delete(path);
  }
  async process(path: string, fn: (data: string) => string) {
    const next = fn(await this.read(path));
    this.files.set(path, next);
    return next;
  }
}

function prng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

interface Note {
  uid: number;
  video: string;
  /** When the file was made (ctime): a rename keeps it, a new file at the path does not. */
  created: number;
  /** `video_artifact_id`, as older versions wrote it (and plain copies keep). */
  property?: string;
  /** Where the note gives its video: a property, or only a link in its text (not read here). */
  linkInBody?: boolean;
}

class World {
  readonly adapter = new MemoryAdapter();
  links = new NoteArtifactLinks();
  readonly store: ArtifactStore;
  readonly notes = new Map<string, Note>();
  readonly records: NoteRecords;
  readonly locks = new ClaimLocks();
  readonly progress = new Map<string, number>();
  private nextUid = 1;
  private tick = 0;
  private counter = 0;
  readonly log: string[] = [];

  // What should be true, kept beside the code under test.
  readonly owner = new Map<string, number>();
  readonly allowedTokens = new Map<string, Set<string>>();
  readonly frozen = new Map<string, string>();
  /** The record each note made and should still read (until something takes that away by design). */
  readonly expected = new Map<number, string>();
  /** Paths notes left behind (deleted or moved), where another note may appear. */
  readonly vacated: string[] = [];
  /** Records whose files went missing; the plugin still knows them until it restarts. */
  readonly lost = new Set<string>();
  /** Notes renamed while the plugin was off, tied to their record only by the id property. */
  readonly loose = new Set<number>();
  /** Notes whose text the plugin has seen change since the last start-up. */
  readonly textSeen = new Set<number>();
  /** Records whose files could not be read at the last start-up. */
  readonly unread = new Set<string>();
  /** Each note's creation time, kept after it is gone (a copy may share it). */
  readonly createdOf = new Map<number, number>();
  /** Id properties a save removed, which reach the note (the metadata cache) one step later. */
  private lateRemovals: Array<() => void> = [];

  constructor(readonly random: () => number) {
    this.store = new ArtifactStore(this.adapter, 'data/artifacts', {
      // A clock that moves, as the real one does, so "newest" means something.
      now: () => new Date(Date.UTC(2026, 11, 2) + (this.tick += 1000)),
      onSaved: (saved) => this.links.record(saved),
    });
    this.records = new NoteRecords({
      record: (id) => this.links.view(id),
      linkedId: (path) => this.links.get(path)?.artifactId,
      linkedPath: (id) => this.links.pathFor(id),
      recordIds: () => this.links.ids(),
      propertyId: (path) => this.notes.get(path)?.property,
      noteSource: (path) => {
        const note = this.notes.get(path);
        // A link only in the text is seen once the note changes in this session (the metadata
        // cache reports the edit); after a restart, not until it changes again.
        return note && (!note.linkInBody || this.textSeen.has(note.uid))
          ? sourceOf(note.video)
          : undefined;
      },
      notesNaming: (id) =>
        [...this.notes.entries()].filter(([, note]) => note.property === id).map(([path]) => path),
      recordsAt: (path) => this.links.idsAt(path),
      noteCreated: (path) => this.notes.get(path)?.created,
      notesCreatedAt: (created) =>
        [...this.notes.values()].filter((note) => note.created === created).length,
      exists: (path) => this.notes.has(path),
    });
    this.links.settle();
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.random() * items.length)]!;
  }

  freePath(base: string): string {
    let path = `${base}.md`;
    for (let n = 1; this.notes.has(path); n += 1) path = `${base} (${n}).md`;
    return path;
  }

  /** A new note file (its own creation time, unless `created` is given: a copy that kept it). */
  addNote(path: string, note: Omit<Note, 'uid' | 'created'>, created?: number): Note {
    const uid = this.nextUid++;
    const made = { ...note, uid, created: created ?? uid };
    this.notes.set(path, made);
    this.createdOf.set(uid, made.created);
    return made;
  }

  create(video = this.pick(VIDEOS)): string {
    const path = this.freePath(`${this.pick(FOLDERS)}/Note ${(this.counter += 1)}`);
    this.addNote(path, { video, linkInBody: this.random() < 0.15 && on('body') });
    return path;
  }

  /** Two notes created at the same time: one may be taken for the other. */
  sameLineage(a: number, b: number): boolean {
    return a === b || this.createdOf.get(a) === this.createdOf.get(b);
  }

  /** Whether a note can be told apart from every other note by its creation time. */
  sharesTime(note: Note): boolean {
    return [...this.notes.values()].some(
      (other) => other !== note && other.created === note.created,
    );
  }

  /**
   * Whether a note may have lost sight of its record by design: the plugin could not read the
   * record at start-up (until a save finds it again), or the note cannot be told apart by its
   * creation time (none on the record, or a copy kept it) and does not name its video where the
   * plugin reads it. Such a note can be reconnected by hand.
   */
  mayLose(note: Note, id: string): boolean {
    const view = this.links.view(id);
    if (!view) return true;
    const told = view.source.note_created !== undefined && !this.sharesTime(note);
    const unseen = !!note.linkInBody && !this.textSeen.has(note.uid);
    if (!told && unseen) return true;
    // A note giving its video only in its text, with records of more than one video at its path:
    // after a restart the plugin cannot tell which video the text names now (it takes the newest).
    if (!unseen) return false;
    const mine = [...this.owner].filter(
      ([other, uid]) =>
        uid === note.uid && this.links.view(other)?.source.note_path === view.source.note_path,
    );
    return new Set(mine.map(([other]) => this.links.view(other)?.source.source_hash)).size > 1;
  }

  /** The metadata cache catches up with id properties saves removed. */
  catchUp() {
    for (const removal of this.lateRemovals.splice(0)) removal();
  }

  async load(id: string) {
    try {
      return await this.store.load(id);
    } catch (error) {
      if (error instanceof ArtifactNotFoundError) return undefined;
      throw error;
    }
  }

  /**
   * A note is processed: the save the job service makes, then the note is written back.
   * `expectedCreated` is the creation time of the note the run was started for (a queued run).
   * `olderVersion` saves as versions before creation times were kept did.
   */
  async save(
    path: string,
    run: { claimedId?: string; copiedFromId?: string; previous?: VideoKnowledgeArtifact } = {},
    marker = '',
    options: { expectedCreated?: number; olderVersion?: boolean } = {},
  ) {
    const note = this.notes.get(path);
    if (!note && options.expectedCreated === undefined) return;
    const video = note?.video ?? VIDEOS[0]!;
    const sourceHash = await stableSourceHash({ ...sourceOf(video), source_hash: '' });
    const videoId = stableArtifactId(sourceHash);
    await saveNoteRecord(
      {
        records: this.records,
        locks: this.locks,
        load: (id) => this.load(id),
        occupied: async (id) => this.progress.has(id),
        adopt: (record) => this.links.adopt(record),
        recoverUnread: async () => {
          for (const id of [...this.unread]) {
            const record = await this.load(id);
            if (record) this.links.adopt(record);
            this.unread.delete(id);
          }
        },
        freeId: async (base) => {
          for (;;) {
            const id = forkArtifactId(base, () =>
              Math.floor(this.random() * 2 ** 32)
                .toString(16)
                .padStart(8, '0'),
            );
            if (!(await this.load(id)) && !this.progress.has(id)) return id;
          }
        },
        dropProperty: async (notePath, id, created) => {
          // Written to the file now, seen by the metadata cache a step later.
          await Promise.resolve();
          const owner = this.notes.get(notePath);
          if (!owner || owner.created !== created) return;
          const removal = () => {
            if (owner.property === id) owner.property = undefined;
          };
          if (on('lag')) this.lateRemovals.push(removal);
          else removal();
        },
      },
      { notePath: path, sourceHash, videoId, expectedCreated: options.expectedCreated, ...run },
      async (target, created) => {
        const writer = this.notes.get(path);
        if (!writer) assert.fail(`a run saved for ${path}, which is gone`);
        const id = target.artifactId;
        if (process.env.VS_INVARIANT_TRACE) {
          console.log(
            'save',
            path,
            JSON.stringify(writer),
            id,
            target.previous ? 'existing' : 'new',
          );
        }
        // The note saving again to its own record whose file went missing keeps its own progress.
        const maker = this.owner.get(id);
        const ownLost =
          this.lost.has(id) &&
          (this.expected.get(writer.uid) === id ||
            (maker !== undefined && this.inherits(writer.uid, maker, id)));
        this.expectWrite(id, writer.uid, target.previous !== undefined, 'save');
        this.loose.delete(writer.uid);
        const carried = carriedOver(target.previous, target.forkedFrom);
        const segments = [
          {
            id: 'seg-1',
            start: 1,
            end: 2,
            text: `said in ${video}`,
            source: 'speech' as const,
            timing_quality: 'exact' as const,
          },
        ];
        const saved = await this.store.save({
          schema_version: VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION,
          artifact_id: id,
          source: {
            ...sourceOf(video),
            note_path: path,
            note_created: options.olderVersion ? undefined : created,
            source_hash: sourceHash,
          },
          title: path,
          timing_quality: 'exact',
          transcript: `said in ${video}${marker}`,
          segments,
          claims: [],
          visual_evidence: [],
          related_notes: carried.relatedNotes,
          highlights: rebaseHighlightsForSegments(
            carried.highlights,
            carried.highlightSegments,
            segments,
          ),
          course_ids: [],
          provenance: {
            schema_version: VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION,
            source_hash: sourceHash,
          },
          created_at: carried.createdAt || '2026-12-02T00:00:00.000Z',
          updated_at: '2026-12-02T00:00:00.000Z',
        } as VideoKnowledgeArtifact);
        if (!target.previous) {
          // A new record: it may start only with the highlights of the note it was copied from.
          const inherited = new Set(
            (target.forkedFrom?.highlights ?? []).map((highlight) => highlight.id),
          );
          for (const highlight of saved.highlights) {
            assert.ok(
              inherited.has(highlight.id),
              `new record ${id} for ${path} started with ${highlight.id}, not from its copy origin`,
            );
          }
          this.allowedTokens.set(id, inherited);
          // A new record starts with no study progress (not that of a lost record with its id).
          if (!ownLost) {
            assert.ok(!this.progress.has(id), `new record ${id} for ${path} has old progress`);
          }
        }
        this.expected.set(writer.uid, id);
        this.lost.delete(id);
        run.claimedId = id;
        if (writer.property === id) writer.property = undefined;
      },
    );
  }

  /** A run queued for a note, which is replaced or moved away before the run saves. */
  async queuedRunOnReplacedNote(path: string) {
    const note = this.notes.get(path);
    if (!note) return;
    const expectedCreated = note.created;
    const before = await this.storeSnapshot();
    if (this.random() < 0.5) {
      // Moved away while the run waited (the run still knows the old path).
      this.offlineRename(path, this.freePath(path.replace(/\.md$/, ' elsewhere')));
      await this.restart();
    } else {
      await this.offlineDelete(path);
      await this.restart();
    }
    // Another note of the same video takes the path, sometimes saving first.
    if (this.random() < 0.7) {
      this.addNote(path, { video: note.video });
      if (this.random() < 0.5) await this.save(path);
    }
    const middle = await this.storeSnapshot();
    try {
      await this.save(path, {}, ' queued', { expectedCreated });
      assert.fail(`queued run for ${path} saved into the note now there`);
    } catch (error) {
      if (!(error instanceof NoteChangedError)) throw error;
    }
    assert.equal(await this.storeSnapshot(), middle, `queued run for ${path} changed a record`);
    void before;
  }

  async storeSnapshot(): Promise<string> {
    return JSON.stringify(
      [...this.adapter.files.entries()].filter(([file]) => file.startsWith('data/artifacts/')),
    );
  }

  /** A write by note `uid` into record `id`: only its own record, or a fresh one. */
  expectWrite(id: string, uid: number, exists: boolean, what: string) {
    const owner = this.owner.get(id);
    if (exists && owner !== undefined && !this.inherits(uid, owner, id)) {
      assert.equal(owner, uid, `${what}: note ${uid} wrote into record ${id} of note ${owner}`);
    }
    assert.ok(!this.frozen.has(id), `${what}: record ${id} of a deleted note was written`);
    this.owner.set(id, uid);
  }

  /**
   * A note that kept another's creation time (a copy made by a tool that keeps it) may be taken for
   * that note once it is gone: the two cannot be told apart.
   */
  inherits(uid: number, owner: number, id: string): boolean {
    const ownerNote = [...this.notes.values()].find((note) => note.uid === owner);
    const view0 = this.links.view(id);
    // Same creation time and the maker gone, or no longer at the record's path: indistinguishable.
    if (
      this.sameLineage(uid, owner) &&
      (!ownerNote || this.notes.get(view0?.source.note_path ?? '') !== ownerNote)
    )
      return true;
    // A record saved before creation times were kept, whose note never named its video where the
    // plugin reads it: the first note at its path that does name the video takes it (by design).
    const view = this.links.view(id);
    if (!view || view.source.note_created !== undefined) return false;
    if (!ownerNote || this.mayLose(ownerNote, id)) return true;
    // Or whose note has left its path while it still had no time to be told apart by.
    return this.notes.get(view.source.note_path ?? '') !== ownerNote;
  }

  async rerun(path: string) {
    const note = this.notes.get(path);
    if (!note) return;
    const copiedFromId = this.records.recordIdFor(path) ?? '';
    const copyPath = this.freePath(path.replace(/\.md$/, ''));
    // copyForRerun: same note, without the id property (and course fields).
    this.addNote(copyPath, { video: note.video, linkInBody: note.linkInBody });
    const run = { copiedFromId };
    await this.save(copyPath, run);
    // Sometimes the run saves again under a new name (auto-rename) before anything else.
    if (this.random() < 0.3) {
      const renamed = this.freePath(`${this.pick(FOLDERS)}/Titled ${(this.counter += 1)}`);
      await this.rename(copyPath, renamed);
      await this.save(renamed, run);
    }
  }

  async rename(from: string, to: string) {
    const note = this.notes.get(from);
    if (!note) return;
    this.notes.delete(from);
    this.notes.set(to, note);
    this.forgetLostOf(note.uid, note.property);
    // relinkPersistedNotePath: records follow their note (oldest first, as the plugin does).
    const listed = (await this.store.list()).reverse();
    const moving = new Set(
      listed
        .filter((record) => this.records.followsFile(record, from, note.created, to))
        .map((record) => record.artifact_id),
    );
    for (const record of listed) {
      if (process.env.VS_INVARIANT_TRACE && record.source.note_path === from)
        console.log(
          'rename',
          from,
          to,
          JSON.stringify(note),
          record.artifact_id,
          JSON.stringify(record.source),
          this.records.evidence(to, record),
          [...this.notes.values()].filter((n) => n.created === note.created).length,
        );
      if (moving.has(record.artifact_id)) {
        const created = this.records.creationOnMove(record, note.created);
        if (record.source.note_created === undefined && created !== undefined) {
          this.handOver(record.artifact_id, note);
        }
        await this.store.save({
          ...record,
          source: { ...record.source, note_path: to, note_created: created },
        });
      }
    }
    // A record that could not tell this was its note (see mayLose) stays where it was.
    const id = this.expected.get(note.uid);
    const view = id ? this.links.view(id) : undefined;
    if (id && view && !this.lost.has(id) && view.source.note_path !== to)
      this.expected.delete(note.uid);
  }

  async remove(path: string) {
    const note = this.notes.get(path);
    if (!note || !this.notes.delete(path)) return;
    this.vacated.push(path);
    this.forgetLostOf(note.uid, note.property);
    for (const record of await this.store.list()) {
      if (!this.records.followsFile(record, path, note.created)) continue;
      const kept = await this.store.save({
        ...record,
        source: { ...record.source, note_path: undefined, note_removed_at: '2026-12-02T00:00:00Z' },
      });
      this.frozen.set(kept.artifact_id, this.snapshot(kept));
    }
  }

  /** Renamed or moved while the plugin was off: the records do not follow. */
  offlineRename(from: string, to: string) {
    const note = this.notes.get(from);
    if (!note) return;
    this.notes.delete(from);
    this.notes.set(to, note);
    this.vacated.push(from);
    // Only the id property can lead the note back to its record, and only when it names that
    // record and no other note names it too. Otherwise, by design, the note starts a new record
    // next time and the old one is kept.
    if (!note.property || this.sharesTime(note)) this.expected.delete(note.uid);
    // With the property, whether it finds its record depends on what the property and other
    // notes say later (plain copies naming the same record, the property edited): both answers
    // are allowed, as long as the note reads only records it made.
    else this.loose.add(note.uid);
  }

  /** Deleted while the plugin was off: its record is not marked, and must still stay as it is. */
  async offlineDelete(path: string) {
    const note = this.notes.get(path);
    if (!note || !this.notes.delete(path)) return;
    this.vacated.push(path);
    // A note that kept this one's creation time cannot be told apart from it: it may carry on.
    const twin = this.sharesTime(note);
    for (const record of await this.store.list()) {
      // Only its own records: one an earlier note left at this path belongs to that note.
      if (twin || record.source.note_path !== path) continue;
      // A record without a time whose note never named its video may be taken by the next note
      // at the path that does (see inherits).
      const untimed = record.source.note_created === undefined;
      if (untimed ? !note.linkInBody : record.source.note_created === note.created)
        this.frozen.set(record.artifact_id, this.snapshot(record));
    }
  }

  /** A new note appears at a path another note left. */
  reusePath() {
    const free = this.vacated.filter((path) => !this.notes.has(path));
    if (!free.length) return;
    this.addNote(this.pick(free), { video: this.pick(VIDEOS) });
  }

  plainCopy(path: string) {
    const note = this.notes.get(path);
    if (!note) return;
    // Sometimes the copying tool keeps the original's creation time.
    this.addNote(
      this.freePath(path.replace(/\.md$/, '') + ' copy'),
      { video: note.video, property: note.property, linkInBody: note.linkInBody },
      this.random() < 0.15 && on('sharedtime') ? note.created : undefined,
    );
  }

  /** An older version wrote the record id into the note. */
  legacyize(path: string) {
    const note = this.notes.get(path);
    const id = this.records.recordIdFor(path);
    if (note && id) note.property = id;
  }

  async highlight(path: string) {
    const note = this.notes.get(path);
    const id = this.records.recordIdFor(path);
    if (!note || !id || !(await this.load(id))) return;
    this.expectWrite(id, note.uid, true, 'highlight');
    const token = `h-${note.uid}-${(this.counter += 1)}`;
    await this.store.updateHighlights(id, (highlights) => [
      ...highlights,
      { id: token, segment_id: 'seg-1', created_at: '2026-12-02T00:00:00.000Z' },
    ]);
    this.allowedTokens.get(id)?.add(token);
  }

  async answer(path: string) {
    const note = this.notes.get(path);
    const id = this.records.recordIdFor(path);
    if (!note || !id || !(await this.load(id))) return;
    this.expectWrite(id, note.uid, true, 'answer');
    this.progress.set(id, (this.progress.get(id) ?? 0) + 1);
  }

  async loseRecord(path: string) {
    const id = this.records.recordIdFor(path);
    if (!id) return;
    // The record file goes missing (synced away, deleted by hand).
    for (const file of [...this.adapter.files.keys()]) {
      if (file.startsWith(`data/artifacts/${id}.`)) await this.adapter.remove(file);
    }
    // Until a restart the plugin still knows the record, and its note may save it again.
    this.lost.add(id);
    this.allowedTokens.set(id, new Set());
    this.frozen.delete(id);
  }

  async restart(unreadable = false) {
    this.textSeen.clear();
    this.links = new NoteArtifactLinks();
    const records = await this.store.list();
    // A record whose file could not be read at start-up is missing from what the plugin knows.
    const skipped = unreadable && records.length ? this.pick(records).artifact_id : undefined;
    this.unread.clear();
    if (skipped) this.unread.add(skipped);
    this.links.rebuild(records.filter((record) => record.artifact_id !== skipped));
    // Records saved before creation times were kept get their note's, when it can be told.
    for (const record of records) {
      const created = this.records.creationToStamp(record.artifact_id);
      if (created === undefined) continue;
      if (process.env.VS_INVARIANT_TRACE)
        console.log('stamp', record.artifact_id, JSON.stringify(record.source), created);
      const holder = this.notes.get(record.source.note_path!);
      if (holder) this.handOver(record.artifact_id, holder);
      const stamped = await this.store.save({
        ...record,
        source: { ...record.source, note_created: created },
      });
      if (this.frozen.has(stamped.artifact_id)) {
        this.frozen.set(stamped.artifact_id, this.snapshot(stamped));
      }
    }
    // Lost records are forgotten now: whoever saves that id next makes a new one.
    for (const id of [...this.lost]) this.forgetLost(id);
  }

  /**
   * A record without a time gets the time of `holder`, the note now reading it: when that is not
   * the note that made it (allowed only as `inherits` says), the record is that note's from now on.
   * Called before the stamp is saved.
   */
  handOver(id: string, holder: Note) {
    const maker = this.owner.get(id);
    if (maker === undefined || maker === holder.uid) return;
    assert.ok(
      this.inherits(holder.uid, maker, id),
      `${id} of note ${maker} stamped for note ${holder.uid}`,
    );
    if (this.expected.get(maker) === id) this.expected.delete(maker);
    this.owner.set(id, holder.uid);
    this.expected.set(holder.uid, id);
  }

  /** A lost record is no one's any more: its note saves to a new one. */
  private forgetLost(id: string) {
    const owner = this.owner.get(id);
    if (owner !== undefined && this.expected.get(owner) === id) this.expected.delete(owner);
    this.owner.delete(id);
    this.lost.delete(id);
  }

  /**
   * A note whose record file is lost is renamed or deleted: the rename finds no record to move,
   * so the plugin no longer ties the lost record to the note (as after a restart).
   */
  private forgetLostOf(uid: number, property?: string) {
    for (const id of [...this.lost]) {
      if (this.owner.get(id) !== uid) continue;
      // Its id property can still lead it back, depending on what other notes say.
      if (property === id) this.loose.add(uid);
      else this.forgetLost(id);
    }
  }

  async importJson(video = this.pick(VIDEOS)) {
    const videoId = stableArtifactId(
      await stableSourceHash({ ...sourceOf(video), source_hash: '' }),
    );
    // Where it should go, worked out from what the test itself knows: the note that made the
    // video's record, is still about that video and still reads it; otherwise a new note.
    const ownerUid = this.owner.get(videoId);
    const expectedPath = [...this.notes.entries()].find(
      ([, note]) =>
        note.uid === ownerUid &&
        note.video === video &&
        this.expected.get(note.uid) === videoId &&
        !this.mayLose(note, videoId) &&
        (this.lost.has(videoId) || this.adapter.files.has(`data/artifacts/${videoId}.json`)),
    )?.[0];
    const owned = this.records.noteFor(videoId);
    const chosen = this.records.noteForVideo(videoId);
    // No note owns the video's record: the import goes to the one note owning a record of this
    // video (one it made, of that video), or to a new note when there is none or several.
    if (owned === undefined && chosen !== undefined) {
      const note = this.notes.get(chosen)!;
      const id = this.records.recordIdFor(chosen)!;
      const maker = this.owner.get(id);
      assert.ok(
        maker === undefined || maker === note.uid || this.inherits(note.uid, maker, id),
        `import of ${video} went to ${chosen}, which reads ${id} of note ${maker}`,
      );
      assert.ok(
        note.video === video || note.linkInBody,
        `import of ${video} went to ${chosen}, a note of ${note.video}`,
      );
    }
    const loose = expectedPath && this.loose.has(this.notes.get(expectedPath)!.uid);
    // A note that made the record and has since changed the link in its text only (which the
    // plugin does not read after a restart) still counts as the record's note.
    const chosenNote = owned ? this.notes.get(owned) : undefined;
    const unseenSwitch =
      !expectedPath &&
      !!chosenNote &&
      ownerUid !== undefined &&
      ((chosenNote.uid === ownerUid && (chosenNote.linkInBody || chosenNote.video === video)) ||
        (chosenNote.uid !== ownerUid && this.inherits(chosenNote.uid, ownerUid, videoId)));
    const fallback = owned === undefined && chosen !== undefined && !expectedPath;
    if (owned !== expectedPath && !(loose && owned === undefined) && !unseenSwitch && !fallback) {
      const record = await this.store.load(videoId).catch(() => undefined);
      const notes = [...this.notes.entries()].map(
        ([path, note]) => `${path} ${JSON.stringify(note)}`,
      );
      assert.fail(
        `import of ${video} went to ${chosen}, not ${expectedPath}\nrecord ${JSON.stringify(record?.source)}\nlinked ${this.links.pathFor(videoId)}\n${notes.join('\n')}`,
      );
    }
    const target = chosen ?? this.create(video);
    const marker = ` import-${(this.counter += 1)}`;
    await this.save(target, {}, marker);
    for (const record of await this.store.list()) {
      if (!record.transcript?.includes(marker)) continue;
      assert.equal(
        record.source.note_path,
        target,
        `import text reached ${record.source.note_path}`,
      );
    }
  }

  /** The note's link is changed to another video. */
  switchLink(path: string) {
    const note = this.notes.get(path);
    if (!note) return;
    note.video = this.pick(VIDEOS.filter((video) => video !== note.video));
    this.textSeen.add(note.uid);
    this.expected.delete(note.uid);
    // Switched back to a video it made a record of, still saved under this path: that one again.
    for (const [id, uid] of this.owner) {
      const view = this.links.view(id);
      if (uid !== note.uid || this.lost.has(id) || view?.source.note_path !== path) continue;
      const same = sourceOf(note.video);
      if (view.source.url === same.url && view.source.local_file === same.local_file)
        this.expected.set(note.uid, id);
    }
  }

  /** "Re-process from the saved inputs": read a record's inputs, then save as usual. */
  async reprocessFromInputs(path: string) {
    const id = this.records.inputRecordFor(path);
    const previous = id ? await this.load(id) : undefined;
    if (previous) await this.save(path, { previous });
  }

  /** A note whose id property names a record that is not in the store. */
  strayProperty(path: string) {
    const note = this.notes.get(path);
    if (!note) return;
    note.property = `vka-${'0'.repeat(31)}${(this.counter += 1) % 10}`;
  }

  /** The person reconnects a note the plugin lost (renamed while it was off) to its record. */
  async reconnect(path: string) {
    const note = this.notes.get(path);
    if (!note) return;
    const candidates = this.records.reconnectable(path);
    for (const id of candidates) {
      assert.ok(!this.records.noteFor(id), `reconnect offered ${id}, which ${path} cannot take`);
    }
    // A person picks the record this note made (never another live note's).
    const own = candidates.filter((id) => this.owner.get(id) === note.uid && !this.frozen.has(id));
    if (!own.length) return;
    const id = this.pick(own);
    const record = await this.load(id);
    if (!record) return;
    await this.store.save({
      ...record,
      source: {
        ...record.source,
        note_path: path,
        note_created: note.created,
        note_removed_at: undefined,
      },
    });
    this.expected.set(note.uid, id);
    this.loose.delete(note.uid);
  }

  /** The next read of one record file fails. */
  flakyRead() {
    const files = [...this.adapter.files.keys()].filter((file) =>
      file.startsWith('data/artifacts/'),
    );
    if (files.length) this.adapter.failing.add(this.pick(files));
  }

  snapshot(record: VideoKnowledgeArtifact) {
    return JSON.stringify({
      note: record.source.note_path ?? null,
      highlights: record.highlights,
      transcript: record.transcript,
      progress: this.progress.get(record.artifact_id) ?? 0,
    });
  }

  async check(step: string) {
    const owners = new Map<string, string>();
    for (const [path, note] of this.notes) {
      const id = this.records.recordIdFor(path);
      if (!id) continue;
      const other = owners.get(id);
      assert.ok(!other, `${step}: ${path} and ${other} both own ${id}`);
      owners.set(id, path);
      assert.equal(this.records.noteFor(id), path, `${step}: ${id} does not point back to ${path}`);
      const recorded = this.owner.get(id);
      if (recorded !== undefined && !this.inherits(note.uid, recorded, id)) {
        assert.equal(
          recorded,
          note.uid,
          `${step}: ${path} ${JSON.stringify(note)} reads ${id} ${JSON.stringify(this.links.view(id)?.source)}, made by note ${recorded}`,
        );
      }
    }
    // A note that made a record and still should read it does.
    for (const [path, note] of this.notes) {
      const id = this.expected.get(note.uid);
      if (!id || this.loose.has(note.uid)) continue;
      if (!this.adapter.files.has(`data/artifacts/${id}.json`)) continue;
      if (this.mayLose(note, id)) continue;
      assert.equal(
        this.records.recordIdFor(path),
        id,
        `${step}: ${path} no longer reads its ${id}`,
      );
    }
    for (const record of await this.store.list()) {
      const allowed = this.allowedTokens.get(record.artifact_id);
      if (allowed) {
        for (const highlight of record.highlights) {
          assert.ok(
            allowed.has(highlight.id),
            `${step}: ${record.artifact_id} holds ${highlight.id}, not its own`,
          );
        }
      }
    }
    // A deleted note's record stays, exactly as it was (only an explicit loss removes it).
    for (const [id, frozen] of this.frozen) {
      const record = await this.load(id);
      assert.ok(record, `${step}: deleted note's ${id} disappeared`);
      assert.equal(this.snapshot(record), frozen, `${step}: deleted note's ${id} changed`);
    }
  }
}

async function runSeed(seed: number, steps: number): Promise<void> {
  const world = new World(prng(seed));
  const anyNote = () => (world.notes.size ? world.pick([...world.notes.keys()]) : undefined);
  for (let step = 0; step < steps; step += 1) {
    try {
      world.catchUp();
      const roll = world.random();
      const path = anyNote();
      let action: string;
      const special = world.random();
      if (path && special < 0.03 && on('queued')) {
        action = 'queued run, note replaced';
        await world.queuedRunOnReplacedNote(path);
      } else if (path && special < 0.06 && on('older')) {
        action = 'save as an older version, then upgrade';
        await world.save(path, {}, '', { olderVersion: true });
        await world.restart();
      } else if (special < 0.08 && on('unreadable')) {
        action = 'restart, one record unreadable';
        await world.restart(true);
      } else if (path && special < 0.11 && on('flaky')) {
        action = 'save, one record read fails';
        world.flakyRead();
        const before = await world.storeSnapshot();
        try {
          await world.save(path);
        } catch (error) {
          if (!/EIO/.test((error as Error).message)) throw error;
          assert.equal(await world.storeSnapshot(), before, 'a failed read still wrote');
        }
        world.adapter.failing.clear();
      } else if (path && special < 0.14 && on('reconnect')) {
        action = 'reconnect';
        await world.reconnect(path);
      } else if (!path || roll < 0.12) {
        action = 'create+save';
        await world.save(world.create());
      } else if (roll < 0.22) {
        action = 'save';
        await world.save(path);
      } else if (roll < 0.34) {
        action = 'rerun';
        await world.rerun(path);
      } else if (roll < 0.42) {
        action = 'rename';
        await world.rename(path, world.freePath(path.replace(/\.md$/, ' renamed')));
      } else if (roll < 0.48) {
        action = 'move';
        await world.rename(
          path,
          world.freePath(`${world.pick(FOLDERS)}/${path.split('/').pop()!.replace(/\.md$/, '')}`),
        );
      } else if (roll < 0.55) {
        action = 'delete';
        await world.remove(path);
      } else if (roll < 0.62) {
        action = 'plain copy';
        world.plainCopy(path);
      } else if (roll < 0.67) {
        action = 'legacy property';
        world.legacyize(path);
      } else if (roll < 0.74) {
        action = 'batch pair';
        const video = world.pick(VIDEOS);
        const first = world.create(video);
        const second = world.create(video);
        await Promise.all([world.save(first), world.save(second)]);
      } else if (roll < 0.8) {
        action = 'highlight';
        await world.highlight(path);
      } else if (roll < 0.86) {
        action = 'answer';
        await world.answer(path);
      } else if (roll < 0.89) {
        action = 'lose record';
        await world.loseRecord(path);
      } else if (roll < 0.92) {
        action = 'restart';
        await world.restart();
      } else if (roll < 0.96) {
        action = 'import';
        await world.importJson();
      } else if (roll < 0.97) {
        action = 'switch link';
        world.switchLink(path);
      } else if (roll < 0.99) {
        action = 'reprocess from inputs';
        await world.reprocessFromInputs(path);
      } else if (roll < 0.995) {
        action = 'stray property';
        world.strayProperty(path);
      } else {
        action = 'reuse path';
        world.reusePath();
      }
      // Things done while the plugin was off, then a restart (decided apart from the roll above).
      const offline = world.random();
      if (path && world.notes.has(path) && offline < 0.04) {
        world.log.push(`  offline rename ${path}`);
        world.offlineRename(path, world.freePath(path.replace(/\.md$/, ' moved')));
        await world.restart();
      } else if (path && world.notes.has(path) && offline < 0.07) {
        world.log.push(`  offline delete ${path}`);
        await world.offlineDelete(path);
        await world.restart();
      } else if (offline < 0.12) {
        world.log.push('  reuse path');
        world.reusePath();
      }
      world.log.push(`${step} ${action} ${path ?? ''}`);
      await world.check(`seed ${seed} step ${step} (${action})`);
    } catch (error) {
      throw new Error(
        `seed ${seed} step ${step}: ${(error as Error).message}\nsteps:\n${world.log.join('\n')}`,
      );
    }
  }
}

const SEEDS = Number(process.env.VS_INVARIANT_SEEDS || 200);
const STEPS = Number(process.env.VS_INVARIANT_STEPS || 40);

void test(`every note reads and writes only its own record (${SEEDS} random sequences)`, async () => {
  const first = Number(process.env.VS_INVARIANT_FIRST || 1);
  for (let seed = first; seed < first + SEEDS; seed += 1) await runSeed(seed, STEPS);
});
