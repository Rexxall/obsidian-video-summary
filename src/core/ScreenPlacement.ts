import { tr } from '../utils/i18n';
import { formatTimestamp } from './KnowledgeModel';
import {
  TRANSCRIPT_START,
  type ReadMoment,
  cutVisualSection,
  parseClock,
  renderVisualSection,
  screenText,
  timeStamp,
  upsertVisualSection,
} from './VisualSection';

/**
 * Puts what was read off the screen into the body of the note, next to the part of the summary
 * that covers the same time, instead of in a separate list at the end.
 *
 * Each moment becomes a `[!screen]` callout: the frame, one line on what it shows, and the screen
 * text copied word for word. The callout keeps what came from the picture apart from what came
 * from the speech, and lets a later run find and replace its own blocks.
 */

const CALLOUT = '> [!screen]';
const GENERATED_START = '<!-- video-summary-generated:start -->';
const GENERATED_END = '<!-- video-summary-generated:end -->';
const CLOCK = /(?<![\d:])(?:(\d):)?(\d{1,2}):(\d{2})(?![\d:])/g;

/** What the note-writing model is told about the screen. */
interface ScreenNote {
  time: string;
  title: string;
  text: string;
  /** The frame as a Markdown link target (URI-encoded vault path). */
  image?: string;
}

export function screenNotesFor(moments: ReadMoment[]): ScreenNote[] {
  return moments.map((moment) => ({
    time: formatTimestamp(moment.seconds),
    title: moment.title,
    text: [moment.what, moment.text].filter(Boolean).join('\n').slice(0, 1500),
    image: moment.image ? linkTarget(moment.image) : undefined,
  }));
}

const fileName = (path: string) => path.split('/').pop() || path;

/** A vault path as a Markdown link target; parentheses are encoded too, so `(...)` in a name cannot end the link. */
const linkTarget = (path: string) => encodeURI(path).replace(/\(/g, '%28').replace(/\)/g, '%29');

/** Every time written in a piece of the note, in seconds. */
export function timesIn(text: string): number[] {
  return Array.from(text.matchAll(CLOCK), (match) => parseClock(match[0]) ?? 0);
}

export function screenBlock(moment: ReadMoment, sourceUrl: string | undefined): string {
  const stamp = timeStamp(moment.seconds, sourceUrl);
  const lines = [`[!screen]- ${tr('屏幕', 'Screen')} ${stamp} ${moment.title}`.trimEnd()];
  if (moment.image) lines.push(`![[${fileName(moment.image)}]]`);
  if (moment.what) lines.push(moment.what);
  if (moment.text) lines.push('', ...screenText(moment.text).split('\n'));
  // Folded by Obsidian itself ("-"), so a phone without the plugin shows one line per frame.
  return lines.map((line) => (line ? `> ${line}` : '>')).join('\n');
}

/** A line that is only a frame the note writer placed, with its times: "![caption](frame) [1:53](…)". */
// The writer puts each frame on its own line followed by its time ([12:34], often linked). A line
// without a time is one the reader wrote, and stays.
const WRITTEN_FRAME =
  /^!\[[^\]]*\]\(([^)\s]*-(?:%E7%94%BB%E9%9D%A2|画面)-\d+\.(?:jpe?g|png|webp))\)(?=.*\[\d{1,2}:\d{2}(?::\d{2})?\])(?:\s*\[[^\]]*\](?:\([^)]*\))?)+\s*$/i;

/**
 * Removes the screen blocks an earlier run placed. With writtenFrames, frames the note writer put
 * in the text go too: a second read of the screen replaces every frame, not only its own.
 */
