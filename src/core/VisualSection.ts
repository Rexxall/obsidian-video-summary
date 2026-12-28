import { tr } from '../utils/i18n';
import { findManagedBlocks } from '../utils/managedBlock';
import { buildTimestampUrl, formatTimestamp } from './KnowledgeModel';
import type { ScreenReader } from './VisualEngine';

/**
 * Reads what a video shows on screen with agy (Antigravity) or Codex on this computer.
 *
 * Measured 2026-11-25 on a 60 s screen recording: Gemini sees a video at a fixed reduced size, so
 * 720p reads as well as 1080p; watching the video it fills in small list items from common sense,
 * while a still frame of the same moment is copied word for word. So it runs in two passes: the
 * video picks the moments, then the frames of those moments are read.
 */

export type VisualReaderMode = 'off' | 'lessons' | 'always';
export const DEFAULT_VISUAL_MODEL = 'gemini-4-neon-medium';
export const MAX_MOMENTS = 12;

const START = '<!-- video-summary-visual:start -->';
const END = '<!-- video-summary-visual:end -->';
const TRANSCRIPT_START = '<!-- video-summary-transcript:start -->';

export interface VisualMoment {
  seconds: number;
  title: string;
  what: string;
  exact: boolean;
}

export interface ReadMoment extends VisualMoment {
  /** Vault path of the saved frame, when one was saved. */
  image?: string;
  /** Screen text copied from the frame. */
  text: string;
  /** Who read it, such as "agy (gemini-4-neon-medium)". */
  reader?: string;
}

/** Whether a finished note's content type asks for the screen to be read. */
export function wantsVisual(mode: VisualReaderMode, contentType: string | undefined): boolean {
  if (mode === 'always') return true;
  if (mode !== 'lessons') return false;
  return contentType === 'tutorial' || contentType === 'course';
}

/**
 * Whether to read the screen before the note is written, so the writer can use it. Only the
 * requested type is known then; with automatic typing, the lessons mode reads after writing,
 * once the type is known.
 */
export function wantsVisualBefore(
  mode: VisualReaderMode,
  requestedType: string | undefined,
): boolean {
  return mode === 'always' || (mode === 'lessons' && wantsVisual(mode, requestedType));
}

/**
 * How the settings show the screen-reading choice. It needs agy or Codex and a backend container on this
 * computer, which most people do not have, so it stays out of their way; once it is on, it stays
 * visible so it can be turned off, with what is missing.
 */
export function visualSettingState(
  mode: VisualReaderMode,
  missing: string | null | undefined,
): 'show' | 'warn' | 'hide' {
  if (missing === null) return 'show';
  return mode === 'off' ? 'hide' : 'warn';
}

/** "5:58", "05:58", "1:02:03" or a number of seconds. */
export function parseClock(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== 'string') return null;
  const parts = value.trim().split(':');
  if (parts.length > 3 || parts.some((part) => !/^\d+(?:\.\d+)?$/.test(part))) return null;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

/** The first JSON object in a model reply, which may be wrapped in a code fence or prose. */
export function firstJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const languageName = (language: string) =>
  language === 'en' ? 'English' : language === 'ja' ? 'Japanese' : 'Simplified Chinese';

