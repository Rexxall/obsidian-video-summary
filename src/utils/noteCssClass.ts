import type { JsonRecord } from './json';

/** The note's own classes: a list, or words in one text. */
export function cssClassesOf(fm: JsonRecord): string[] {
  const raw = fm.cssclasses ?? fm.cssclass;
  return (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,]+/) : [])
    .map((value) => String(value).trim())
    .filter(Boolean);
}

/** Adds a class to the note's cssclasses, keeping the ones already there. */
export function withCssClass(fm: JsonRecord, cssClass: string): void {
  const name = cssClass.trim();
  if (!/^[A-Za-z][\w-]*$/.test(name)) return;
  const list = cssClassesOf(fm);
  if (!list.includes(name)) list.push(name);
  delete fm.cssclass;
  fm.cssclasses = list;
}