export function stripScreenBlocks(
  note: string,
  writtenFrames = false,
): { note: string; images: string[] } {
  const images: string[] = [];
  const keep: string[] = [];
  let inBlock = false;
  // A screen card written inside a code block is an example someone typed, not one of ours.
  let fence = '';
  for (const line of note.split('\n')) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence || (marker && !inBlock)) {
      if (!fence) fence = marker ?? '';
      else if (marker?.startsWith(fence)) fence = '';
      keep.push(line);
      continue;
    }
    const written = writtenFrames ? WRITTEN_FRAME.exec(line.trim()) : null;
    if (written) {
      // The link as written, folder included: the same file name may exist in another folder.
      images.push(decodedLink(written[1]));
      continue;
    }
    if (line.startsWith(CALLOUT)) inBlock = true;
    else if (!line.startsWith('>')) inBlock = false;
    if (inBlock) images.push(...embeds(line));
    else keep.push(line);
  }
  const { rest, section } = cutVisualSection(keep.join('\n').replace(/\n{3,}/g, '\n\n'));
  images.push(...embeds(section));
  return { note: rest, images };
}

/** A link target with its percent-escapes read, or as written when they are malformed. */
function decodedLink(link: string): string {
  try {
    return decodeURIComponent(link);
  } catch {
    return link;
  }
}

/** The targets of the `[[wiki links]]` in a text, without their captions. */
const wikiLinks = (text: string) => matches(text, /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g);
/** The same for `![[embeds]]` alone. */
const embeds = (text: string) => matches(text, /!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g);
const matches = (text: string, pattern: RegExp) =>
  Array.from(text.matchAll(pattern), (match) => match[1]);

interface Section {
  /** Index in the lines of the region where the section ends (exclusive). */
  end: number;
  times: number[];
}

/**
 * The `##` sections with times in them, code left out: times inside code are not the video's.
 *
 * Times count only when the note is really timed: within the video's length, in at least two
 * sections, four or more different times. Older notes and clock times in the text ("3:30 in the
 * afternoon") would otherwise send every frame to one wrong place.
 */
