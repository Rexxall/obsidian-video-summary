/**
 * Subtitle and transcript files dropped on the add box (.srt, .vtt, .txt): their text becomes the
 * job's transcript, read on this computer, so the light tier can take it with no backend. Audio and
 * video files keep going to the backend by name. No obsidian import, so tests drive it directly.
 */

const SUBTITLE_EXTENSION = /\.(srt|vtt|txt)$/i;

/** Larger than any real subtitle file (three hours of SRT is about 0.3 MB); a mistake past this. */
export const MAX_SUBTITLE_BYTES = 8 * 1024 * 1024;

export function isSubtitleFileName(name: string): boolean {
  return SUBTITLE_EXTENSION.test((name || '').trim());
}

/** Splits dropped files into subtitle files and the rest (media, which goes to the backend by name). */
export function splitSubtitleFiles<T extends { name: string }>(
  files: readonly T[],
): { subtitles: T[]; others: T[] } {
  return {
    subtitles: files.filter((file) => isSubtitleFileName(file.name)),
    others: files.filter((file) => !isSubtitleFileName(file.name)),
  };
}

/** The note's title: the file name without its folder and extension. */
export function subtitleTitle(name: string): string {
  const base = (name || '').split(/[\\/]/).pop() || '';
  return base.replace(SUBTITLE_EXTENSION, '').trim() || base;
}

