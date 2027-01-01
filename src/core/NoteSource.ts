import { propertyText } from '../utils/noteProperties';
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
  const [first] = propertyText(frontmatter?.local_file)
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return first ? { local_file: first } : undefined;
}

/** The first video link in the note's properties. */
function propertyVideoUrl(frontmatter: Record<string, unknown> | undefined): string | undefined {
  return ['link', 'video_url', 'source_url', 'url']
    .flatMap((field) => frontmatter?.[field])
    .map(propertyText)
    .find((url) => VideoUtils.isValidVideoUrl(url));
}

/** The first video link in a note's text below its properties. */
export function bodyVideoUrl(content: string): string | undefined {
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  return (body.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/g) ?? [])
    .map((url) => url.replace(/[),.;:!?'"\]]+$/, ''))
    .find((url) => VideoUtils.isValidVideoUrl(url));
}
