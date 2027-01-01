/**
 * Reading and writing the plugin's own JSON files (history.json, data.json, pending results)
 * so that a damaged or unreadable file is set aside instead of overwritten, and a save is
 * checked by reading it back. No obsidian import: tests pass an in-memory adapter.
 */

/** The DataAdapter calls this needs; app.vault.adapter has them all. */
export interface FileAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  copy?(from: string, to: string): Promise<void>;
}

export type GuardedRead =
  | { state: 'missing' }
  | { state: 'ok'; value: unknown; recovered?: boolean }
  /** The file is there but could not be read or parsed; `backup` is where it was set aside. */
  | { state: 'unreadable'; backup: string | null };

/** `history.json` → `history.unreadable-<time>.json`, next to it. */
export function asideName(path: string, kind: 'unreadable' | 'corrupt', now: number): string {
  const dot = path.lastIndexOf('.');
  const slash = path.lastIndexOf('/');
  const stem = dot > slash ? path.slice(0, dot) : path;
  const ext = dot > slash ? path.slice(dot) : '';
  return `${stem}.${kind}-${now}${ext}`;
}

/**
 * The file's JSON. An unreadable or unparseable file is moved aside (renamed, so even bytes
 * that cannot be read are kept) and reported, so the caller starts empty without later
 * overwriting it. A save cut off between its steps leaves `<path>.tmp`: it is used when the
 * file itself is gone.
 */
export async function readJsonGuarded(
  adapter: FileAdapter,
  path: string,
  now = Date.now(),
): Promise<GuardedRead> {
  const tmp = `${path}.tmp`;
  try {
    if (!(await adapter.exists(path))) {
      const recovered = await readParsed(adapter, tmp);
      if (recovered === undefined) return { state: 'missing' };
      await adapter.rename(tmp, path).catch(() => undefined);
      return { state: 'ok', value: recovered, recovered: true };
    }
    const value = await readParsed(adapter, path);
    if (value !== undefined) return { state: 'ok', value };
    const backup = asideName(path, 'unreadable', now);
    await adapter.rename(path, backup);
    return { state: 'unreadable', backup };
  } catch {
    return { state: 'unreadable', backup: null };
  }
}

async function readParsed(adapter: FileAdapter, path: string): Promise<unknown> {
  try {
    if (!(await adapter.exists(path))) return undefined;
    const raw = await adapter.read(path);
    return raw.trim() ? (JSON.parse(raw) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

export class SaveCheckError extends Error {
  constructor(path: string) {
    super(`${path} did not read back as written`);
    this.name = 'SaveCheckError';
  }
}

/**
 * Writes `text` to a temporary file, reads it back, and only then puts it in place, checking
 * the result once more. A crash midway leaves either the old file or the checked temporary
 * one (which readJsonGuarded picks up), never half a file.
 */
export async function writeJsonChecked(
  adapter: FileAdapter,
  path: string,
  text: string,
): Promise<void> {
  const tmp = `${path}.tmp`;
  await adapter.write(tmp, text);
  if ((await adapter.read(tmp)) !== text) throw new SaveCheckError(tmp);
  if (await adapter.exists(path)) await adapter.remove(path);
  await adapter.rename(tmp, path);
  if ((await adapter.read(path)) !== text) throw new SaveCheckError(path);
}

/** Same data, whatever the indentation: what saveData wrote against what was meant. */
export function sameJson(raw: string, expected: unknown): boolean {
  try {
    return JSON.stringify(JSON.parse(raw)) === JSON.stringify(expected);
  } catch {
    return false;
  }
}

/** Ids that are safe as a file name. */
export const SAFE_ARTIFACT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$/;

export interface SidecarAdapter {
  exists(path: string): Promise<boolean>;
  write(path: string, data: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** An atomic read-modify-write; older adapters and tests without it use renames. */
  process?(path: string, change: (data: string) => string): Promise<string>;
}

/** Creates a folder and the ones above it; another writer may create one of them meanwhile. */
export async function ensureFolders(
  adapter: Pick<SidecarAdapter, 'exists' | 'mkdir'>,
  folder: string,
): Promise<void> {
  let current = '';
  for (const part of folder.split('/').filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    if (await adapter.exists(current)) continue;
    try {
      await adapter.mkdir(current);
    } catch (error) {
      if (!(await adapter.exists(current))) throw error;
    }
  }
}

/**
 * Whole-file writes for a store of sidecars: a write puts the new file in place or leaves the old
 * one, and the work on one file waits for the work before it.
 */
export class SidecarWriter {
  private readonly locks = new Map<string, Promise<unknown>>();
  private tempSequence = 0;

  constructor(private readonly adapter: SidecarAdapter) {}

  async withLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    this.locks.set(key, current);
    try {
      return await current;
    } finally {
      if (this.locks.get(key) === current) this.locks.delete(key);
    }
  }

  async write(path: string, data: string): Promise<void> {
    if (await this.adapter.exists(path)) return this.replace(path, data);
    const temp = this.tempPath(path);
    try {
      await this.adapter.write(temp, data);
      await this.adapter.rename(temp, path);
    } catch (error) {
      await this.removeIfExists(temp);
      // Another writer may have won between exists() and rename().
      if (!(await this.adapter.exists(path))) throw error;
      await this.replace(path, data);
    }
  }

  async removeIfExists(path: string): Promise<void> {
    if (await this.adapter.exists(path)) await this.adapter.remove(path);
  }

  private async replace(path: string, data: string): Promise<void> {
    const { adapter } = this;
    if (adapter.process) {
      await adapter.process(path, () => data);
      return;
    }
    const temp = this.tempPath(path);
    const backup = `${path}.bak`;
    await this.removeIfExists(temp);
    await this.removeIfExists(backup);
    await adapter.write(temp, data);

    let backedUp = false;
    try {
      if (await adapter.exists(path)) {
        await adapter.rename(path, backup);
        backedUp = true;
      }
      await adapter.rename(temp, path);
      if (backedUp) await this.removeIfExists(backup);
    } catch (error) {
      await this.removeIfExists(temp);
      if (backedUp && !(await adapter.exists(path)) && (await adapter.exists(backup))) {
        await adapter.rename(backup, path);
      }
      throw error;
    }
  }

  private tempPath(path: string): string {
    this.tempSequence += 1;
    return `${path}.tmp-${Date.now().toString(36)}-${this.tempSequence.toString(36)}`;
  }
}

/** One spelling for a vault path: forward slashes, none doubled, none at either end. */
export function cleanVaultPath(value: string): string {
  return value
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/');
}

/** Whether a path has a part that is empty, `.` or `..`. */
export function hasUnsafePart(path: string): boolean {
  return path.split('/').some((part) => !part || part === '.' || part === '..');
}

/** A folder inside the vault, tidied; undefined for an absolute, home or climbing path. */
export function vaultFolder(value: string): string | undefined {
  const raw = value.trim();
  if (/^(?:[\\/]|~$|~\/|[A-Za-z]:[\\/])/.test(raw)) return undefined;
  const folder = cleanVaultPath(raw);
  return hasUnsafePart(folder) ? undefined : folder;
}