/** The bytes read in one encoding; null when they are not valid in it. */
function decodeWith(label: string, bytes: Uint8Array, fatal = true): string | null {
  try {
    return new TextDecoder(label, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * The file's text. UTF-8 and UTF-16 (with a byte-order mark) first; otherwise the two legacy
 * encodings subtitle tools still write: Shift_JIS (older Japanese tools) and GB18030/GBK (Chinese).
 * Many GBK bytes are valid Shift_JIS too (“中文” reads as ﾖﾐﾎﾄ); see legacyText.
 */
export function decodeSubtitleBytes(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const [first, second] = bytes;
  const marked =
    first === 0xff && second === 0xfe
      ? 'utf-16le'
      : first === 0xfe && second === 0xff
        ? 'utf-16be'
        : '';
  return normalizeSubtitleText(
    (marked ? decodeWith(marked, bytes, false) : null) ??
      decodeWith('utf-8', bytes) ??
      legacyText(decodeWith('shift_jis', bytes), decodeWith('gb18030', bytes), bytes) ??
      decodeWith('gb18030', bytes, false) ??
      decodeWith('utf-8', bytes, false) ??
      '',
  );
}

/**
 * Many byte runs are valid in both Shift_JIS and GBK. Each reading is scored by how many of its
 * characters come from the everyday part of its table: Shift_JIS kana and level-1 kanji (minus
 * half-width katakana, which GBK text turns into), GB2312 level-1 hanzi. Ties go by kana.
 */
function legacyText(sjis: string | null, gb: string | null, bytes: Uint8Array): string | null {
  if (sjis === null) return gb;
  if (gb === null) return sjis;
  const lead = shiftJisScore(bytes) - gbkScore(bytes);
  if (lead !== 0) return lead > 0 ? sjis : gb;
  const count = (pattern: RegExp) => sjis.match(pattern)?.length ?? 0;
  return count(/[\u3040-\u30ff]/g) > count(/[\uff61-\uff9f]/g) ? sjis : gb;
}

const within = (byte: number, from: number, to: number) => byte >= from && byte <= to;

function shiftJisScore(bytes: Uint8Array): number {
  let score = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    const lead = bytes[i];
    if (lead < 0x80) continue;
    if (within(lead, 0xa1, 0xdf)) {
      score -= 1;
      continue;
    }
    const trail = bytes[i + 1] ?? 0;
    if (!within(trail, 0x40, 0xfc) || trail === 0x7f) continue;
    if (within(lead, 0x81, 0x83) || within(lead, 0x88, 0x98)) score += 1;
    i += 1;
  }
  return score;
}

function gbkScore(bytes: Uint8Array): number {
  let score = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    const lead = bytes[i];
    if (lead < 0x80) continue;
    i += 1;
    const common = within(lead, 0xb0, 0xd7) || within(lead, 0xa1, 0xa3);
    if (common && within(bytes[i] ?? 0, 0xa1, 0xfe)) score += 1;
  }
  return score;
}

/** Drops the byte-order mark and NUL bytes and turns CRLF / CR line ends into LF. */
export function normalizeSubtitleText(text: string): string {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return body.split(String.fromCharCode(0)).join('').replace(/\r\n?/g, '\n');
}

const CLOCK = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?`;
/** A whole line that is a cue's timing, with "-->" or the broken "->"; VTT settings may follow. */
const TIMING_LINE = new RegExp(String.raw`^(\s*)(${CLOCK})\s*(-->|->)\s*(${CLOCK})(\s.*)?$`);

/** A clock a subtitle tool could have written: seconds below 60, and minutes too when hours lead. */
function realClock(value: string): boolean {
  const [seconds, minutes, hours] = value.replace(',', '.').split(':').map(Number).reverse();
  return seconds < 60 && (hours === undefined || minutes < 60);
}

/** What stands between two cues: a blank line or a cue number. */
const betweenCues = (line: string) => /^\s*\d*\s*$/.test(line);

/** A "->" line opens a cue when its clock has milliseconds, or it follows a blank line or cue number. */
function looksLikeCueStart(start: string, previous: string | undefined): boolean {
  return /[,.]\d/.test(start) || previous === undefined || betweenCues(previous);
}

/**
 * Repairs the timing lines of a dropped .srt / .vtt before it becomes the transcript, so the
 * transcript parser (shared with pasted text, and left as it was) reads every cue:
 * - a whole timing line with "->" gets "-->";
 * - a cue whose time cannot be real (99:99:99) loses its timing line, and its text joins the cue
 *   before it instead of being dropped.
 * Only whole lines change, so "0:30 -> 1:00" inside a sentence stays as it is.
 */
export function repairSubtitleCues(text: string): string {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const match = line.match(TIMING_LINE);
    if (!match) {
      out.push(line);
      continue;
    }
    const [, indent, start, arrow, end, rest = ''] = match;
    if (!realClock(start) || !realClock(end)) {
      // Drop the blank line and cue number in between, so the text continues the previous cue.
      while (out.length && betweenCues(out[out.length - 1])) out.pop();
      continue;
    }
    // "0:30 -> 1:00" alone on a line inside a cue is the cue's text, not a broken timing line.
    const broken = arrow === '->' && looksLikeCueStart(start, out[out.length - 1]);
    out.push(broken ? `${indent}${start} --> ${end}${rest}` : line);
  }
  return out.join('\n');
}

/** The transcript a dropped file gives: decoded, and for .srt / .vtt with its timing lines repaired. */
export function subtitleTranscript(name: string, input: ArrayBuffer | Uint8Array): string {
  const text = decodeSubtitleBytes(input);
  return /\.(srt|vtt)$/i.test((name || '').trim()) ? repairSubtitleCues(text) : text;
}

const EDGE_LINES = 3;

/** A line that carries words: not a cue number, a timing line or the WEBVTT header. */
function wordLine(line: string): boolean {
  return !!line && !/^\d+$/.test(line) && line !== 'WEBVTT' && !TIMING_LINE.test(line);
}

/** A text's lines from either end, read one by one. */
function* linesOf(text: string, fromEnd: boolean): Generator<string> {
  if (fromEnd) {
    // end > 0: lastIndexOf with a negative start would find a break at 0 again, forever.
    for (let end = text.length; end > 0; ) {
      const start = text.lastIndexOf('\n', end - 1);
      yield text.slice(start + 1, end);
      end = start;
    }
    return;
  }
  for (let at = 0, end = 0; end >= 0; at = end + 1) {
    end = text.indexOf('\n', at);
    yield text.slice(at, end < 0 ? undefined : end);
  }
}

/** Up to `max` lines with words from the start (or the end), and whether that was all of them. */
function wordLinesFrom(
  text: string,
  max: number,
  fromEnd = false,
): { lines: string[]; all: boolean } {
  const lines: string[] = [];
  for (const raw of linesOf(text, fromEnd)) {
    const line = raw.trim();
    if (!wordLine(line)) continue;
    if (lines.length === max) return { lines, all: false };
    lines.push(line);
  }
  return { lines, all: true };
}

/**
 * Whether the transcript field still holds the dropped file's text: edits inside it keep the file's
 * name; emptying the field, or pasting a different text over it, drops the name (and the title).
 * Cue numbers and timing lines are the same in every file and are not compared. A long file is the
 * same while its first or its last three lines with words are; a short one while at least half of
 * its lines with words are still there. Only the ends of a long file are read, so typing in a large
 * file stays cheap.
 */
export function keepsSubtitleText(loaded: string, current: string): boolean {
  if (!(current || '').trim() || !(loaded || '').trim()) return false;
  const short = wordLinesFrom(loaded, EDGE_LINES * 2);
  if (short.all) {
    const now = new Set(wordLinesFrom(current, EDGE_LINES * 20).lines);
    const kept = short.lines.filter((line) => now.has(line)).length;
    return kept > 0 && kept * 2 >= short.lines.length;
  }
  const same = (fromEnd: boolean) =>
    wordLinesFrom(loaded, EDGE_LINES, fromEnd).lines.join('\n') ===
    wordLinesFrom(current, EDGE_LINES, fromEnd).lines.join('\n');
  return same(false) || same(true);
}

/**
 * Whether a drag over the transcript field may carry subtitle files. While dragging, browsers give
 * only MIME types: .srt and .txt come as '' or text/…, .vtt as text/vtt; audio, video and images are
 * left alone, so dropping media there does what it did before.
 */
export function mayCarrySubtitles(items: readonly { kind: string; type: string }[]): boolean {
  return items.some(
    ({ kind, type }) =>
      kind === 'file' && (!type || type.startsWith('text/') || /subrip/i.test(type)),
  );
}

/**
 * A job from a dropped subtitle file keeps the file's name when the result brings no title of its
 * own (transcript-only), instead of auto-rename falling back on the note body's first line.
 */
export function titleFromSubtitleFile<T extends { video_title?: string }>(
  result: T,
  job: { title: string; subtitleFile?: string },
): T {
  if (job.subtitleFile && !result.video_title?.trim() && job.title.trim()) {
    result.video_title = job.title;
  }
  return result;
}
