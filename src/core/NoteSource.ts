import { VideoUtils } from '../utils/VideoUtils';
import type { NoteSource } from './NoteRecords';

/**
 * Where a note says its video comes from, read the way processing reads it: the `link` property
 * (a single link or a list), the older link properties, a video link in the note's text, then a
 * local file. Shared by processing and by NoteRecords, so a note that processes from a source is
 * also recognised by it.
 */
export function noteSourceFrom(
  frontmatter: Record<string, unknown> | undefined,
  bodyUrl?: string,
): NoteSource | undefined {
  const url = propertyVideoUrl(frontmatter) || bodyUrl;
  if (url) return { url };
  const local = frontmatter?.local_file;
  if (typeof local === 'string') {
    const first = local
      .split(',')
      .map((name) => name.trim())
      .find(Boolean);
    if (first) return { local_file: first };
  }
  return undefined;
}

/** The first video link in the note's properties. */
export function propertyVideoUrl(
  frontmatter: Record<string, unknown> | undefined,
): string | undefined {
  for (const field of ['link', 'video_url', 'source_url', 'url']) {
    const value = frontmatter?.[field];
    const candidates = Array.isArray(value) ? value : [value];
    for (const candidate of candidates) {
      if (typeof candidate !== 'string') continue;
      const trimmed = candidate.trim();
      if (VideoUtils.isValidVideoUrl(trimmed)) return trimmed;
    }
  }
  return undefined;
}

/** The first video link in a note's text below its properties. */
export function bodyVideoUrl(content: string): string | undefined {
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  for (const raw of body.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/g) ?? []) {
    const url = raw.replace(/[),.;:!?'"\]]+$/, '');
    if (VideoUtils.isValidVideoUrl(url)) return url;
  }
  return undefined;
}
