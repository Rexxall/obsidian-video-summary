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
 * Shift_JIS is tried strictly before GB18030, which accepts almost any bytes.
 */
export function decodeSubtitleBytes(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let text: string | null = null;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = decodeWith('utf-16le', bytes, false);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = decodeWith('utf-16be', bytes, false);
  text ??=
    decodeWith('utf-8', bytes, true) ??
    decodeWith('shift_jis', bytes, true) ??
    decodeWith('gb18030', bytes, false) ??
    decodeWith('utf-8', bytes, false) ??
    '';
  return normalizeSubtitleText(text);
}

/** Drops the byte-order mark and NUL bytes and turns CRLF / CR line ends into LF. */
export function normalizeSubtitleText(text: string): string {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return body.split(String.fromCharCode(0)).join('').replace(/\r\n?/g, '\n');
}