export function momentsPrompt(
  file: string,
  language: string,
  seconds?: number,
  reader: ScreenReader = 'agy',
): string {
  // agy reads a minute at a time unless told otherwise (its times are milliseconds), and counts
  // the whole file every time. Codex sees a video only through its video tool.
  const watch =
    reader === 'codex'
      ? [
          `Watch the video file ${file} in this folder from start to end, picture and sound, with your video understanding tool. Read only this folder; write no files and no report.`,
          'If you have no tool that shows you the video, reply {"error":"why"}.',
        ]
      : [
          `Watch the video file ${file} in this folder, with its sound. Do not use any tool to extract frames, transcode or zoom; watch the video itself.`,
          ...(seconds
            ? [
                `It lasts ${Math.floor(seconds)} seconds. Read it with one read_file call from start to end (StartTime 0, EndTime ${Math.floor(seconds * 1000)}, in milliseconds), not in windows: every read counts the whole file again, and later ones come back empty.`,
              ]
            : []),
        ];
  return [
    ...watch,
    'Find the moments where the screen carries information the speech does not fully say: code, commands, settings and menus, slides, formulas, tables, diagrams, on-screen lists and numbers. Skip talking heads, b-roll, the platform logo and burned-in subtitles.',
    `Return up to ${MAX_MOMENTS} moments in time order, each at a second when that screen is fully shown and steady. Two moments showing the same screen count as one.`,
    'Reply with one JSON object and nothing else:',
    '{"moments":[{"t":"MM:SS","title":"short title","what":"one or two sentences: what the screen shows that the speech leaves out","exact":true}]}',
    '"exact" is true when the screen has text worth copying word for word: code, commands, names, numbers.',
    `Write "title" (at most 12 words) and "what" in ${languageName(language)}.`,
    'If nothing on screen is worth it, reply {"moments":[]}.',
  ].join('\n');
}

/** null when the reply has no moments list at all, which is not the same as an empty one. */
export function parseMoments(reply: string, duration?: number): VisualMoment[] | null {
  const parsed = firstJsonObject(reply) as { moments?: unknown; error?: unknown } | null;
  if (!Array.isArray(parsed?.moments)) return null;
  // "Nothing found, because I could not watch it" is a failure, not an empty screen.
  if (!parsed.moments.length && parsed.error) return null;
  const list: unknown[] = parsed.moments;
  const moments: VisualMoment[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const seconds = parseClock(item.t ?? item.time ?? item.seconds);
    if (seconds === null || (duration && seconds > duration)) continue;
    // A frame within two seconds of one already kept shows the same screen.
    if (moments.some((moment) => Math.abs(moment.seconds - seconds) < 2)) continue;
    moments.push({
      seconds,
      title: String(item.title ?? '').trim(),
      what: String(item.what ?? '').trim(),
      exact: item.exact !== false,
    });
  }
  return moments.sort((a, b) => a.seconds - b.seconds).slice(0, MAX_MOMENTS);
}

/**
 * Seconds around a moment to take candidate frames at. Measured 2026-11-25: on a 12-minute video
 * the times agy gives from watching drift by up to about eight seconds in the second half.
 */
export const CANDIDATE_OFFSETS = [-6, -3, 0, 3];

export const candidateName = (moment: number, candidate: number) =>
  `m${String(moment + 1).padStart(2, '0')}_${'abcdefgh'[candidate]}.jpg`;

export function framesPrompt(
  moments: { title: string; what: string; files: string[] }[],
  language: string,
  reader: ScreenReader = 'agy',
): string {
  const images =
    reader === 'codex'
      ? `The attached images (in this order: ${moments.flatMap((moment) => moment.files).join(', ')})`
      : 'The images in this folder';
  const list = moments.map(
    (moment, index) =>
      `Moment ${index + 1}: "${moment.title}" — ${moment.what}\nCandidates: ${moment.files.join(', ')}`,
  );
  return [
    `${images} are frames from a video, taken around moments someone described from watching it. The descriptions may be a few seconds off or wrong.`,
    ...list,
    'For each moment, pick the one candidate that shows the described screen most fully and clearly. If no candidate shows it (for example they show a face, b-roll or another screen), pick none.',
    'For the picked image, copy word for word the screen text that matters: code, commands, menu and setting names, list items, numbers, slide text. Keep the line breaks. Leave out burned-in subtitles, watermarks and the platform logo. Where text is cut off or unreadable, copy what you can see and then write …; never fill in from common sense.',
    `Then rewrite "what" in ${languageName(language)} as one sentence saying what this screen tells the viewer: its point, in your own words. The copied text sits next to it, so do not list its words or describe the layout. Give a short "title" (at most 12 words).`,
    'Do not use any tool to crop or zoom.',
    'Reply with one JSON object and nothing else:',
    '{"moments":[{"n":1,"file":"m01_c.jpg","title":"...","what":"...","text":"..."}]}',
    'Use "file":"" for a moment with no matching candidate.',
  ].join('\n');
}

