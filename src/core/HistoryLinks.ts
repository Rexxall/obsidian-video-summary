import type { ProcessingHistory } from '../types';

/**
 * Finds the note a history record points to. Records before 2.13.3 kept only the file name at
 * the time, so a note renamed, moved or retitled since is looked up by its video title or link.
 */
export interface HistoryLookup {
  exists(path: string): boolean;
  /** A note with exactly this name anywhere in the vault. */
  byName(name: string): string | undefined;
  /** A video note whose video_title or link matches. */
  byTitle(title: string): string | undefined;
  byUrl(url: string): string | undefined;
}

/** "Name (1)" and "Name_1764151234567" are copies the plugin made when the name was taken. */
function baseName(name: string): string {
  return name.replace(/(\s*\(\d+\)|_\d{10,})$/, '').trim();
}

/** Names many notes share; matching on them opens the wrong note. */
const GENERIC_NAME = /^(未命名|无标题|untitled)( \d+)?$/i;

export function resolveHistoryPath(
  record: Pick<ProcessingHistory, 'file' | 'path' | 'url'>,
  lookup: HistoryLookup,
): string | undefined {
  if (record.path && lookup.exists(record.path)) return record.path;
  const name = (record.file || '').normalize('NFC').trim();
  const names = !name || GENERIC_NAME.test(name) ? [] : new Set([name, baseName(name)]);
  for (const candidate of names) {
    const path = lookup.byName(candidate) ?? lookup.byTitle(candidate);
    if (path !== undefined) return path;
  }
  return record.url ? lookup.byUrl(record.url) : undefined;
}

/** Moves records that pointed at a renamed note to its new path and name. */
export function followRename(
  history: ProcessingHistory[],
  oldPath: string,
  newPath: string,
  newName: string,
): boolean {
  const oldName = oldPath.replace(/^.*\//, '').replace(/\.md$/, '');
  const moved = history.filter(
    (record) => record.path === oldPath || (!record.path && record.file === oldName),
  );
  for (const record of moved) Object.assign(record, { path: newPath, file: newName });
  return moved.length > 0;
}