function timedSections(lines: string[], longest: number): Section[] {
  const sections: Section[] = [];
  let inFence = false;
  lines.forEach((line, index) => {
    const marker = /^\s*(```|~~~)/.test(line);
    if (marker) inFence = !inFence;
    const isCode = marker || inFence;
    if (!isCode && line.startsWith('## ')) sections.push({ end: 0, times: [] });
    const section = sections[sections.length - 1];
    if (!section) return;
    section.end = index + 1;
    if (!isCode) section.times.push(...timesIn(line).filter((time) => time <= longest + 5));
  });
  const timed = sections.filter((section) => section.times.length);
  const marks = new Set(timed.flatMap((section) => section.times)).size;
  return timed.length >= 2 && marks >= 4 ? timed : [];
}

/** Whether the note already shows this frame (the model placed it while writing). */
function alreadyShown(note: string, image: string | undefined): boolean {
  if (!image) return false;
  const name = fileName(image);
  // Links the writer made, decoded: `%2C` and `,` name the same file.
  const links = matches(note, /!\[[^\]]*\]\(([^)\s]+)\)/g);
  return note.includes(name) || links.some((link) => fileName(decodedLink(link)) === name);
}

/**
 * Places each moment under the `##` section whose times are closest to it. Moments the note
 * already shows are left out. When the note has no timed sections, the moments go in one list
 * before the transcript, as before.
 */
export function placeScreenBlocks(
  note: string,
  moments: ReadMoment[],
  sourceUrl: string | undefined,
  reader: string,
): { note: string; placed: number } {
  const todo = moments.filter((moment) => !alreadyShown(note, moment.image));
  if (!todo.length) return { note, placed: 0 };

  let regionStart = note.indexOf(GENERATED_START);
  let regionEnd = note.indexOf(GENERATED_END);
  if (regionStart < 0 || regionEnd < regionStart) {
    // No generated block: the body after the properties, up to the transcript.
    const frontmatter = note.match(/^---\n[\s\S]*?\n---\n/);
    regionStart = frontmatter ? frontmatter[0].length : 0;
    const transcript = note.indexOf(TRANSCRIPT_START);
    regionEnd = transcript >= 0 ? transcript : note.length;
  } else {
    regionStart += GENERATED_START.length;
  }
  const lines = note.slice(regionStart, regionEnd).split('\n');

  const duration = parseClock(note.match(/^video_duration:\s*['"]?([\d:]+)/m)?.[1]);
  const longest = Math.max(duration ?? 0, ...moments.map((moment) => moment.seconds));
  const sections = timedSections(lines, longest);
  if (!sections.length) {
    const section = renderVisualSection(todo, sourceUrl, reader);
    return { note: upsertVisualSection(note, section), placed: todo.length };
  }

  const first = (section: Section) => Math.min(...section.times);
  const last = (section: Section) => Math.max(...section.times);
  // A section whose times span most of the video (a review or a list of quotes) belongs to no
  // single moment; it is left out when other sections are timed.
  const focused = sections.filter((section) => last(section) - first(section) <= longest * 0.5);
  const candidates = focused.length ? focused : sections;
  // The section whose times span the moment; else the last one that starts before it (notes
  // follow the video's order); else the first.
  const sectionFor = ({ seconds }: ReadMoment) =>
    candidates.find((section) => seconds >= first(section) && seconds <= last(section)) ??
    candidates.filter((section) => first(section) <= seconds).pop() ??
    candidates[0];

  // From the last section up, so earlier insertion points do not move.
  for (const section of [...sections].reverse()) {
    const blocks = todo
      .filter((moment) => sectionFor(moment) === section)
      .sort((a, b) => a.seconds - b.seconds)
      .flatMap((moment) => [screenBlock(moment, sourceUrl), '']);
    if (!blocks.length) continue;
    let at = section.end;
    while (at > 0 && lines[at - 1].trim() === '') at -= 1;
    lines.splice(at, 0, '', ...blocks);
  }
  const region = lines.join('\n').replace(/\n{3,}/g, '\n\n');
  return {
    note: note.slice(0, regionStart) + region + note.slice(regionEnd),
    placed: todo.length,
  };
}

/** Whether a note other than `except` links to or embeds the file at `path`. */
export function linkedFromElsewhere(
  resolvedLinks: Record<string, Record<string, number>>,
  path: string,
  except: string,
): boolean {
  return Object.entries(resolvedLinks).some(
    ([source, targets]) => source !== except && (targets[path] ?? 0) > 0,
  );
}

/** Percent-escapes decoded where they form valid UTF-8; anything else is left as written. */
function decodeEscapes(text: string): string {
  return text.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** Markdown backslash escapes (`\(`, `\)`, …) read as the characters they stand for. */
function unescapeMarkdown(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/** Whether a note's text names a file, however much of the name is percent- or backslash-escaped. */
export function mentionsName(text: string, name: string): boolean {
  return (
    text.includes(name) ||
    decodeEscapes(text).includes(name) ||
    decodeEscapes(unescapeMarkdown(text)).includes(name)
  );
}

/** Every link and embed target in a note: wiki links and Markdown links, decoded, without heading or size. */
export function linkTargets(text: string): string[] {
  const targets: string[] = [];
  const add = (raw: string) => {
    const target = decodeEscapes(unescapeMarkdown(raw.trim().replace(/^<|>$/g, '')))
      .split('#')[0]
      .trim();
    if (target) targets.push(target);
  };
  wikiLinks(text).forEach(add);
  // Reference definitions ("[proof]: Frame.png"), which reference-style images point at.
  matches(text, /^ {0,3}\[[^\]\n]+\]:[ \t]*(<[^>\n]*>|\S+)/gm).forEach(add);
  // Markdown targets: read after each "](" with parentheses counted, so a name such as
  // "Frame ((proof)).png" is read whole; a space at the top level starts the title.
  for (let at = text.indexOf(']('); at >= 0; at = text.indexOf('](', at + 2)) {
    let index = at + 2;
    if (text[index] === '<') {
      const end = text.indexOf('>', index);
      if (end > index) add(text.slice(index + 1, end));
      continue;
    }
    let depth = 0;
    let target = '';
    for (; index < text.length; index += 1) {
      const char = text[index];
      if (char === '\n' || (depth === 0 && /\s/.test(char))) break;
      if (char === '(') depth += 1;
      if (char === ')') {
        if (depth === 0) break;
        depth -= 1;
      }
      target += char;
    }
    if (target) add(target);
  }
  return targets;
}
