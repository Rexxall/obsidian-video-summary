import { type App, Notice, TFile } from 'obsidian';

import { ownBuffer } from '../utils/bytes';
import { tr } from '../utils/i18n';
import { notify } from '../utils/notify';
import { desktopRequire, runProgram, words } from '../utils/desktop';
import { locateContainer } from './BackendLauncher';
import { endpointPort, isLocalEndpoint } from './BackendHealth';
import { frameFile } from './FrameFile';
import { formatTimestamp } from './KnowledgeModel';
import { detectPlatform } from './Platform';
import {
  linkTargets,
  linkedFromElsewhere,
  mentionsName,
  placeScreenBlocks,
  stripScreenBlocks,
} from './ScreenPlacement';
import { pictureDownloadArgs, watchCopyArgs } from './VisualDownload';
import {
  type ScreenReader,
  type VisualEngine,
  codexArgs,
  readerName,
  readersFor,
} from './VisualEngine';
import {
  type ReadMoment,
  CANDIDATE_OFFSETS,
  candidateName,
  firstJsonObject,
  frameStem,
  framesPrompt,
  momentsPrompt,
  parseFrameChoices,
  parseMoments,
} from './VisualSection';

export {
  DEFAULT_VISUAL_MODEL,
  type VisualReaderMode,
  visualSettingState,
  wantsVisual,
} from './VisualSection';

/** Platforms the backend's yt-dlp can download a picture stream from. */
const DOWNLOADABLE = new Set(['youtube', 'bilibili', 'douyin', 'tiktok', 'x']);
const UPLOADS = '/home/node/uploads';

interface NodeFs {
  mkdirSync(path: string, options: { recursive: boolean }): void;
  readdirSync(path: string): string[];
  readFileSync(path: string): Uint8Array;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
}

