/** Bilibili link parsing and frame picking, free of Obsidian imports so they can be tested. */
import { asArray, isRecord, type JsonRecord } from '../utils/json';

export interface BilibiliRef {
  bvid: string;
  part: number;
}

/** The video and part a Bilibili link points to, or null. */
export function bilibiliRef(url: string | undefined): BilibiliRef | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!/(^|\.)bilibili\.com$/.test(parsed.hostname)) return null;
    const match = parsed.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})/);
    if (!match) return null;
    const part = Number(parsed.searchParams.get('p')) || 1;
    return { bvid: match[1], part: part > 0 ? part : 1 };
  } catch {
    return null;
  }
}

/** One frame inside a Bilibili preview sheet, as the browser extension found it on the page. */
interface SheetFrame {
  u: string;
  x: number;
  y: number;
  w: number;
  h: number;
  t: number;
}

const BILIBILI_IMAGE = /^https:\/\/[\w.-]+\.hdslb\.com\/[\w/.-]+\.(jpe?g|png|webp)$/i;

/** A Bilibili picture address the plugin may download: https, on Bilibili's image host. */
export function isBilibiliImage(url: string | undefined): boolean {
  return BILIBILI_IMAGE.test(String(url || '').replace(/^http:\/\//, 'https://'));
}

/** A full-size frame the extension took on the page: its second and the JPEG bytes. */
export interface FrameImage {
  t: number;
  bytes: Uint8Array;
}

const MAX_FRAME_BYTES = 4 * 1024 * 1024;

/** What the extension sent or the note kept: a JSON list, of which at most four items count. */
function listOf(text: string | undefined): JsonRecord[] {
  try {
    return asArray(JSON.parse(text || '[]'))
      .slice(0, 4)
      .filter(isRecord);
  } catch {
    return [];
  }
}

/**
 * The full-size frames the extension sent over the background channel, kept only when each
 * one is a JPEG of sane size at a sane time. Anything else is dropped, never saved.
 */
export function parseFrameImages(text: string | undefined): FrameImage[] {
  return listOf(text).flatMap(({ t, d }) => {
    if (typeof t !== 'number' || t < 0 || t > 86400) return [];
    if (typeof d !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(d)) return [];
    if ((d.length * 3) / 4 > MAX_FRAME_BYTES) return [];
    try {
      const bytes = Uint8Array.from(atob(d), (c) => c.charCodeAt(0));
      const isJpeg = bytes.length >= 4 && [0xff, 0xd8, 0xff].every((byte, i) => bytes[i] === byte);
      return isJpeg ? [{ t, bytes }] : [];
    } catch {
      return [];
    }
  });
}

/** Where full-size frames were saved: vault paths and their seconds. */
export function parseFrameFiles(text: string | undefined): { p: string; t: number }[] {
  return listOf(text).flatMap(({ p, t }) =>
    typeof p === 'string' &&
    /\.jpg$/i.test(p) &&
    !p.split('/').includes('..') &&
    typeof t === 'number'
      ? [{ p, t }]
      : [],
  );
}

/** The frames the extension sent, kept only when each one is a sane cut of a Bilibili sheet. */
export function parseSheetFrames(text: string | undefined): SheetFrame[] {
  const whole = (n: unknown, min: number, max: number): n is number =>
    Number.isInteger(n) && Number(n) >= min && Number(n) <= max;
  return listOf(text).flatMap(({ u, x, y, w, h, t }) =>
    typeof u === 'string' &&
    isBilibiliImage(u) &&
    whole(x, 0, 20000) &&
    whole(y, 0, 20000) &&
    whole(w, 1, 4000) &&
    whole(h, 1, 4000) &&
    typeof t === 'number'
      ? [{ u, x, y, w, h, t }]
      : [],
  );
}
