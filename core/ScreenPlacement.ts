import { tr } from '../utils/i18n';
import { findManagedBlocks } from '../utils/managedBlock';
import { buildTimestampUrl, formatTimestamp } from './KnowledgeModel';
import {
  type ReadMoment,
  parseClock,
  renderVisualSection,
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
const TRANSCRIPT_START = '<!-- video-summary-transcript:start -->';
const OLD_START = '<!-- video-summary-visual:start -->';
const OLD_END = '<!-- video-summary-visual:end -->';
const CLOCK = /(?<![\d:])(?:(\d):)?(\d{1,2}):(\d{2})(?![\d:])/g;

/** What the note-writing model is told about the screen. */
export interface ScreenNote {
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
export const linkTarget = (path: string) =>
  encodeURI(path).replace(/\(/g, '%28').replace(/\)/g, '%29');

/** Every time written in a piece of the note, in seconds. */
export function timesIn(text: string): number[] {
  const times: number[] = [];
  for (const match of text.matchAll(CLOCK)) {
    const seconds = parseClock(match[0]);
    if (seconds !== null) times.push(seconds);
  }
  return times;
}

function fence(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(longest + 1);
}

export function screenBlock(moment: ReadMoment, sourceUrl: string | undefined): string {
  const clock = formatTimestamp(moment.seconds);
  const link = sourceUrl ? buildTimestampUrl(sourceUrl, moment.seconds) : undefined;
  const stamp = link ? `[${clock}](${link})` : clock;
  const lines = [`${tr('屏幕', 'Screen')} ${stamp} ${moment.title}`.trimEnd()];
  if (moment.image) lines.push(`![[${fileName(moment.image)}]]`);
  if (moment.what) lines.push(moment.what);
  if (moment.text) {
    const marks = fence(moment.text);
    lines.push('', `${marks}text`, ...moment.text.split('\n'), marks);
  }
  // Folded by Obsidian itself ("-"), so a phone without the plugin shows one line per frame.
  return [
    `${CALLOUT}- ${lines[0]}`,
    ...lines.slice(1).map((line) => (line ? `> ${line}` : '>')),
  ].join('\n');
}

/** Removes the blocks and the end-of-note section an earlier run wrote; returns their frames. */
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
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = '';
      keep.push(line);
      continue;
    }
    if (marker && !inBlock) {
      fence = marker;
      keep.push(line);
      continue;
    }
    const written = writtenFrames ? WRITTEN_FRAME.exec(line.trim()) : null;
    if (written) {
      // The link as written, folder included: the same file name may exist in another folder.
      const link = written[1];
      try {
        images.push(decodeURIComponent(link));
      } catch {
        images.push(link);
      }
      continue;
    }
    if (line.startsWith(CALLOUT)) {
      inBlock = true;
    } else if (inBlock && !line.startsWith('>')) {
      inBlock = false;
    }
    if (inBlock) {
      for (const match of line.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) images.push(match[1]);
      continue;
    }
    keep.push(line);
  }
  let rest = keep.join('\n').replace(/\n{3,}/g, '\n\n');
  const [old] = findManagedBlocks(rest, OLD_START, OLD_END);
  if (old) {
    for (const match of rest.slice(old.from, old.to).matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
      images.push(match[1]);
    }
    rest = `${rest.slice(0, old.from).replace(/\s*$/, '')}\n\n${rest
      .slice(old.to)
      .replace(/^\s*/, '')}`;
  }
  return { note: rest, images };
}

/** The lines outside fenced code: times inside code are not the video's. */
function withoutCode(lines: string[]): string {
  let inFence = false;
  return lines
    .filter((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return false;
      }
      return !inFence;
    })
    .join('\n');
}

interface Section {
  /** Index in the lines of the region where the section ends (exclusive). */
  end: number;
  times: number[];
}

/** Whether the note already shows this frame (the model placed it while writing). */
function alreadyShown(note: string, image: string | undefined): boolean {
  if (!image) return false;
  const name = fileName(image);
  if (note.includes(name)) return true;
  // Links the writer made, decoded: `%2C` and `,` name the same file.
  for (const match of note.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
    try {
      if (fileName(decodeURIComponent(match[1])) === name) return true;
    } catch {
      // A malformed link is not this frame.
    }
  }
  return false;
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

  const sections: Section[] = [];
  let open: { start: number } | null = null;
  const close = (end: number) => {
    if (!open) return;
    const times = timesIn(withoutCode(lines.slice(open.start, end)));
    if (times.length) sections.push({ end, times });
  };
  let inFence = false;
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (!inFence && /^## /.test(line)) {
      close(index);
      open = { start: index };
    }
  });
  close(lines.length);

  // Times count only when the note is really timed: within the video's length, in at least two
  // sections, four or more different times. Older notes and clock times in the text ("3:30 in the
  // afternoon") would otherwise send every frame to one wrong place.
  const duration = parseClock(note.match(/^video_duration:\s*['"]?([\d:]+)/m)?.[1]);
  const longest = Math.max(duration ?? 0, ...moments.map((moment) => moment.seconds));
  for (const section of sections) {
    section.times = section.times.filter((time) => time <= longest + 5);
  }
  const timed = sections.filter((section) => section.times.length);
  const marks = new Set(timed.flatMap((section) => section.times)).size;
  sections.splice(0, sections.length, ...(timed.length >= 2 && marks >= 4 ? timed : []));

  if (!sections.length) {
    const section = renderVisualSection(todo, sourceUrl, reader);
    return { note: upsertVisualSection(note, section), placed: todo.length };
  }

  // A section whose times span most of the video (a review or a list of quotes) belongs to no
  // single moment; it is left out when other sections are timed.
  const span = (section: Section) => Math.max(...section.times) - Math.min(...section.times);
  const focused = sections.filter((section) => span(section) <= longest * 0.5);
  const candidates = focused.length ? focused : sections;
  // The section whose times span the moment; else the last one that starts before it (notes
  // follow the video's order); else the first.
  const sectionFor = (seconds: number) => {
    const covering = candidates.findIndex(
      (section) => seconds >= Math.min(...section.times) && seconds <= Math.max(...section.times),
    );
    if (covering >= 0) return sections.indexOf(candidates[covering]);
    let before = 0;
    candidates.forEach((section, index) => {
      if (Math.min(...section.times) <= seconds) before = index;
    });
    return sections.indexOf(candidates[before]);
  };
  const bySection = new Map<number, ReadMoment[]>();
  for (const moment of todo) {
    const index = sectionFor(moment.seconds);
    bySection.set(index, [...(bySection.get(index) ?? []), moment]);
  }

  // From the last section up, so earlier insertion points do not move.
  for (let index = sections.length - 1; index >= 0; index -= 1) {
    const group = bySection.get(index);
    if (!group) continue;
    let at = sections[index].end;
    while (at > 0 && lines[at - 1].trim() === '') at -= 1;
    const blocks = group
      .sort((a, b) => a.seconds - b.seconds)
      .map((moment) => screenBlock(moment, sourceUrl));
    lines.splice(at, 0, '', ...blocks.flatMap((block, i) => (i ? ['', block] : [block])), '');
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
  for (const match of text.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) add(match[1]);
  // Reference definitions ("[proof]: Frame.png"), which reference-style images point at.
  for (const match of text.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*(<[^>\n]*>|\S+)/gm)) add(match[1]);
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
