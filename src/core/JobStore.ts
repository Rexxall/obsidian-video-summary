import { ProcessingMode, ProcessingResult, SupportedLanguage, VideoInput } from '../types';

import { errorMessage } from '../utils/errors';
import { WriteFailedError, type PendingRecord } from './PendingResults';
import type { TurnedAway } from './NoBackendPaths';
import type { NoteOrigin } from './NoteOrigin';
import { tidyPlayerTranscript } from './PlayerTranscript';
export type JobState = 'queued' | 'running' | 'review' | 'success' | 'error' | 'cancelled';

export interface JobLogEntry {
  time: number;
  text: string;
}

export interface Job {
  id: string;
  title: string;
  /** 目标笔记路径；从链接新建的任务在建好笔记后回填 */
  notePath?: string;
  /**
   * When the target note was created. A rename keeps it; a different note later put at the same
   * path does not, so the result is not written into that note.
   */
  noteCtime?: number;
  /** What the note's source was when this was submitted (not kept on disk). */
  origin?: NoteOrigin;
  /** Rename by the video title whatever the setting says (not kept on disk). */
  autoRename?: boolean;
  input: VideoInput;
  mode: ProcessingMode;
  language: SupportedLanguage;
  useCache: boolean;
  state: JobState;
  /** 后端上报的阶段文本。n8n 不上报，保持 undefined，界面只显示计时 */
  stageLabel?: string;
  /** 0-1；后端不上报时为 undefined，界面用不确定态进度条 */
  progress?: number;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  error?: string;
  result?: ProcessingResult;
  logs: JobLogEntry[];
  platform?: string;
  /** 结果已拿到但还没写入笔记（预览后手动确认时用） */
  awaitingWrite?: boolean;
  /** The model's result came back but writing the note failed; it can be written again. */
  writeFailed?: boolean;
  /** 轻量档任务：不经过后端，后端不在时也照常跑 */
  lite?: boolean;
  /** 轻量档边写边显示的笔记正文 */
  liveText?: string;
  /** A transcript with no backend set up: it waits for a summary model, then runs on the light tier. */
  waitsForModel?: boolean;
  /** Name of the subtitle file (.srt / .vtt / .txt) the transcript was read from. */
  subtitleFile?: string;
}

export interface JobSpec {
  title: string;
  input: VideoInput;
  mode: ProcessingMode;
  language: SupportedLanguage;
  useCache: boolean;
  notePath?: string;
  noteCtime?: number;
  origin?: NoteOrigin;
  /** Rename by the video title whatever the setting says (not kept on disk). */
  autoRename?: boolean;
  platform?: string;
  /** 结果先进预览、不直接写笔记。必须在入队时就定，否则任务可能已经跑起来了 */
  awaitingWrite?: boolean;
  lite?: boolean;
  waitsForModel?: boolean;
  subtitleFile?: string;
}

export interface JobProgress {
  stageLabel?: string;
  progress?: number;
  message?: string;
  liveText?: string;
}

export type JobRunner = (
  job: Job,
  report: (progress: JobProgress) => void,
) => Promise<ProcessingResult>;

/**
 * 任务是插件的一等对象：进度、失败原因、日志都挂在这里，视图只订阅不持有。
 * 挂在 plugin 上而不是 view 上，关掉侧栏再打开任务不丢。
 */
/** A job's input once a pasted transcript replaces its link or file; the link stays as the source. */
export function transcriptRetryInput(input: VideoInput, transcript: string): VideoInput {
  return {
    ...input,
    url: undefined,
    localFile: undefined,
    localFiles: undefined,
    sourceUrl: input.url || input.sourceUrl,
    transcript: tidyPlayerTranscript(transcript).trim(),
  };
}

export class JobStore {
  private jobs: Job[] = [];
  private listeners = new Set<() => void>();
  /** Told about each new piece of a light-tier note, without redrawing the whole panel. */
  private liveListeners = new Set<(id: string, text: string) => void>();
  private runner: JobRunner | null = null;
  private running = 0;
  private seq = 0;
  private concurrency = 2;
  private cancelled = new Set<string>();
  private held = false;
  private away: TurnedAway | null = null;

  /** What the side panel did not queue because no backend is set up; drawn as a card until cleared. */
  turnedAway(): TurnedAway | null {
    return this.away;
  }

  setTurnedAway(away: TurnedAway | null) {
    if (this.away === away) return;
    this.away = away;
    this.emit();
  }

  /** Queued jobs that only wait for a summary model. */
  waitingForModel(): Job[] {
    return this.jobs.filter((job) => job.state === 'queued' && job.waitsForModel);
  }

