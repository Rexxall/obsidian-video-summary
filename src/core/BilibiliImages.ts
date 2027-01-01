import { App, TFile, requestUrl } from 'obsidian';

import type { NoteImage } from './NoteStyle';
import {
  bilibiliRef,
  isBilibiliImage,
  parseFrameFiles,
  parseSheetFrames,
  type FrameImage,
} from './BilibiliRef';
import { ownBuffer } from '../utils/bytes';

/**
 * Pictures of a Bilibili video for its note: the cover and three frames, saved into the vault.
 *
 * Bilibili's image host refuses a picture embedded from another site, so a link to it in a note
 * shows nothing; downloaded here (no page, no referer) it is an ordinary local file that also
 * works offline. Bilibili keeps no single frames, only preview sheets of small frames; the
 * browser extension reads from the page where three of them sit, and they are cut out here.
 */

const https = (url: string) => url.replace(/^\/\//, 'https://').replace(/^http:\/\//, 'https://');

const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');
  return `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${pad((s % 3600) / 60)}:${pad(s % 60)}`;
};

async function getBytes(url: string): Promise<ArrayBuffer | null> {
  if (!isBilibiliImage(url)) return null;
  const reply = await requestUrl({ url: https(url), throw: false });
  return reply.status < 400 && reply.arrayBuffer.byteLength > 0 ? reply.arrayBuffer : null;
}

async function cutFrame(
  sheet: ArrayBuffer,
  { x, y, w, h }: ReturnType<typeof parseSheetFrames>[number],
): Promise<ArrayBuffer> {
  const bitmap = await createImageBitmap(new Blob([sheet]), x, y, w, h);
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
  return blob.arrayBuffer();
}

/** Saves a picture next to the note, or finds the one an earlier run saved under that name. */
async function save(app: App, name: string, notePath: string, data: ArrayBuffer): Promise<string> {
  const existing = app.vault.getFiles().find((file) => file.name === name);
  return existing?.path ?? create(app, name, notePath, data);
}

async function create(app: App, name: string, notePath: string, data: ArrayBuffer) {
  const path = await app.fileManager.getAvailablePathForAttachment(name, notePath);
  await app.vault.createBinary(path, data);
  return path;
}

/**
 * Saves the full-size frames the extension took, next to the capture note, under the names the
 * preview-sheet cuts would get. A picture of that name already in the vault is left as it is: an
 * earlier note may show it, with another time under it. Returns what goes into the note's
 * properties, or '' when nothing was saved.
 */
export async function saveFrameImages(
  app: App,
  url: string | undefined,
  notePath: string,
  frames: FrameImage[],
): Promise<string> {
  const ref = bilibiliRef(url);
  if (!ref || !frames.length) return '';
  const stem = `${ref.bvid}-p${ref.part}`;
  const saved: { p: string; t: number }[] = [];
  for (const [n, { t, bytes }] of frames.entries()) {
    const path = await create(app, `${stem}-${n + 1}.jpg`, notePath, ownBuffer(bytes));
    saved.push({ p: path, t });
  }
  return JSON.stringify(saved);
}

export async function bilibiliNoteImages(
  app: App,
  url: string | undefined,
  notePath: string,
  cover: string | undefined,
  framesJson: string | undefined,
  frameFilesJson?: string,
): Promise<NoteImage[]> {
  const ref = bilibiliRef(url);
  if (!ref) return [];
  const stem = `${ref.bvid}-p${ref.part}`;
  const images: NoteImage[] = [];

  const coverBytes = cover ? await getBytes(cover) : null;
  if (coverBytes) {
    const path = await save(app, `${stem}-cover.jpg`, notePath, coverBytes);
    images.push({ url: encodeURI(path), label: 'cover' });
  }

  // Full-size frames the extension already saved: used as they are.
  const files = parseFrameFiles(frameFilesJson).filter(
    (item) => app.vault.getAbstractFileByPath(item.p) instanceof TFile,
  );
  for (const { p, t } of files) {
    images.push({ url: encodeURI(p), label: `frame near [${clock(t)}]` });
  }
  if (files.length) return images;

  // Otherwise cut from Bilibili's preview sheets: small (often 480×270), so the label says so.
  const sheets = new Map<string, ArrayBuffer | null>();
  for (const [n, frame] of parseSheetFrames(framesJson).entries()) {
    if (!sheets.has(frame.u)) sheets.set(frame.u, await getBytes(frame.u));
    const sheet = sheets.get(frame.u);
    if (!sheet) continue;
    const data = await cutFrame(sheet, frame);
    const path = await save(app, `${stem}-${n + 1}.jpg`, notePath, data);
    images.push({
      url: encodeURI(path),
      label: `frame near [${clock(frame.t)}], low-resolution preview`,
    });
  }
  return images;
}
