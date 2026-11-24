/** Which platform a link belongs to. Kept free of Obsidian imports so it can be tested in Node. */
const HOSTS: Array<[string, string[]]> = [
  ['bilibili', ['bilibili.com', 'b23.tv']],
  ['youtube', ['youtube.com', 'youtu.be']],
  ['douyin', ['douyin.com', 'iesdouyin.com']],
  ['tiktok', ['tiktok.com']],
  ['xiaohongshu', ['xiaohongshu.com', 'xhslink.com', 'xhs.cn']],
  // Matched on the host: 'x.com' and 't.co' sit inside many other addresses.
  ['x', ['x.com', 'twitter.com', 't.co']],
  ['wechat', ['mp.weixin.qq.com']],
];

export function detectPlatform(url: string): string {
  const text = url.trim();
  let host = '';
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`).hostname;
  } catch {
    return 'other';
  }
  host = host.toLowerCase();
  for (const [platform, hosts] of HOSTS) {
    if (hosts.some((entry) => host === entry || host.endsWith(`.${entry}`))) return platform;
  }
  return 'other';
}
