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
  const subtitles: T[] = [];
  const others: T[] = [];
  for (const file of files) (isSubtitleFileName(file.name) ? subtitles : others).push(file);
  return { subtitles, others };
}

/** The note's title: the file name without its folder and extension. */
export function subtitleTitle(name: string): string {
  const base = (name || '').split(/[\\/]/).pop() || '';
  return base.replace(SUBTITLE_EXTENSION, '').trim() || base;
}

function decodeWith(label: string, bytes: Uint8Array, fatal: boolean): string | null {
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
  let text: string | null = null;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = decodeWith('utf-16le', bytes, false);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = decodeWith('utf-16be', bytes, false);
  text ??=
    decodeWith('utf-8', bytes, true) ??
    legacyText(decodeWith('shift_jis', bytes, true), decodeWith('gb18030', bytes, true), bytes) ??
    decodeWith('gb18030', bytes, false) ??
    decodeWith('utf-8', bytes, false) ??
    '';
  return normalizeSubtitleText(text);
}

/**
 * Many byte runs are valid in both Shift_JIS and GBK. Each reading is scored by how many of its
 * characters come from the everyday part of its table: Shift_JIS kana and level-1 kanji (minus
 * half-width katakana, which GBK text turns into), GB2312 level-1 hanzi. Ties go by kana.
 */
function legacyText(sjis: string | null, gb: string | null, bytes: Uint8Array): string | null {
  if (sjis === null) return gb;
  if (gb === null) return sjis;
  const { sjisScore, gbScore } = legacyScores(bytes);
  if (sjisScore !== gbScore) return sjisScore > gbScore ? sjis : gb;
  const kana = (sjis.match(/[\u3040-\u30ff]/g) ?? []).length;
  const halfWidth = (sjis.match(/[\uff61-\uff9f]/g) ?? []).length;
  return kana > halfWidth ? sjis : gb;
}

function legacyScores(bytes: Uint8Array): { sjisScore: number; gbScore: number } {
  let sjisScore = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b < 0x80) continue;
    if (b >= 0xa1 && b <= 0xdf) {
      sjisScore -= 1;
      continue;
    }
    const trail = bytes[i + 1] ?? 0;
    if (trail >= 0x40 && trail <= 0xfc && trail !== 0x7f) {
      if (b === 0x81 || b === 0x82 || b === 0x83 || (b >= 0x88 && b <= 0x98)) sjisScore += 1;
      i += 1;
    }
  }
  let gbScore = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b < 0x80) continue;
    const trail = bytes[i + 1] ?? 0;
    if (((b >= 0xb0 && b <= 0xd7) || (b >= 0xa1 && b <= 0xa3)) && trail >= 0xa1 && trail <= 0xfe) {
      gbScore += 1;
    }
    i += 1;
  }
  return { sjisScore, gbScore };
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
  const parts = value.replace(',', '.').split(':').map(Number);
  if (parts[parts.length - 1] >= 60) return false;
  return !(parts.length === 3 && parts[1] >= 60);
}

/** A "->" line opens a cue when its clock has milliseconds, or it follows a blank line or cue number. */
function looksLikeCueStart(start: string, previous: string | undefined): boolean {
  return (
    /[,.]\d/.test(start) ||
    previous === undefined ||
    !previous.trim() ||
    /^\s*\d+\s*$/.test(previous)
  );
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
      while (
        out.length &&
        (!out[out.length - 1].trim() || /^\s*\d+\s*$/.test(out[out.length - 1]))
      ) {
        out.pop();
      }
      continue;
    }
    if (arrow === '->' && !looksLikeCueStart(start, out[out.length - 1])) {
      // "0:30 -> 1:00" alone on a line inside a cue is the cue's text, not a broken timing line.
      out.push(line);
      continue;
    }
    out.push(arrow === '->' ? `${indent}${start} --> ${end}${rest}` : line);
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

/** Up to `max` lines with words from the start (or the end), and whether that was all of them. */
function wordLinesFrom(
  text: string,
  max: number,
  fromEnd: boolean,
): { lines: string[]; all: boolean } {
  const lines: string[] = [];
  if (!fromEnd) {
    for (let at = 0; at <= text.length; ) {
      const end = text.indexOf('\n', at);
      const line = text.slice(at, end < 0 ? text.length : end).trim();
      if (wordLine(line)) {
        if (lines.length === max) return { lines, all: false };
        lines.push(line);
      }
      if (end < 0) break;
      at = end + 1;
    }
    return { lines, all: true };
  }
  // end > 0: lastIndexOf with a negative start would find a break at 0 again, forever.
  for (let end = text.length; end > 0; ) {
    const start = text.lastIndexOf('\n', end - 1);
    const line = text.slice(start + 1, end).trim();
    if (wordLine(line)) {
      if (lines.length === max) return { lines, all: false };
      lines.unshift(line);
    }
    if (start < 0) break;
    end = start;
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
  const short = wordLinesFrom(loaded, EDGE_LINES * 2, false);
  if (short.all) {
    if (short.lines.length === 0) return false;
    const now = new Set(wordLinesFrom(current, EDGE_LINES * 20, false).lines);
    const kept = short.lines.filter((line) => now.has(line)).length;
    return kept * 2 >= short.lines.length;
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
  const files = items.filter((item) => item.kind === 'file');
  return (
    files.length > 0 &&
    files.some((item) => !item.type || item.type.startsWith('text/') || /subrip/i.test(item.type))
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
