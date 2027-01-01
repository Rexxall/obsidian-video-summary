import { tr } from '../utils/i18n';

/** Which platform a link belongs to. Kept free of Obsidian imports so it can be tested in Node. */
const HOSTS: Array<[string, string[]]> = [
  ['bilibili', ['bilibili.com', 'b23.tv']],
  ['youtube', ['youtube.com', 'youtu.be']],
  ['douyin', ['douyin.com', 'iesdouyin.com']],
  ['tiktok', ['tiktok.com']],
  ['xiaohongshu', ['xiaohongshu.com', 'xhslink.com', 'xhslink.cn', 'xhs.cn']],
  // Matched on the host: 'x.com' and 't.co' sit inside many other addresses.
  ['x', ['x.com', 'twitter.com', 't.co']],
  ['wechat', ['mp.weixin.qq.com']],
];

/**
 * Well-known video sites the backend does not take ("Unsupported video platform"). Their pages
 * are players, not articles: reading one would summarise the page around the video.
 */
const OTHER_VIDEO_HOSTS = [
  'vimeo.com',
  'dailymotion.com',
  'dai.ly',
  'twitch.tv',
  'kick.com',
  'nicovideo.jp',
  'nico.ms',
  'rumble.com',
  'odysee.com',
  'bitchute.com',
  'streamable.com',
  'loom.com',
  'fb.watch',
  'vkvideo.ru',
  'youku.com',
  'iqiyi.com',
  'v.qq.com',
  'ixigua.com',
  'kuaishou.com',
  'acfun.cn',
];

function parseLink(url: string): URL | null {
  const text = url.trim();
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
}

function hostOf(url: string): string {
  return parseLink(url)?.hostname.toLowerCase() ?? '';
}

export function onHost(host: string, entry: string): boolean {
  return host === entry || host.endsWith(`.${entry}`);
}

export function detectPlatform(url: string): string {
  const host = hostOf(url);
  if (!host) return 'other';
  for (const [platform, hosts] of HOSTS) {
    if (hosts.some((entry) => onHost(host, entry))) return platform;
  }
  return 'other';
}

/** A video site's own articles: its blog, news, help and encyclopedia are pages to read. */
const ARTICLE_SUBDOMAINS = new Set([
  'blog',
  'news',
  'help',
  'support',
  'docs',
  'dev',
  'developer',
  'developers',
  'dic',
  'press',
]);
const ARTICLE_PATHS = /^\/(blog|news|help|support|docs|press)(\/|$)/i;

/** A video site outside the platforms above: the backend turns it down, and it is not a page. */
export function isOtherVideoSite(url: string): boolean {
  const link = parseLink(url);
  const host = link?.hostname.toLowerCase() ?? '';
  const entry = host && OTHER_VIDEO_HOSTS.find((item) => onHost(host, item));
  if (!link || !entry) return false;
  const sub = host.slice(0, -entry.length).split('.').filter(Boolean);
  if (sub.some((label) => ARTICLE_SUBDOMAINS.has(label))) return false;
  return !ARTICLE_PATHS.test(link.pathname);
}

export function platformLabel(platform?: string): string {
  switch (platform) {
    case 'bilibili':
      return tr('B站', 'Bilibili');
    case 'youtube':
      return 'YouTube';
    case 'douyin':
      return tr('抖音', 'Douyin');
    case 'tiktok':
      return 'TikTok';
    case 'xiaohongshu':
      return tr('小红书', 'Xiaohongshu');
    case 'x':
      return 'X';
    case 'wechat':
      return tr('公众号', 'WeChat');
    case 'local':
      return tr('本地文件', 'Local file', 'ローカルファイル');
    default:
      return tr('链接', 'Link');
  }
}

/**
 * What a job came from, for its row and detail: the platform when it has one, otherwise what
 * was pasted. A pasted transcript has no platform and used to read "Link".
 */
export function jobSourceLabel(job: {
  platform?: string;
  input?: {
    url?: string;
    sourceUrl?: string;
    transcript?: string;
    localFile?: string;
    localFiles?: string[];
  };
}): string {
  const input = job.input;
  if (!job.platform && input && !input.url && !input.sourceUrl) {
    if (input.localFile || input.localFiles?.length)
      return tr('本地文件', 'Local file', 'ローカルファイル');
    if (input.transcript) return tr('文稿', 'Transcript', '文字起こし');
  }
  return platformLabel(job.platform);
}

/** The same label for a note in the library: a note without a link came from a transcript or a file. */
export function entrySourceLabel(entry: {
  link?: string;
  platform?: string;
  localFile?: boolean;
}): string {
  if (!entry.link) {
    return entry.localFile
      ? tr('本地文件', 'Local file', 'ローカルファイル')
      : tr('文稿', 'Transcript', '文字起こし');
  }
  return platformLabel(entry.platform);
}