  /**
   * A summary model became ready: each waiting job the light tier now takes runs there. With
   * toBackend, the rest go to the backend instead. Returns how many were released.
   */
  releaseModelWaits(takesLite: (job: Job) => boolean, toBackend = false): number {
    let released = 0;
    for (const job of this.waitingForModel()) {
      const lite = takesLite(job);
      if (!lite && !toBackend) continue;
      job.waitsForModel = false;
      job.lite = lite;
      released += 1;
    }
    if (released > 0) {
      this.emit();
      this.pump();
    }
    return released;
  }

  /**
   * 后端不在时按住队列：排队的任务留着不发，放开后按原顺序接着跑。
   * 已经在跑的任务不受影响。
   */
  setHeld(held: boolean) {
    if (this.held === held) return;
    this.held = held;
    this.emit();
    if (!held) this.pump();
  }

  isHeld(): boolean {
    return this.held;
  }

  setRunner(runner: JobRunner) {
    this.runner = runner;
  }

  setConcurrency(value: number) {
    this.concurrency = Math.max(1, value || 1);
    this.pump();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeLive(listener: (id: string, text: string) => void): () => void {
    this.liveListeners.add(listener);
    return () => this.liveListeners.delete(listener);
  }

  private emit() {
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch (error) {
        console.error('[JobStore] listener failed', error);
      }
    });
  }

  getAll(): Job[] {
    return this.jobs;
  }

  get(id: string): Job | undefined {
    return this.jobs.find((job) => job.id === id);
  }

  getActive(): Job[] {
    return this.jobs.filter((job) => job.state === 'queued' || job.state === 'running');
  }

  countByState(state: JobState): number {
    return this.jobs.filter((job) => job.state === state).length;
  }

  enqueue(spec: JobSpec): Job {
    const job: Job = {
      id: `job-${Date.now().toString(36)}-${(this.seq += 1)}`,
      title: spec.title,
      notePath: spec.notePath,
      noteCtime: spec.noteCtime,
      origin: spec.origin,
      input: spec.input,
      mode: spec.mode,
      language: spec.language,
      useCache: spec.useCache,
      platform: spec.platform,
      awaitingWrite: spec.awaitingWrite === true,
      lite: spec.lite === true,
      ...(spec.waitsForModel ? { waitsForModel: true } : {}),
      ...(spec.subtitleFile ? { subtitleFile: spec.subtitleFile } : {}),
      state: 'queued',
      createdAt: Date.now(),
      logs: [],
    };
    this.jobs.unshift(job);
    this.emit();
    this.pump();
    return job;
  }

  /**
   * A result that came back outside the queue (a command, the batch dialog) and waits to be
   * confirmed, or to be written again when `error` says why it could not be.
   */
  hold(spec: JobSpec, result: ProcessingResult, error?: string): Job {
    const now = Date.now();
    const job: Job = {
      id: `job-${now.toString(36)}-${(this.seq += 1)}`,
      title: spec.title,
      notePath: spec.notePath,
      noteCtime: spec.noteCtime,
      origin: spec.origin,
      autoRename: spec.autoRename,
      input: spec.input,
      mode: spec.mode,
      language: spec.language,
      useCache: spec.useCache,
      platform: spec.platform,
      state: 'review',
      result,
      createdAt: now,
      endedAt: now,
      logs: [],
      ...(error ? { writeFailed: true, error } : { awaitingWrite: true }),
    };
    this.jobs.unshift(job);
    this.emit();
    return job;
  }

  /** A result kept from an earlier session (PendingResults): back as ready to write. */
  restore(record: PendingRecord): Job {
    const existing = this.get(record.job.id);
    if (existing) return existing;
    const job: Job = {
      ...record.job,
      useCache: false,
      state: 'review',
      result: record.result,
      writeFailed: true,
      error: record.error,
      createdAt: record.savedAt,
      endedAt: record.savedAt,
      logs: [],
    };
    this.jobs.push(job);
    this.emit();
    return job;
  }

  /** 等一个任务跑到终态（命令面板走的是同步语义，需要等结果） */
  waitFor(id: string): Promise<Job | undefined> {
    const terminal = (state: JobState) =>
      state === 'success' || state === 'error' || state === 'cancelled' || state === 'review';
    const current = this.get(id);
    if (!current || terminal(current.state)) return Promise.resolve(current);
    return new Promise((resolve) => {
      const off = this.subscribe(() => {
        const job = this.get(id);
        if (!job || terminal(job.state)) {
          off();
          resolve(job);
        }
      });
    });
  }

  update(id: string, patch: Partial<Job>) {
    const job = this.get(id);
    if (!job) return;
    Object.assign(job, patch);
    this.emit();
  }

  log(id: string, text: string) {
    const job = this.get(id);
    if (!job) return;
    job.logs.push({ time: Date.now(), text });
    if (job.logs.length > 200) job.logs.shift();
    this.emit();
  }

  cancel(id: string) {
    const job = this.get(id);
    if (!job) return;
    if (job.state === 'queued') {
      job.state = 'cancelled';
      job.endedAt = Date.now();
      this.emit();
      return;
    }
    if (job.state === 'running') {
      // 实际中止由 runner 侧的 api.cancelByNoteName 完成，这里只登记意图
      this.cancelled.add(id);
      this.log(id, '已请求取消');
    }
  }

  isCancelRequested(id: string): boolean {
    return this.cancelled.has(id);
  }

  retry(id: string) {
    const job = this.get(id);
    if (!job) return;
    this.cancelled.delete(id);
    job.state = 'queued';
    job.error = undefined;
    job.result = undefined;
    job.stageLabel = undefined;
    job.progress = undefined;
    job.startedAt = undefined;
    job.endedAt = undefined;
    job.useCache = false; // 重试一律绕开缓存，否则会拿回同一个坏结果
    this.log(id, '重新排队（跳过缓存）');
    this.emit();
    this.pump();
  }

  /**
   * 链接拿不到文稿时，用户贴的文稿接着跑同一个任务：标题、目标笔记和来源链接都不变，后端不再下载或转写。
   */
  retryWithTranscript(
    id: string,
    transcript: string,
    /** Where the job goes now that it has a transcript; undefined keeps it where it went. */
    route?: (job: Job) => { lite: boolean; waitsForModel?: boolean } | undefined,
  ) {
    const job = this.get(id);
    const text = transcript.trim();
    if (!job || !text) return;
    job.input = transcriptRetryInput(job.input, text);
    const next = route?.(job);
    if (next) {
      job.lite = next.lite;
      if (next.waitsForModel) job.waitsForModel = true;
      else delete job.waitsForModel;
    }
    this.log(id, '改用粘贴的文稿');
    this.retry(id);
  }

  remove(id: string) {
    this.jobs = this.jobs.filter((job) => job.id !== id);
    this.cancelled.delete(id);
    this.emit();
  }

  clearFinished() {
    this.jobs = this.jobs.filter(
      (job) => job.state === 'queued' || job.state === 'running' || job.state === 'review',
    );
    this.emit();
  }

  private pump() {
    if (!this.runner) return;
    while (this.running < this.concurrency) {
      // 队列被按住时，只有轻量档任务（不需要后端）照常往下走
      const next = this.jobs
        .filter((job) => job.state === 'queued' && !job.waitsForModel && (!this.held || job.lite))
        .pop();
      if (!next) return;
      void this.run(next);
    }
  }

  private async run(job: Job) {
    if (!this.runner) return;
    this.running += 1;
    job.state = 'running';
    job.startedAt = Date.now();
    job.error = undefined;
    this.emit();

    try {
      const result = await this.runner(job, (progress) => {
        // More text for a note already on screen only updates that text: a full redraw several
        // times a second would rebuild the card and its cover image each time.
        const textOnly =
          progress.liveText !== undefined &&
          !!job.liveText &&
          !!progress.liveText &&
          !progress.message &&
          progress.progress === undefined &&
          (progress.stageLabel === undefined || progress.stageLabel === job.stageLabel);
        if (progress.stageLabel !== undefined) job.stageLabel = progress.stageLabel;
        if (progress.progress !== undefined) job.progress = progress.progress;
        if (progress.liveText !== undefined) job.liveText = progress.liveText;
        if (textOnly) {
          const text = job.liveText || '';
          this.liveListeners.forEach((listener) => listener(job.id, text));
          return;
        }
        if (progress.message) this.log(job.id, progress.message);
        this.emit();
      });
      if (this.cancelled.has(job.id)) {
        job.state = 'cancelled';
      } else {
        job.result = result;
        job.state = job.awaitingWrite ? 'review' : 'success';
      }
    } catch (error) {
      job.state = this.cancelled.has(job.id) ? 'cancelled' : 'error';
      job.error = error instanceof Error ? errorMessage(error) : String(error);
      if (error instanceof WriteFailedError && job.state === 'error') {
        // The model's work is not lost: the result waits to be written again.
        job.state = 'review';
        job.result = error.result;
        job.writeFailed = true;
      }
      this.log(job.id, job.error);
    } finally {
      this.cancelled.delete(job.id);
      job.endedAt = Date.now();
      job.progress = undefined;
      job.stageLabel = undefined;
      job.liveText = undefined;
      this.running -= 1;
      this.emit();
      this.pump();
    }
  }
}
