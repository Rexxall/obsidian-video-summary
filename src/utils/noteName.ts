import { isPlaceholderTitle } from '../core/VideoOEmbed';
import { bodyTitle } from './fileTitle';

/** Letters and digits only: older versions cleaned forbidden characters in other ways. */
const plain = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/** Obsidian's own name for a new note. */
const NEW_NOTE = /^(?:untitled|未命名|無題のファイル|無題)(?: \d+)?$/i;

/** What the plugin puts after a title: a number, a date, a time stamp, or the captured video's id. */
function withoutSuffix(name: string, source: string): string {
  const base = name.replace(/ (?:\(\d+\)|\d+|\d{4}-\d{2}-\d{2})$/, '').replace(/_\d{13}$/, '');
  const id = base.match(/ - ([\w-]{6,})$/)?.[1];
  if (!id || !(source.includes(id) || /^[0-9a-f]{10}$/.test(id))) return base;
  return base.slice(0, -id.length - 3);
}

/**
 * Whether the person named this note, going by what it said before the new result was written.
 * A name that is not the title the plugin last gave it is theirs. A note that has had no title yet
 * is one the plugin never named, so its first result may still name it.
 */
export function namedByPerson(name: string, fm: Record<string, unknown>, body: string): boolean {
  if (NEW_NOTE.test(name.trim())) return false;
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const link = text(fm.link);
  // The result had no title: the note was named after its own first heading or line.
  // A transcript shown before its summary is not a result.
  const written = /<!-- video-summary(?!-transcript:)/.test(body);
  const title = text(fm.video_title) || (written ? bodyTitle(body) || '' : '');
  if (!title) return false;
  if (link && isPlaceholderTitle(name, link) && !plain(name).startsWith(plain(title))) {
    // "YouTube_<id>": made up from the link before the title was known.
    if (/^(?:youtube|bilibili|b站)/i.test(name)) return false;
  }
  const is = plain(title);
  if ([name, withoutSuffix(name, link)].some((candidate) => plain(candidate) === is)) return false;
  // The inbox cuts long names short, sometimes in the middle of the id.
  return !(name.length >= 100 && (plain(name).startsWith(is) || is.startsWith(plain(name))));
}
