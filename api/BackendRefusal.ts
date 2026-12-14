import { tr } from '../utils/i18n';
import { isRecord } from '../utils/json';

/**
 * A request the backend turned down: HTTP 400 or 422 with
 * `{ ok: false, code, error, host?, platform? }` (backend/README.md, "Calling the webhook
 * directly"). Backends imported before the reason codes never send this shape.
 */
export interface BackendRefusal {
  code: string;
  error: string;
  host: string;
  platform: string;
}

/**
 * A refusal, kept as its own type up to the caller: the message is already the one to show
 * (error formatting passes it through), and retrying cannot change the answer, so retry logic
 * never repeats it whatever words the message holds.
 */
export class BackendRefusalError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'BackendRefusalError';
    this.code = code;
    this.status = status;
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** The platforms the backend names; any other value is treated as no platform. */
const KNOWN_PLATFORMS = new Set([
  'youtube',
  'bilibili',
  'douyin',
  'tiktok',
  'xiaohongshu',
  'x',
  'wechat',
]);

export function knownPlatform(value: unknown): string {
  const platform = text(value);
  return KNOWN_PLATFORMS.has(platform) ? platform : '';
}

/** A host name of at most 100 characters made of DNS labels; anything else is treated as none. */
const HOST_NAME =
  /^(?=.{1,100}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

function hostName(value: unknown): string {
  const host = text(value);
  return HOST_NAME.test(host) ? host : '';
}

/** The refusal in a 4xx body, or null when the body is not one (then nothing changes). */
export function readRefusal(status: number, body: string): BackendRefusal | null {
  if (status < 400 || status > 499 || !body) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.ok !== false) return null;
  const code = text(parsed.code);
  if (!code) return null;
  return {
    code,
    error: text(parsed.error),
    host: hostName(parsed.host),
    platform: knownPlatform(parsed.platform),
  };
}

function siteName(platform: string): string {
  switch (platform) {
    case 'bilibili':
      return tr('B 站', 'Bilibili', 'bilibili');
    case 'youtube':
      return 'YouTube';
    case 'douyin':
      return tr('抖音', 'Douyin', 'Douyin');
    case 'tiktok':
      return 'TikTok';
    case 'xiaohongshu':
      return tr('小红书', 'Xiaohongshu', '小紅書');
    case 'x':
      return 'X';
    case 'wechat':
      return tr('公众号', 'WeChat', 'WeChat');
    default:
      return platform;
  }
}

/**
 * Where to give the backend a sign-in for a platform. Bilibili has the QR login in settings;
 * Douyin and X have a sync button in the browser extension; the others have neither, so the
 * cookies folder (Settings → Advanced → Cookies) is the way.
 */
export function needsCookiesHint(value: string): string {
  const platform = knownPlatform(value);
  switch (platform) {
    case 'bilibili':
      return tr(
        'B 站要登录后才给这条视频。在设置的“哔哩哔哩登录”里点“扫码登录”，用手机客户端扫码后再重试。',
        'Bilibili wants a signed-in viewer for this video. In settings, press Scan to log in under Bilibili login, scan it with the Bilibili app, then retry.',
        'この動画は bilibili にログインしないと見られません。設定の「Bilibili login」で「Scan to log in」を押し、bilibili アプリで QR コードを読み取ってから、もう一度お試しください。',
      );
    case 'douyin':
      return tr(
        '抖音要求登录后才给这条视频。在 Chrome 里登录 douyin.com，然后在浏览器扩展的设置里点“抖音登录 · 同步”，再重试。',
        'Douyin wants a signed-in viewer for this video. Sign in at douyin.com in Chrome, press Douyin sign-in · Sync in the browser extension settings, then retry.',
        'この動画は Douyin にログインしないと見られません。Chrome で douyin.com にログインし、ブラウザ拡張の設定で「Douyin ログイン」の「同期」を押してから、もう一度お試しください。',
      );
    case 'x':
      return tr(
        'X 要登录后才给这条视频。在 Chrome 里登录 x.com，然后在浏览器扩展的设置里点“X 登录 · 同步”，再重试。',
        'X wants a signed-in viewer for this video. Sign in at x.com in Chrome, press X sign-in · Sync in the browser extension settings, then retry.',
        'この動画は X にログインしないと見られません。Chrome で x.com にログインし、ブラウザ拡張の設定で「X ログイン」の「同期」を押してから、もう一度お試しください。',
      );
  }
  // The backend keeps a cookies file for these three (backend/workflows/video-summary.json).
  if (platform === 'youtube' || platform === 'tiktok' || platform === 'xiaohongshu') {
    const name = siteName(platform);
    const file = `${platform}_cookies.txt`;
    return tr(
      `${name} 要登录后才给这条视频，插件没有它的登录同步。从浏览器导出 ${file}，放进后端文件夹的 cookies 目录（设置 → 高级 → Cookies 管理），再重试。`,
      `${name} wants a signed-in viewer for this video, and the plugin has no sign-in sync for it. Export ${file} from your browser into the cookies folder inside the backend folder (Settings → Advanced → Cookies), then retry.`,
      `この動画は ${name} にログインしないと見られず、プラグインにはそのログイン同期がありません。ブラウザから ${file} を書き出してバックエンドフォルダ内の cookies フォルダ（設定 → Advanced → Cookies）に置き、もう一度お試しください。`,
    );
  }
  return tr(
    '这个网站要登录后才给这条视频。从浏览器导出它的 cookies.txt，放进后端文件夹的 cookies 目录（设置 → 高级 → Cookies 管理），再重试。',
    'This site wants a signed-in viewer for this video. Export its cookies.txt from your browser into the cookies folder inside the backend folder (Settings → Advanced → Cookies), then retry.',
    'この動画はサイトにログインしないと見られません。ブラウザから cookies.txt を書き出してバックエンドフォルダ内の cookies フォルダ（設定 → Advanced → Cookies）に置き、もう一度お試しください。',
  );
}

