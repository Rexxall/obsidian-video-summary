import { youTubeVideoId } from './NoteStyle';

/**
 * A time link in a video note ([01:20](https://www.youtube.com/watch?v=…&t=80)) points at the
 * note's own video. Returns the second to play, or null when the link is to another video, has no
 * time, or is not a video link the read-along player can play.
 */
export function timestampForNote(href: string, noteVideoUrl: string | undefined): number | null {
  const seconds = secondsInLink(href);
  if (seconds === null || !noteVideoUrl) return null;
  const linkVideo = videoKey(href);
  return linkVideo && linkVideo === videoKey(noteVideoUrl) ? seconds : null;
}

/** youtube:<id> or bilibili:<BV id>[:p<n>], so two links to the same video compare equal. */
function videoKey(url: string): string | null {
  const youTube = youTubeVideoId(url);
  if (youTube) return `youtube:${youTube}`;
  try {
    const parsed = new URL(url);
    if (!/(^|\.)bilibili\.com$/.test(parsed.hostname)) return null;
    const bvid = /^\/video\/(BV[0-9A-Za-z]+)/.exec(parsed.pathname)?.[1];
    if (!bvid) return null;
    const page = parsed.searchParams.get('p');
    return `bilibili:${bvid}${page && page !== '1' ? `:p${page}` : ''}`;
  } catch {
    return null;
  }
}

/** The t= (or start=) of a link in seconds: 80, 80s, 1m20s or 1h2m3s. */
function secondsInLink(href: string): number | null {
  let value: string | null = null;
  try {
    const parsed = new URL(href);
    value = parsed.searchParams.get('t') ?? parsed.searchParams.get('start');
    if (value === null && parsed.hash) value = new URLSearchParams(parsed.hash.slice(1)).get('t');
  } catch {
    return null;
  }
  if (value === null) return null;
  if (/^\d+(\.\d+)?s?$/.test(value)) return Math.floor(Number.parseFloat(value));
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!parts || !value) return null;
  return Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0);
}
