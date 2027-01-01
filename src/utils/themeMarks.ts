import type { JsonRecord } from './json';
import { cssClassesOf } from './noteCssClass';

/**
 * "Theme marks": classes some vault themes know how to draw. Off by default; the plugin ships no
 * style for them. Written exactly the way a notebook-style toolkit writes them by hand, so the
 * same tool can edit or remove them:
 *   <span class="ih-sub">…</span>   the one-line takeaway as a subtitle, on the body's first line
 *   <span class="ih-circ">…</span>  a pen circle; one per page
 *   cssclasses: ih-stamp-done       a "done" stamp while status is ✅; one stamp per page
 *
 * Marks a person added are never fought: a subtitle, circle or stamp already on the page wins
 * over the plugin's own, and a subtitle or circle the person edited inside the generated part is
 * carried over when the note is processed again.
 */
const SUBTITLE_CLASS = 'ih-sub';
const CIRCLE_CLASS = 'ih-circ';
const DONE_STAMP_CLASS = 'ih-stamp-done';
const STAMP_CLASSES = [
  'ih-stamp-draft',
  'ih-stamp-final',
  'ih-stamp-sent',
  'ih-stamp-wait',
  DONE_STAMP_CLASS,
];
const GENERATED_BLOCK =
  /<!-- video-summary-generated:start -->([\s\S]*?)<!-- video-summary-generated:end -->/;
/** Same shape the toolkit matches: one line, no nesting. */
const SPAN = /<span class="(ih-[^"]*)">(.*?)<\/span>/g;

export interface ExistingMarks {
  /** a subtitle the person put outside the generated part */
  subOutside: boolean;
  /** the subtitle text inside the generated part, possibly edited by hand */
  subInside?: string;
  circleOutside: boolean;
  circleInside?: string;
}

function findMark(text: string, cls: string): string | undefined {
  return [...text.matchAll(SPAN)].find((match) => match[1].trim() === cls)?.[2];
}

/** Reads the marks already in a note body, before the generated part is rewritten. */
export function readExistingMarks(body: string): ExistingMarks {
  const generated = body.match(GENERATED_BLOCK)?.[1] ?? '';
  const outside = body.replace(GENERATED_BLOCK, '');
  return {
    subOutside: findMark(outside, SUBTITLE_CLASS) !== undefined,
    subInside: findMark(generated, SUBTITLE_CLASS),
    circleOutside: findMark(outside, CIRCLE_CLASS) !== undefined,
    circleInside: findMark(generated, CIRCLE_CLASS),
  };
}

/** Adds the subtitle and the circle to a generated note body. */
export function markNoteBody(
  note: string,
  takeaway?: string,
  existing: ExistingMarks = { subOutside: false, circleOutside: false },
): string {
  let body = note || '';
  if (!existing.circleOutside) {
    if (existing.circleInside !== undefined) {
      // The reader moved the circle last time: theirs wins over the model's.
      body = circleText(
        body.replace(/<span class="ih-circ">(.*?)<\/span>/g, '$1'),
        existing.circleInside,
      );
    } else if (!body.includes('<span class="ih-circ">')) {
      // A style may have the model circle the phrase itself; one circle per page.
      body = circleFirstHighlight(body);
    }
  }
  if (!existing.subOutside) {
    const line = existing.subInside ?? escapeHtml((takeaway || '').replace(/\s+/g, ' ').trim());
    if (line.trim()) body = `<span class="${SUBTITLE_CLASS}">${line}</span>\n\n${body}`;
  }
  return body;
}

/** Parts of a note the marks must not touch. */
const PROTECTED = /(```[\s\S]*?```|`[^`\n]*`|<span class="ih-[^"]*">.*?<\/span>|\[\[[^\]\n]*\]\])/;

/** Circles the first match's group; the pattern has no g flag, so each part gives at most one. */
function circleFirst(markdown: string, find: RegExp): string {
  const parts = markdown.split(PROTECTED);
  const at = parts.findIndex((part, index) => index % 2 === 0 && find.test(part));
  if (at >= 0) parts[at] = parts[at].replace(find, `<span class="${CIRCLE_CLASS}">$1</span>`);
  return parts.join('');
}

/** Wraps the first ==highlight== outside code in the circle class. */
export function circleFirstHighlight(markdown: string): string {
  return circleFirst(markdown, /==([^=\n]+?)==/);
}

/** Circles the same words the person circled last time; no circle when they are gone. */
export function circleText(markdown: string, text: string): string {
  const words = text.trim();
  if (!words) return markdown;
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const highlighted = circleFirst(markdown, new RegExp(`==(${escaped})==`));
  if (highlighted !== markdown) return highlighted;
  return circleFirst(markdown, new RegExp(`(${escaped})`));
}

/** Stamps a ✅ note as done, unless the page already carries a stamp. Never removes one. */
export function addDoneStamp(fm: JsonRecord): void {
  if (typeof fm.status !== 'string' || fm.status.trim() !== '✅') return;
  const list = cssClassesOf(fm);
  if (list.some((cls) => STAMP_CLASSES.includes(cls))) return;
  if ('cssclass' in fm && !('cssclasses' in fm)) delete fm.cssclass;
  fm.cssclasses = [...list, DONE_STAMP_CLASS];
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
