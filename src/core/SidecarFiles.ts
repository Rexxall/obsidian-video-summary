import type { DataAdapter } from 'obsidian';

export type SidecarAdapter = Pick<
  DataAdapter,
  'exists' | 'read' | 'write' | 'mkdir' | 'remove' | 'rename'
> & {
  process?: DataAdapter['process'];
};

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * The plugin's own JSON files in one folder. Work on one file runs in a queue, and a write
 * that fails half way leaves the file as it was.
 */
export class SidecarFiles {
  readonly root: string;
  private readonly locks = new Map<string, Promise<unknown>>();
  private tempSequence = 0;

  constructor(
    private readonly adapter: SidecarAdapter,
    root: string,
  ) {
    this.root = root
      .replace(/\\/g, '/')
      .replace(/\/{2,}/g, '/')
      .replace(/^\/|\/$/g, '');
  }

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

  async write(path: string, value: unknown): Promise<void> {
    const data = `${JSON.stringify(value, null, 2)}\n`;
    await this.ensureRoot();
    if (await this.adapter.exists(path)) return this.replace(path, data);
    const temp = this.tempPath(path);
    try {
      await this.adapter.write(temp, data);
      await this.adapter.rename(temp, path);
    } catch (error) {
      await this.removeIfExists(temp);
      // The file may have appeared meanwhile, e.g. from sync; then it is a replacement.
      if (!(await this.adapter.exists(path))) throw error;
      await this.replace(path, data);
    }
  }

  private async ensureRoot(): Promise<void> {
    let current = '';
    for (const part of this.root.split('/').filter(Boolean)) {
      current = current ? `${current}/${part}` : part;
      if (await this.adapter.exists(current)) continue;
      try {
        await this.adapter.mkdir(current);
      } catch (error) {
        if (!(await this.adapter.exists(current))) throw error;
      }
    }
  }

  private async replace(path: string, data: string): Promise<void> {
    if (this.adapter.process) {
      await this.adapter.process(path, () => data);
      return;
    }
    const temp = this.tempPath(path);
    const backup = `${path}.bak`;
    await this.removeIfExists(temp);
    await this.removeIfExists(backup);
    await this.adapter.write(temp, data);
    let backedUp = false;
    try {
      if (await this.adapter.exists(path)) {
        await this.adapter.rename(path, backup);
        backedUp = true;
      }
      await this.adapter.rename(temp, path);
      if (backedUp) await this.removeIfExists(backup);
    } catch (error) {
      await this.removeIfExists(temp);
      if (backedUp && !(await this.adapter.exists(path)) && (await this.adapter.exists(backup))) {
        await this.adapter.rename(backup, path);
      }
      throw error;
    }
  }

  private tempPath(path: string): string {
    this.tempSequence += 1;
    return `${path}.tmp-${Date.now().toString(36)}-${this.tempSequence.toString(36)}`;
  }

  private async removeIfExists(path: string): Promise<void> {
    if (await this.adapter.exists(path)) await this.adapter.remove(path);
  }
}