/** What to tell the user about a refusal, or null for a code this plugin does not know. */
export function refusalMessage(refusal: BackendRefusal): string | null {
  switch (refusal.code) {
    case 'unsupported_link': {
      if (refusal.platform) {
        const name = siteName(refusal.platform);
        if (refusal.platform === 'x') {
          return tr(
            '这个 X 链接不是一条帖子。打开带视频的那条帖子，复制它的链接（地址里有 /status/）再试。',
            'This X link is not a single post. Open the post with the video and copy its link (it has /status/ in it).',
            'この X のリンクは 1 件のポストを指していません。動画のあるポストを開いて、そのリンク（/status/ を含むもの）をコピーしてください。',
          );
        }
        return tr(
          `这是${name}的链接，但不是单条视频的页面。打开要总结的那条视频，复制它的链接再试。`,
          `This is a ${name} link, but not the page of one video. Open the video you want summarized and copy its link.`,
          `${name} のリンクですが、動画 1 本のページではありません。要約したい動画を開いて、そのページのリンクをコピーしてください。`,
        );
      }
      if (refusal.host) {
        return tr(
          `后端不支持 ${refusal.host} 的链接。能处理的网站见设置 → 高级 → 各平台说明；这条可以把文稿贴进侧栏。`,
          `Links from ${refusal.host} are not supported by the backend. Settings → Advanced → Platforms lists the sites it takes; for this one, paste the transcript into the side panel.`,
          `${refusal.host} のリンクにはバックエンドが対応していません。対応サイトは設定 → Advanced → Platforms にあります。この動画は文字起こしをサイドパネルに貼り付けてください。`,
        );
      }
      return tr(
        '后端不支持这个链接。能处理的网站见设置 → 高级 → 各平台说明；这条可以把文稿贴进侧栏。',
        'The backend does not take this link. Settings → Advanced → Platforms lists the sites it takes; for this one, paste the transcript into the side panel.',
        'このリンクにはバックエンドが対応していません。対応サイトは設定 → Advanced → Platforms にあります。この動画は文字起こしをサイドパネルに貼り付けてください。',
      );
    }
    case 'invalid_link':
      return tr(
        '这个链接的格式用不了：要以 https:// 开头，不能带端口号或用户名。从浏览器地址栏重新复制完整链接再试。',
        'This link is not in a form the backend takes: it must start with https:// and have no port number or user name. Copy the full link again from the browser address bar.',
        'このリンクは形式が合わず使えません。https:// で始まり、ポート番号やユーザー名を含まないリンクを、ブラウザのアドレスバーからコピーし直してください。',
      );
    case 'short_link_failed':
      return tr(
        '短链打不开，可能已经失效。在浏览器里打开它，复制地址栏里的完整链接再试。',
        'The short link did not lead to a video page; it may have expired. Open it in a browser and copy the full link from the address bar.',
        '短縮リンクから動画ページを開けませんでした。期限切れかもしれないので、ブラウザで開いてアドレスバーの完全なリンクをコピーしてください。',
      );
    case 'needs_cookies':
      return needsCookiesHint(refusal.platform);
    case 'missing_input':
      return tr(
        '这次请求里既没有链接，也没有文稿。在笔记里放上视频链接或文稿，再处理。',
        'The request had neither a link nor a transcript. Put a video link or a transcript in the note, then process it again.',
        'リンクも文字起こしも送られていません。ノートに動画のリンクか文字起こしを入れてから、もう一度処理してください。',
      );
    default:
      return null;
  }
}

/**
 * What the connection test says about a refusal, or null for a code this plugin does not know.
 * The test request carries no link or transcript on purpose; `missing_input` means the workflow
 * treated it as a normal job instead of taking its test branch.
 */
export function connectionRefusalMessage(refusal: BackendRefusal): string | null {
  if (refusal.code === 'missing_input') {
    return tr(
      '后端把连接测试当成了普通处理，要链接或文稿，说明工作流没有走到测试分支。在 n8n 里重新导入或更新到插件仓库里最新的工作流，再测一次。',
      'The backend treated the connection test as a normal job and asked for a link or a transcript, so the workflow did not take its test branch. In n8n, import or update to the latest workflow from the plugin repository, then test again.',
      'バックエンドが接続テストを通常の処理として扱い、リンクか文字起こしを求めました。ワークフローがテスト用の分岐に進んでいないので、n8n でプラグインのリポジトリにある最新のワークフローを読み込み直すか更新してから、もう一度テストしてください。',
    );
  }
  return refusalMessage(refusal);
}