class VisualError extends Error {}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The full path of agy or Codex on this computer, or null; no process is started. */
function findReader(reader: ScreenReader): string | null {
  const fs = desktopRequire('fs') as { existsSync(path: string): boolean } | undefined;
  const env = (
    desktopRequire('process') as { env?: Record<string, string | undefined> } | undefined
  )?.env;
  if (!fs || !env) return null;
  const home = env.HOME || env.USERPROFILE || '';
  const windows = !!env.USERPROFILE && !env.HOME;
  // Obsidian started from the Dock does not have the shell's search path.
  const dirs = [
    ...(env.PATH || '').split(windows ? ';' : ':'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    `${home}/.local/bin`,
    `${home}/.antigravity/bin`,
  ].filter(Boolean);
  const names = windows ? [`${reader}.exe`, `${reader}.cmd`] : [reader];
  for (const dir of dirs)
    for (const name of names) if (fs.existsSync(`${dir}/${name}`)) return `${dir}/${name}`;
  return null;
}

const PROGRAMS: Record<ScreenReader, string> = { agy: 'agy', codex: 'Codex' };

const notInstalled = (reader: ScreenReader) =>
  reader === 'codex'
    ? tr('没装 Codex', 'Codex is not installed')
    : tr('没装 agy（Antigravity）', 'agy (Antigravity) is not installed');

const unreadable = (who: string, reply: string) =>
  tr(
    `${who} 的回复看不懂：${reply.trim().slice(0, 160)}`,
    `${who}'s reply could not be read: ${reply.trim().slice(0, 160)}`,
  );

/**
 * The running backend container on this computer and the folder on this disk behind its uploads;
 * what is missing is left empty.
 */
async function findBackend(endpoint: string): Promise<{ id?: string; uploads?: string }> {
  const container = await locateContainer(runProgram, endpointPort(endpoint));
  if (!container?.running) return {};
  const mounts = await runProgram('docker', [
    'inspect',
    '--format',
    `{{range .Mounts}}{{if eq .Destination "${UPLOADS}"}}{{.Source}}{{end}}{{end}}`,
    container.id,
  ]);
  return { id: container.id, uploads: mounts.code === 0 ? mounts.stdout.trim() : '' };
}

interface VisualReaderDeps {
  app: App;
  endpoint: () => string;
  engine: () => VisualEngine;
  /** The model agy uses. */
  model: () => string;
  language: () => string;
}

/** Whether this link's picture can be downloaded for reading. */
export function canReadScreen(url: string | undefined): boolean {
  return !!url && DOWNLOADABLE.has(detectPlatform(url));
}

/** Runs one video at a time: watching is slow and draws on the user's own quota. */
export class VisualReader {
  private queue: Promise<void> = Promise.resolve();
  private readonly running = new Set<string>();

  private checked: { at: number; key: string; missing: Promise<string | null> } | null = null;

  constructor(private readonly deps: VisualReaderDeps) {}

  /**
   * What this computer lacks for reading the screen, in a few words, or null when it can run.
   * Checked when asked (the settings page), never at startup; kept for half a minute. With
   * `any`, either program will do, whichever is chosen.
   */
  missing(any = false): Promise<string | null> {
    const engine: VisualEngine = any ? 'agy-codex' : this.deps.engine();
    if (this.checked?.key === engine && Date.now() - this.checked.at < 30_000)
      return this.checked.missing;
    const missing = (async () => {
      if (!desktopRequire('fs')) return tr('只能在电脑上用', 'desktop only');
      const readers = readersFor(engine);
      if (!readers.some(findReader)) return notInstalled(readers[0]);
      if (!isLocalEndpoint(this.deps.endpoint()))
        return tr('后端不在这台电脑上', 'the backend is not on this computer');
      const backend = await findBackend(this.deps.endpoint());
      if (!backend.id)
        return tr('这台电脑上没有在运行的后端', 'no backend is running on this computer');
      if (!backend.uploads)
        return tr('后端没有挂载 uploads 文件夹', 'the backend has no uploads folder mounted');
      return null;
    })().catch(() => tr('检查没成功', 'the check failed'));
    this.checked = { at: Date.now(), key: engine, missing };
    return missing;
  }

  /** Queues the note; a note already queued is not queued twice. */
  enqueue(file: TFile, sourceUrl: string): void {
    if (this.running.has(file.path)) {
      notify('这篇已经在读画面了。', 'This note is already being read.');
      return;
    }
    this.running.add(file.path);
    this.queue = this.queue
      .then(() => this.read(file, sourceUrl))
      .catch(() => undefined)
      .finally(() => this.running.delete(file.path));
  }

  private async read(file: TFile, sourceUrl: string): Promise<void> {
    const name = file.basename;
    const notice = new Notice(tr(`正在读画面：${name}`, `Reading the screen: ${name}`), 0);
    try {
      const moments = await this.collect(file, sourceUrl, (step) =>
        notice.setMessage(
          tr(`读画面（${step}）：${name}`, `Reading the screen (${step}): ${name}`),
        ),
      );
      const count = moments.length ? await this.place(file, moments, sourceUrl, true) : 0;
      notice.hide();
      if (count) {
        notify(
          `画面已放进「${name}」对应的段落，共 ${count} 处。`,
          `Placed ${count} screens in "${name}", next to the parts they belong to.`,
          8000,
        );
      } else if (moments.length) {
        notify(
          `「${name}」的正文已经包含这些画面，笔记没改。`,
          `"${name}" already shows these screens; the note is unchanged.`,
          8000,
        );
      } else {
        notify(
          `「${name}」的画面上没有讲话之外的内容，笔记没改。`,
          `Nothing on screen in "${name}" adds to the speech; the note is unchanged.`,
          8000,
        );
      }
    } catch (error) {
      notice.hide();
      const message = errorText(error);
      notify(`读画面没成功：${message}`, `Could not read the screen: ${message}`, 12000);
      console.warn('[Video Summary] visual reader', error);
    }
  }

  /** Runs collect in the same one-at-a-time queue as the command. */
  collectQueued(
    file: TFile,
    sourceUrl: string,
    step: (label: string) => void,
  ): Promise<ReadMoment[]> {
    const run = this.queue.then(() => this.collect(file, sourceUrl, step));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Puts the moments into the note next to the parts they belong to, replacing what an earlier
   * run put there; frames no longer shown go to the trash. Returns how many were placed.
   */
  async place(
    file: TFile,
    moments: ReadMoment[],
    sourceUrl: string,
    rereading = false,
  ): Promise<number> {
    let previous: string[] = [];
    let placed = 0;
    const rewritten = await this.deps.app.vault.process(file, (note) => {
      const stripped = stripScreenBlocks(note, rereading);
      previous = stripped.images;
      const result = placeScreenBlocks(stripped.note, moments, sourceUrl, moments[0]?.reader ?? '');
      placed = result.placed;
      return result.note;
    });
    const kept = new Set(moments.map((moment) => moment.image?.split('/').pop()));
    for (const link of previous) {
      const name = link.split('/').pop() || '';
      if (kept.has(name)) continue;
      // collect() writes mss, mmss or hmmss before the note may be renamed or moved.
      if (!/^.+-画面-(?:\d|[1-5]\d|[1-9]\d*[0-5]\d)[0-5]\d\.jpg$/.test(name)) continue;
      // Only the exact file this note embedded, and only when nothing still shows it: a re-run
      // copy shares the original's frames, another folder may hold the same name, and the note
      // itself may embed the frame again outside its screen cards.
      const stale = this.deps.app.metadataCache.getFirstLinkpathDest(link, file.path);
      if (!stale || stale.name !== name || (link !== name && link !== stale.path)) continue;
      if (await this.stillUsed(stale, file, rewritten)) continue;
      await this.deps.app.fileManager.trashFile(stale);
    }
    return placed;
  }

  /**
   * Whether any note still shows this file. Read from the notes themselves rather than the link
   * cache, which can lag behind a note created a moment ago (a re-run copy); each link is
   * resolved, so an encoded name counts and a same-named file elsewhere does not.
   */
  private async stillUsed(target: TFile, note: TFile, noteText: string): Promise<boolean> {
    const { vault, metadataCache } = this.deps.app;
    const shows = (text: string, sourcePath: string) =>
      mentionsName(text, target.name) &&
      linkTargets(text).some(
        (link) => metadataCache.getFirstLinkpathDest(link, sourcePath)?.path === target.path,
      );
    if (shows(noteText, note.path)) return true;
    // Named in the note in a way no link explains (an unusual Markdown form): kept, to be safe.
    if (
      mentionsName(noteText, target.name) &&
      !linkTargets(noteText).some((link) => link.split('/').pop() === target.name)
    ) {
      return true;
    }
    if (linkedFromElsewhere(metadataCache.resolvedLinks, target.path, note.path)) return true;
    for (const other of vault.getMarkdownFiles()) {
      if (other.path !== note.path && shows(await vault.cachedRead(other), other.path)) return true;
    }
    return false;
  }

  /**
   * Downloads the picture, finds the moments worth keeping and reads their frames; the frames
   * are saved next to the note. The note itself is not changed.
   */
  async collect(
    file: TFile,
    sourceUrl: string,
    step: (label: string) => void,
  ): Promise<ReadMoment[]> {
    const platform = detectPlatform(sourceUrl);
    if (!DOWNLOADABLE.has(platform)) {
      throw new VisualError(
        tr('这个平台的视频暂时读不了画面。', "This platform's videos can't be read yet."),
      );
    }
    const fs = desktopRequire('fs') as NodeFs | undefined;
    const path = desktopRequire('path') as { join(...parts: string[]): string } | undefined;
    if (!fs || !path) throw new VisualError(tr('只能在电脑上用。', 'Desktop only.'));

    const { id: container, uploads } = await findBackend(this.deps.endpoint());
    if (!container) {
      throw new VisualError(
        tr(
          '读画面要用这台电脑上的后端，没找到在运行的后端。',
          'Reading the screen needs the backend on this computer, and none is running.',
        ),
      );
    }
    if (!uploads) {
      throw new VisualError(
        tr('后端没有挂载 uploads 文件夹。', 'The backend has no uploads folder mounted.'),
      );
    }

    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const hostDir = path.join(uploads, 'vs-visual', id);
    const inside = `${UPLOADS}/vs-visual/${id}`;
    fs.mkdirSync(hostDir, { recursive: true });
    const exec = (args: string[], timeoutMs: number) =>
      runProgram('docker', ['exec', container, ...args], { timeoutMs });
    /** One request to agy or Codex, run inside a folder that holds only what it should see. */
    const ask = async (
      reader: ScreenReader,
      cwd: string,
      prompt: string,
      images: string[] = [],
    ) => {
      const program = findReader(reader);
      if (!program) throw new VisualError(notInstalled(reader));
      const result =
        reader === 'codex'
          ? await runProgram(program, codexArgs(images), {
              cwd,
              timeoutMs: 31 * 60_000,
              input: prompt,
            })
          : await runProgram(
              program,
              [
                '-p',
                prompt,
                '--model',
                this.deps.model(),
                ...words('--sandbox --print-timeout 1200s'),
              ],
              { cwd, timeoutMs: 21 * 60_000 },
            );
      if (result.notFound) throw new VisualError(notInstalled(reader));
      if (result.code !== 0) {
        const detail = (result.stderr || result.stdout).trim().slice(-300);
        throw new VisualError(`${PROGRAMS[reader]}: ${detail}`);
      }
      return result.stdout;
    };

    try {
      step(tr('下载 720p', 'downloading 720p'));
      const cookies = `/home/node/cookies/${platform}_cookies.txt`;
      const hasCookies = (await exec(['test', '-s', cookies], 10_000)).code === 0;
      const download = await exec(
        [
          'yt-dlp',
          ...pictureDownloadArgs({
            platform,
            url: sourceUrl,
            output: `${inside}/video.mp4`,
            cookies: hasCookies ? cookies : undefined,
          }),
        ],
        30 * 60_000,
      );
      // Only the merged file counts: when a site refuses one stream, yt-dlp can leave just the
      // sound track behind, and agy would then "watch" a video with no picture.
      const video = 'video.mp4';
      if (download.code !== 0 || !fs.readdirSync(hostDir).includes(video)) {
        const detail = download.stderr.trim().split(/\r?\n/).pop()?.slice(-200) ?? '';
        throw new VisualError(
          tr(`视频没下载下来：${detail}`, `The video did not download: ${detail}`),
        );
      }

      step(tr('压一份小的', 'making a small copy'));
      const probe = await exec(
        [
          ...words('ffprobe -v error -show_entries format=duration -of csv=p=0'),
          `${inside}/${video}`,
        ],
        60_000,
      );
      const seconds = Number.parseFloat(probe.stdout) || 0;
      // agy drops a large file, so a small copy is watched; without one, the download itself.
      const copy = 'watch.mp4';
      const shrunk =
        seconds > 0 &&
        (
          await exec(
            ['ffmpeg', ...watchCopyArgs(`${inside}/${video}`, `${inside}/${copy}`, seconds)],
            20 * 60_000,
          )
        ).code === 0;
      /** Watches the video, takes frames of its moments and has the frames read. */
      const readWith = async (reader: ScreenReader) => {
        // Its own folder: the full video and another reader's files would only distract.
        const dir = path.join(hostDir, reader);
        const dirInside = `${inside}/${reader}`;
        fs.mkdirSync(dir, { recursive: true });
        await exec(['cp', `${inside}/${shrunk ? copy : video}`, `${dirInside}/${copy}`], 120_000);

        const who = PROGRAMS[reader];
        step(tr(`${who} 看视频`, `${who} is watching`));
        const reply = await ask(
          reader,
          dir,
          momentsPrompt(copy, this.deps.language(), seconds || undefined, reader),
        );
        const moments = parseMoments(reply, seconds || undefined);
        if (!moments) throw new VisualError(unreadable(who, reply));
        if (!moments.length) return [];

        step(tr('截图', 'taking frames'));
        // Several frames per moment: the times picked while watching can be a few seconds off.
        const candidates: { seconds: number; name: string }[][] = [];
        for (const [index, moment] of moments.entries()) {
          const taken: { seconds: number; name: string }[] = [];
          for (const [k, offset] of CANDIDATE_OFFSETS.entries()) {
            const at = Math.max(0, moment.seconds + offset);
            if (taken.some((shot) => shot.seconds === at)) continue;
            const name = candidateName(index, k);
            const shot = await exec(
              [
                ...words(`ffmpeg -loglevel error -y -ss ${at} -i`),
                `${inside}/${video}`,
                ...words("-frames:v 1 -vf scale='min(1280,iw)':-2 -q:v 3"),
                `${dirInside}/${name}`,
              ],
              60_000,
            );
            if (shot.code === 0 && fs.readdirSync(dir).includes(name))
              taken.push({ seconds: at, name });
          }
          candidates.push(taken);
        }
        // The images are read next; the video in the same folder would only distract.
        fs.rmSync(path.join(dir, copy), { recursive: false, force: true });
        const names = candidates.flat().map((shot) => shot.name);
        if (!names.length) throw new VisualError(tr('截图没截下来。', 'No frames could be taken.'));

        step(tr(`${who} 挑图并逐字读`, `${who} is reading the frames`));
        const framesReply = await ask(
          reader,
          dir,
          framesPrompt(
            moments.map(({ title, what }, index) => ({
              title,
              what,
              files: candidates[index].map((shot) => shot.name),
            })),
            this.deps.language(),
            reader,
          ),
          names,
        );
        if (!firstJsonObject(framesReply)) throw new VisualError(unreadable(who, framesReply));
        const choices = parseFrameChoices(framesReply);
        return moments.map((moment, index) => {
          const choice = choices.get(index + 1);
          const shot = candidates[index].find((item) => item.name === choice?.file);
          return { moment, choice, shot, dir, reader };
        });
      };

      const failures: string[] = [];
      let found: Awaited<ReturnType<typeof readWith>> | undefined;
      for (const reader of readersFor(this.deps.engine())) {
        try {
          found = await readWith(reader);
          break;
        } catch (error) {
          failures.push(errorText(error));
          console.warn(`[Video Summary] ${reader} could not read the screen`, error);
        }
      }
      if (!found) throw new VisualError(failures.join(' / '));

      const { vault, fileManager } = this.deps.app;
      const stem = frameStem(file.basename);
      const noteText = await vault.read(file);
      const read: ReadMoment[] = [];
      for (const { moment, choice, shot, dir, reader } of found) {
        // No frame shows what the watching pass described: leave the moment out rather than
        // keep a sentence nothing on screen backs up.
        if (!choice || !shot) continue;
        const clock = formatTimestamp(shot.seconds).replace(/:/g, '');
        const data = ownBuffer(fs.readFileSync(path.join(dir, shot.name)));
        // A second run over the same note replaces its frames instead of piling up copies.
        const { name, existing } = frameFile(this.deps.app, stem, clock, file.path, noteText);
        let image = existing?.path;
        if (existing) await vault.modifyBinary(existing, data);
        if (image === undefined) {
          image = await fileManager.getAvailablePathForAttachment(name, file.path);
          await vault.createBinary(image, data);
        }
        read.push({
          ...moment,
          seconds: shot.seconds,
          title: choice.title || moment.title,
          what: choice.what || moment.what,
          image,
          text: choice.text,
          reader: readerName(reader, this.deps.model()),
        });
      }
      return read;
    } finally {
      fs.rmSync(hostDir, { recursive: true, force: true });
    }
  }
}
