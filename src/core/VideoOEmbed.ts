import { asRecord } from '../utils/json';
import { propertyText } from '../utils/noteProperties';
import { titleForUrl } from './InputParser';
import { youTubeVideoId } from './NoteStyle';

/** What YouTube's public oEmbed endpoint tells about a video: no key, no page scraping. */
export interface OEmbedInfo {
  title?: string;
  author?: string;
}

/** A title the plugin made up from the link (YouTube视频_<id>), not the video's own. */
export function isPlaceholderTitle(title: string | undefined, url: string | undefined): boolean {
  const text = (title || '').trim();
  if (!text) return true;
  if (!url) return false;
  // The inbox and the link parser name a note after the video id (YouTube视频_<id>,
  // "YouTube <id>"); a video's own title does not carry its id.
  const id = youTubeVideoId(url);
  return text === titleForUrl(url) || (!!id && text.includes(id));
}

/**
 * The title and channel of a YouTube video, or {} when the link is not YouTube, the video is
 * private, or the request fails. Never throws.
 */
export async function youTubeOEmbed(
  url: string | undefined,
  get: (endpoint: string) => Promise<unknown>,
): Promise<OEmbedInfo> {
  const id = youTubeVideoId(url);
  if (!id) return {};
  const endpoint = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(
    `https://www.youtube.com/watch?v=${id}`,
  )}`;
  try {
    const reply = asRecord(await get(endpoint));
    const title = propertyText(reply.title);
    const author = propertyText(reply.author_name);
    return { ...(title && { title }), ...(author && { author }) };
  } catch {
    return {};
  }
}

/** YouTube will not play this video outside its own site: it is gone, or its owner does not allow it. */
export function refusedByYouTube(message: Record<string, unknown>): boolean {
  return message.event === 'onError' && [100, 101, 150].includes(Number(message.info));
}
