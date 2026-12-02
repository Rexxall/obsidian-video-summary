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
import { ClaimLocks, NoteRecords, chooseSaveTarget, savedFromNote } from '../core/NoteRecords';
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
 *   5. a deleted note's record never changes again.
 */

const VIDEOS = [
  'https://www.youtube.com/watch?v=InvariantA1',
  'https://youtu.be/InvariantB2',
  'https://www.bilibili.com/video/BV1Invariant3',
];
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
  async read(path: string) {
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
      propertyId: (path) => this.notes.get(path)?.property,
      videoLink: (path) => this.notes.get(path)?.video,
      notesNaming: (id) =>
        [...this.notes.entries()].filter(([, note]) => note.property === id).map(([path]) => path),
      recordsAt: (path) => this.links.idsAt(path),
      noteCreated: (path) => this.notes.get(path)?.created,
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

  create(video = this.pick(VIDEOS)): string {
    const path = this.freePath(`${this.pick(FOLDERS)}/Note ${(this.counter += 1)}`);
    this.notes.set(path, { uid: this.nextUid, created: this.nextUid++, video });
    return path;
  }

  async load(id: string) {
    try {
      return await this.store.load(id);
    } catch (error) {
      if (error instanceof ArtifactNotFoundError) return undefined;
      throw error;
    }
  }

  /** A note is processed: the save the job service makes, then the note is written back. */
  async save(
    path: string,
    run: { claimedId?: string; copiedFromId?: string; previous?: VideoKnowledgeArtifact } = {},
    marker = '',
  ) {
    const note = this.notes.get(path);
    if (!note) return;
    const sourceHash = await stableSourceHash({ url: note.video, source_hash: '' });
    const videoId = stableArtifactId(sourceHash);
    const release = await this.locks.acquire(sourceHash);
    try {
      const target = await chooseSaveTarget(
        {
          records: this.records,
          load: (id) => this.load(id),
          occupied: async (id) => this.progress.has(id),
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
        },
        { notePath: path, sourceHash, videoId, ...run },
      );
      const id = target.artifactId;
      if (process.env.VS_INVARIANT_TRACE) {
        console.log('save', path, JSON.stringify(note), id, target.previous ? 'existing' : 'new');
      }
      // The note saving again to its own record whose file went missing keeps its own progress.
      const ownLost = this.expected.get(note.uid) === id && this.lost.has(id);
      this.expectWrite(id, note.uid, target.previous !== undefined, 'save');
      this.loose.delete(note.uid);
      const carried = carriedOver(target.previous, target.forkedFrom);
      const segments = [
        {
          id: 'seg-1',
          start: 1,
          end: 2,
          text: `said in ${note.video}`,
          source: 'speech' as const,
          timing_quality: 'exact' as const,
        },
      ];
      const saved = await this.store.save({
        schema_version: VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION,
        artifact_id: id,
        source: {
          url: note.video,
          note_path: path,
          note_created: note.created,
          source_hash: sourceHash,
        },
        title: path,
        timing_quality: 'exact',
        transcript: `said in ${note.video}${marker}`,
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
      this.expected.set(note.uid, id);
      this.lost.delete(id);
      run.claimedId = id;
      // Writing the note back removes an older id property (when it still names a record).
      if (note.property && note.property === target.replacedId) note.property = undefined;
      if (note.property === id) note.property = undefined;
    } finally {
      release();
    }
  }

  /** A write by note `uid` into record `id`: only its own record, or a fresh one. */
  expectWrite(id: string, uid: number, exists: boolean, what: string) {
    const owner = this.owner.get(id);
    if (exists && owner !== undefined) {
      assert.equal(owner, uid, `${what}: note ${uid} wrote into record ${id} of note ${owner}`);
    }
    assert.ok(!this.frozen.has(id), `${what}: record ${id} of a deleted note was written`);
    this.owner.set(id, uid);
  }

  async rerun(path: string) {
    const note = this.notes.get(path);
    if (!note) return;
    const copiedFromId = this.records.recordIdFor(path) ?? '';
    const copyPath = this.freePath(path.replace(/\.md$/, ''));
    // copyForRerun: same note, without the id property (and course fields).
    this.notes.set(copyPath, { uid: this.nextUid, created: this.nextUid++, video: note.video });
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
    // relinkPersistedNotePath: records follow their note.
    for (const record of await this.store.list()) {
      if (record.source.note_path === from && savedFromNote(record, note.created)) {
        await this.store.save({ ...record, source: { ...record.source, note_path: to } });
      }
    }
  }

  async remove(path: string) {
    const note = this.notes.get(path);
    if (!note || !this.notes.delete(path)) return;
    this.vacated.push(path);
    this.forgetLostOf(note.uid, note.property);
    for (const record of await this.store.list()) {
      if (record.source.note_path !== path || !savedFromNote(record, note.created)) continue;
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
    if (!note.property) this.expected.delete(note.uid);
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
    for (const record of await this.store.list()) {
      // Only its own records: one an earlier note left at this path belongs to that note.
      if (record.source.note_path === path && savedFromNote(record, note.created))
        this.frozen.set(record.artifact_id, this.snapshot(record));
    }
  }

  /** A new note appears at a path another note left. */
  reusePath() {
    const free = this.vacated.filter((path) => !this.notes.has(path));
    if (!free.length) return;
    this.notes.set(this.pick(free), {
      uid: this.nextUid,
      created: this.nextUid++,
      video: this.pick(VIDEOS),
    });
  }

  plainCopy(path: string) {
    const note = this.notes.get(path);
    if (!note) return;
    this.notes.set(this.freePath(path.replace(/\.md$/, '') + ' copy'), {
      uid: this.nextUid,
      created: this.nextUid++,
      video: note.video,
      property: note.property,
    });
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

  async restart() {
    this.links = new NoteArtifactLinks();
    this.links.rebuild(await this.store.list());
    // Lost records are forgotten now: whoever saves that id next makes a new one.
    for (const id of [...this.lost]) this.forgetLost(id);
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
    const videoId = stableArtifactId(await stableSourceHash({ url: video, source_hash: '' }));
    // Where it should go, worked out from what the test itself knows: the note that made the
    // video's record, is still about that video and still reads it; otherwise a new note.
    const ownerUid = this.owner.get(videoId);
    const expectedPath = [...this.notes.entries()].find(
      ([, note]) =>
        note.uid === ownerUid &&
        note.video === video &&
        this.expected.get(note.uid) === videoId &&
        (this.lost.has(videoId) || this.adapter.files.has(`data/artifacts/${videoId}.json`)),
    )?.[0];
    const chosen = this.records.noteFor(videoId);
    const loose = expectedPath && this.loose.has(this.notes.get(expectedPath)!.uid);
    if (chosen !== expectedPath && !(loose && chosen === undefined)) {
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
    this.expected.delete(note.uid);
    // Switched back to a video it made a record of, still saved under this path: that one again.
    for (const [id, uid] of this.owner) {
      const view = this.links.view(id);
      if (uid !== note.uid || this.lost.has(id) || view?.source.note_path !== path) continue;
      if (view.source.url === note.video) this.expected.set(note.uid, id);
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
      if (recorded !== undefined) {
        assert.equal(recorded, note.uid, `${step}: ${path} reads ${id}, made by note ${recorded}`);
      }
    }
    // A note that made a record and still should read it does.
    for (const [path, note] of this.notes) {
      const id = this.expected.get(note.uid);
      if (!id || this.loose.has(note.uid)) continue;
      if (!this.adapter.files.has(`data/artifacts/${id}.json`)) continue;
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
      const roll = world.random();
      const path = anyNote();
      let action: string;
      if (!path || roll < 0.12) {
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
