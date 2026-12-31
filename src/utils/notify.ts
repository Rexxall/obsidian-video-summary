import { Notice } from 'obsidian';
import { tr } from './i18n';

/** Shows a notice in the interface language, for Obsidian's usual time unless `ms` is given. */
export function notify(zh: string, en: string, ms?: number): void {
  new Notice(tr(zh, en), ms);
}
