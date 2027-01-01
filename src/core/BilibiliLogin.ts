/**
 * Scan-to-log-in for Bilibili, the same QR flow as bilibili.com's own login page.
 *
 * The login cookie is handed straight to the user's own backend (yt-dlp needs it for subtitles
 * and Bilibili's AI subtitles); the plugin does not keep it.
 */
import { requestUrl } from 'obsidian';

import { tr } from '../utils/i18n';
import { asRecord, isRecord, scalarText } from '../utils/json';
import { cookiesFromLoginUrl } from './BilibiliCookies';

const GENERATE_URL = 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate';
const POLL_URL = 'https://passport.bilibili.com/x/passport-login/web/qrcode/poll';
const HEADERS = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.bilibili.com/' };

export interface QrLoginTicket {
  /** What the QR code encodes. */
  url: string;
  key: string;
}

type QrLoginState =
  | { state: 'waiting' }
  | { state: 'scanned' }
  | { state: 'expired' }
  | { state: 'done'; cookies: string }
  | { state: 'error'; message: string };

/** Bilibili's answer: its HTTP status, and the data when it gave some. */
async function ask(url: string) {
  const response = await requestUrl({ url, headers: HEADERS, throw: false });
  const { data } = asRecord(response.json);
  return { status: response.status, data: response.status === 200 && isRecord(data) ? data : null };
}

export async function startQrLogin(): Promise<QrLoginTicket> {
  const { status, data } = await ask(GENERATE_URL);
  if (typeof data?.url !== 'string') throw new Error(`B 站没有返回二维码（HTTP ${status}）`);
  return { url: data.url, key: scalarText(data.qrcode_key) };
}

export async function pollQrLogin(key: string): Promise<QrLoginState> {
  const { status, data } = await ask(`${POLL_URL}?qrcode_key=${encodeURIComponent(key)}`);
  const error = (message: string) => ({ state: 'error' as const, message });
  if (!data) {
    return error(tr(`B 站登录接口返回 HTTP ${status}`, `Bilibili login answered HTTP ${status}`));
  }
  switch (Number(data.code)) {
    case 86101:
      return { state: 'waiting' };
    case 86090:
      return { state: 'scanned' };
    case 86038:
      return { state: 'expired' };
    case 0: {
      const cookies = cookiesFromLoginUrl(scalarText(data.url), Date.now() / 1000);
      if (cookies) return { state: 'done', cookies };
      return error(
        tr(
          'B 站确认了登录，但没有给出登录 cookie。',
          'Bilibili confirmed the login but gave no login cookie.',
        ),
      );
    }
    default:
      return error(scalarText(data.message) || tr('未知状态', 'Unknown state'));
  }
}