export interface FrameChoice {
  file: string;
  title: string;
  what: string;
  text: string;
}

/** The picked frame per moment number (1-based); moments with no match are left out. */
export function parseFrameChoices(reply: string): Map<number, FrameChoice> {
  const parsed = firstJsonObject(reply) as { moments?: unknown } | null;
  const choices = new Map<number, FrameChoice>();
  for (const raw of Array.isArray(parsed?.moments) ? parsed.moments : []) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const n = Number(item.n);
    const file = typeof item.file === 'string' ? item.file.trim() : '';
    if (!Number.isInteger(n) || n < 1 || !/^m\d{2}_[a-h]\.jpg$/.test(file)) continue;
    choices.set(n, {
      file,
      title: String(item.title ?? '').trim(),
      what: String(item.what ?? '').trim(),
      text: String(item.text ?? '').trim(),
    });
  }
  return choices;
}

/** A fence longer than any run of backticks inside the text. */
function fence(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(longest + 1);
}

export function renderVisualSection(
  moments: ReadMoment[],
  sourceUrl: string | undefined,
  reader: string,
): string {
  const lines = [
    START,
    tr('## 画面要点', '## On screen'),
    '',
    tr(
      `> 本机 ${reader} 看画面整理，截图上的字逐字读过；有出入时以截图为准。`,
      `> Read from the picture by ${reader} on this computer; the frames' text was copied word for word. Where they differ, the frame is right.`,
    ),
  ];
  for (const moment of moments) {
    const clock = formatTimestamp(moment.seconds);
    const link = sourceUrl ? buildTimestampUrl(sourceUrl, moment.seconds) : undefined;
    const stamp = link ? `[${clock}](${link})` : clock;
    lines.push('', `### ${stamp} ${moment.title}`.trimEnd());
    if (moment.image) lines.push('', `![[${moment.image.split('/').pop()}]]`);
    if (moment.what) lines.push('', moment.what);
    if (moment.text) {
      const marks = fence(moment.text);
      lines.push('', `${marks}text`, moment.text, marks);
    }
  }
  lines.push('', END);
  return lines.join('\n');
}

/** Puts the section at the end of the note, replacing the one an earlier run wrote. */
export function upsertVisualSection(note: string, section: string): string {
  const [earlier] = findManagedBlocks(note, START, END);
  // Drop an earlier run's section first, wherever it sits, then place the new one.
  const rest = earlier
    ? `${note.slice(0, earlier.from).replace(/\s*$/, '')}\n\n${note.slice(earlier.to).replace(/^\s*/, '')}`
    : note;
  // Before the folded transcript, which ends a video note, so the frames sit next to the summary.
  const transcript = rest.indexOf(TRANSCRIPT_START);
  if (transcript >= 0) {
    const before = rest.slice(0, transcript).replace(/\s*$/, '');
    return `${before}\n\n${section}\n\n${rest.slice(transcript)}`;
  }
  return `${rest.replace(/\s*$/, '')}\n\n${section}\n`;
}

/** Frame file names embedded in the note's current section, if it has one. */
export function sectionImages(note: string): string[] {
  const [section] = findManagedBlocks(note, START, END);
  if (!section) return [];
  return [...note.slice(section.from, section.to).matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map(
    (match) => match[1],
  );
}

/** File-name-safe stem for the saved frames. */
export function frameStem(basename: string): string {
  const cleaned = basename
    .replace(/[\\/:*?"<>|#^[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return cleaned || 'video';
}
