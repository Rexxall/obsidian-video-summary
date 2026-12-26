import type { App, TFile } from 'obsidian';

import { linkTargets } from './ScreenPlacement';

/**
 * The name a frame is saved under, and the file it replaces when this note already shows that
 * frame. Two notes can want the same name (the same title in two folders, or long titles that
 * start alike); the other note's picture is left alone and this one gets a name of its own.
 * A note names its frames without a folder, so the name must be free in the whole vault.
 */
export function frameFile(
  app: Pick<App, 'vault' | 'metadataCache'>,
  stem: string,
  clock: string,
  notePath: string,
  noteText: string,
): { name: string; existing?: TFile } {
  const files = app.vault.getFiles();
  const links = linkTargets(noteText);
  for (let n = 1; ; n += 1) {
    const name = `${stem}${n > 1 ? ` ${n}` : ''}-画面-${clock}.jpg`;
    const found = files.filter((file) => file.name === name);
    if (found.length === 0) return { name };
    const own = links
      .filter((link) => link.split('/').pop() === name)
      .map((link) => app.metadataCache.getFirstLinkpathDest(link, notePath)?.path);
    const existing = found.find((file) => own.includes(file.path));
    if (existing) return { name, existing };
  }
}
