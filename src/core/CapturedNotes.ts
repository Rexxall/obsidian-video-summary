import { canonicalSourceIdentity } from './ArtifactStore';
import { noteSourceFrom } from './NoteSource';
import { readJsonGuarded, writeJsonChecked, type FileAdapter } from './SafeFiles';

/** The note a captured video went into. */
export interface CapturedNote {
  path: string;
  identity: string;
  /** The note file's creation time, to tell it from another note later put at the same path. */
  created?: number;
}

interface CapturedNotesFile {
  version: 1;
  notes: Record<string, CapturedNote>;
}

type Adapter = FileAdapter & { mkdir(path: string): Promise<void> };

/**
 * Which note each captured video went into, by the hash of the video's source. Notes used to carry
 * this themselves (video_source_hash, video_source_identity); new ones do not, so it lives in the
 * plugin's data folder. It is only the quick way to the note: a video missing here is still found
 * by its note's link, so losing the file, or opening the vault on another device, makes no
 * duplicate.
 */
export class CapturedNotes {
  private notes = new Map<string, CapturedNote>();
  private loading: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();
  /** The file could be neither read nor set aside: leave it as it is. */
  private writeBlocked = false;

  constructor(
    private readonly adapter: Adapter,
    private readonly path: string,
  ) {}

  /** Read on first use, not at start-up. */
  private ready(): Promise<void> {
    return (this.loading ??= this.load());
  }

  private async load(): Promise<void> {
    const read = await readJsonGuarded(this.adapter, this.path);
    if (read.state === 'unreadable') this.writeBlocked = !read.backup;
    if (read.state !== 'ok') return;
    const stored = (read.value as Partial<CapturedNotesFile> | null)?.notes;
    if (!stored || typeof stored !== 'object') return;
    for (const [hash, note] of Object.entries(stored)) {
      if (typeof note?.path !== 'string' || typeof note.identity !== 'string') continue;
      this.notes.set(hash, {
        path: note.path,
        identity: note.identity,
        created: typeof note.created === 'number' ? note.created : undefined,
      });
    }
  }

  async get(hash: string): Promise<CapturedNote | undefined> {
    await this.ready();
    return this.notes.get(hash);
  }

  async set(hash: string, note: CapturedNote): Promise<void> {
    await this.ready();
    const known = this.notes.get(hash);
    if (
      known?.path === note.path &&
      known.identity === note.identity &&
      known.created === note.created
    )
      return;
    this.notes.set(hash, { ...note });
    await this.save();
  }

  async forget(hash: string): Promise<void> {
    await this.ready();
    if (this.notes.delete(hash)) await this.save();
  }

  /** A note was renamed or moved (`newPath`) or deleted (no `newPath`). */
  async follow(oldPath: string, newPath?: string): Promise<void> {
    await this.ready();
    let changed = false;
    for (const [hash, note] of this.notes) {
      if (note.path !== oldPath) continue;
      if (newPath) this.notes.set(hash, { ...note, path: newPath });
      else this.notes.delete(hash);
      changed = true;
    }
    if (changed) await this.save();
  }

  /** A failed save is not a failed capture: the note's link still finds it. */
  private save(): Promise<void> {
    this.writing = this.writing.then(async () => {
      if (this.writeBlocked) return;
      try {
        const folder = this.path.slice(0, this.path.lastIndexOf('/'));
        if (folder && !(await this.adapter.exists(folder))) await this.adapter.mkdir(folder);
        const file: CapturedNotesFile = { version: 1, notes: Object.fromEntries(this.notes) };
        await writeJsonChecked(this.adapter, this.path, JSON.stringify(file));
      } catch (error) {
        console.warn('[Video Summary] 收录记录写入失败', error);
      }
    });
    return this.writing;
  }
}

/** Every source a note names: what processing reads, its `link` whatever the site, its local file. */
export function statedIdentities(
  frontmatter: Record<string, unknown> | undefined,
  bodyUrl?: string,
): Set<string> {
  const found = new Set<string>();
  const add = (source: Parameters<typeof canonicalSourceIdentity>[0]) => {
    try {
      const identity = canonicalSourceIdentity(source);
      if (identity) found.add(identity);
    } catch {
      // Not a usable address.
    }
  };
  add(noteSourceFrom(frontmatter, bodyUrl));
  const link = frontmatter?.link;
  if (typeof link === 'string' && /^https?:\/\//i.test(link.trim())) add({ url: link.trim() });
  // A single file whose name has a comma; processing reads a comma as a list.
  const local = frontmatter?.local_file;
  if (typeof local === 'string' && local.trim()) add({ local_file: local.trim() });
  return found;
}

/**
 * Whether the note now at a remembered path is still the captured one. A note that names a video
 * must name this one. One that names none (its link was removed) must be the same file, not another
 * note that has taken the path: capturing again writes into it.
 */
export function stillCaptured(
  note: CapturedNote,
  stated: Set<string>,
  created: number | undefined,
): boolean {
  if (stated.size > 0) return stated.has(note.identity);
  return note.created !== undefined && note.created === created;
}

/** A video note of this plugin's, as opposed to a person's own note that links to the video. */
export function isCaptureTarget(frontmatter: Record<string, unknown> | undefined): boolean {
  const marked = frontmatter?.video_summary;
  if (marked !== true && marked !== 'true') return false;
  const type = frontmatter?.source_type;
  return type === undefined || type === null || type === 'video';
}
