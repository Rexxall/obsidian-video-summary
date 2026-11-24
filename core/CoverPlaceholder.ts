/**
 * YouTube 的 mqdefault/hqdefault 正常是 16:9；视频没有封面（或已删除）时，
 * 同一个地址会返回一张 120×90 的灰色占位图。侧栏把它当作没有封面，改显示平台图标。
 */
export function isPlaceholderCover(url: string, width: number, height: number): boolean {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return /(^|\.)ytimg\.com$/.test(host) && width === 120 && height === 90;
}

/** YouTube's sizes, largest first. maxresdefault and sddefault exist only for some videos. */
const YOUTUBE_SIZES = ['maxresdefault', 'sddefault', 'hqdefault'];

/**
 * The next smaller YouTube cover to try when one does not load, or null. Videos uploaded below
 * 720p have no maxresdefault: the address answers 404 (or the grey stand-in) while the smaller
 * ones are there.
 */
export function smallerCover(url: string): string | null {
  const match = /^(https:\/\/i\d?\.ytimg\.com\/vi(?:_webp)?\/[\w-]+\/)(\w+)(\.(?:jpg|webp))$/.exec(
    url,
  );
  if (!match) return null;
  const at = YOUTUBE_SIZES.indexOf(match[2]);
  if (at < 0 || at === YOUTUBE_SIZES.length - 1) return null;
  return `${match[1]}${YOUTUBE_SIZES[at + 1]}${match[3]}`;
}
