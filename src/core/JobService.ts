import { BackendLostError, mayMeanBackendGone, withBackendWatch } from './BackendHealth';
import { Notice, TFile, getFrontMatterInfo, parseYaml, requestUrl } from 'obsidian';
import { MIN_ARTICLE_CHARS, extractArticle, isArticleLink, wechatVideoKind } from './ArticleReader';
import { bilibiliNoteImages } from './BilibiliImages';
import { bilibiliRef } from './BilibiliRef';
import { type NoteImage, noteImagesFor, sharpestNoteImages } from './NoteStyle';
import VideoSummaryPlugin from '../main';
import { NoteProcessor } from '../utils/NoteProcessor';
import {
  ProcessingDepth,
  ProcessingMode,
  ProcessingResult,
  RequestedContentType,
  SupportedLanguage,
  VideoInput,
  VideoKnowledgeArtifact,
} from '../types';
import { Job, JobProgress, JobSpec, JobStore, transcriptRetryInput } from './JobStore';
import { type LiteVideoMeta, linkWantsPageCapture, liteDecision, runLiteJob } from './LiteRunner';
import {
  asksForModel,
  awayAfterSubmit,
  backendNeverSetUp,
  describeTurnedAway,
  mergeTurnedAway,
  noBackendActions,
  nothingInstalled,
  routeJob,
  setupFactsOf,
  withoutCaptured,
} from './NoBackendPaths';
import { kitChat } from './LiteChat';
import { answersQuestion, dropUnansweredQuestions } from './LiteQuestion';
import { PendingResults, WriteFailedError } from './PendingResults';
import { aiLang } from './AiKit';
import { editableText } from './EditablePrompts';
import { JobDraft } from './InputParser';
import { isPlaceholderTitle, youTubeOEmbed } from './VideoOEmbed';
import { NoteFactory, buildInsertionContent, extractVideoInputFromPayload } from './NoteFactory';
import { VideoUtils } from '../utils/VideoUtils';
import { detectPlatform } from './NoteIndex';
import {
  ArtifactNotFoundError,
  VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION,
  rebaseHighlightsForSegments,
} from './ArtifactStore';
import { AttentionUserContext, evaluateAttention, parseDurationSeconds } from './AttentionEngine';
import { resolveContentRoute } from './ContentRouter';
import { MediaAssetLocalizer, mediaAssetRoot } from './MediaAssetLocalizer';
import { createReproducibilityManifest } from './ReproducibilityManifest';
import type { CourseProgressStatus } from './CourseStore';
import { syncCourseIndexAtomic } from './CourseIndexWriter';
import {
  hydratePersistedReprocessResult,
  resolveArtifactPersistenceIdentity,
  stripUntrustedPersistedMediaAssetPaths,
} from './ReprocessPersistence';

import { errorMessage } from '../utils/errors';
import { tr } from '../utils/i18n';
import { type ReadMoment, wantsVisual, wantsVisualBefore } from './VisualSection';
import { canReadScreen } from './VisualReader';
import { screenNotesFor } from './ScreenPlacement';
import { videoInfoOf } from './KnowledgeMarkdown';
import { ClaimLocks, NoteChangedError, saveNoteRecord } from './NoteRecords';
import { type NoteOrigin, NoteOriginChangedError, originChange } from './NoteOrigin';
import { carriedOver, forkArtifactId, randomHex } from './RecordOwnership';
import { titleFromSubtitleFile } from './SubtitleFile';
export interface SubmitOptions {
  mode: ProcessingMode;
  language: SupportedLanguage;
  useCache: boolean;
  /** 结果先进预览，由用户确认后再写入笔记 */
  previewBeforeWrite: boolean;
  processingDepth: ProcessingDepth;
  contentType: RequestedContentType;
  autoRoute: boolean;
  attentionAssessment: boolean;
  generateLearning: boolean;
  /** Sent by the browser extension, whose page is already saved as a note in the inbox. */
  fromCapture?: boolean;
}

type ArtifactJobContext = Pick<
  Job,
  'title' | 'input' | 'notePath' | 'platform' | 'noteCtime' | 'lite'
> & { mode?: ProcessingMode };

class JobCancelledError extends Error {
  constructor() {
    super('任务已取消');
    this.name = 'JobCancelledError';
  }
}

/**
 * 把"输入草稿"变成任务并驱动它们跑完：建笔记 → 调后端 → 写回笔记 → 记历史。
 * 视图只管调用和订阅，不再自己 await 一长串处理逻辑。
 */
export class JobService {
  private plugin: VideoSummaryPlugin;
  private store: JobStore;
  private noteProcessor: NoteProcessor;
  private noteFactory: NoteFactory;
  private readonly courseProgressLocks = new Map<string, Promise<unknown>>();
  /** Light-tier jobs talk to the model directly; cancelling aborts that request. */
  private readonly liteControllers = new Map<string, AbortController>();

  /** Results the model returned that are not in their note yet. */
  readonly pending: PendingResults;

  constructor(plugin: VideoSummaryPlugin, store: JobStore) {
    this.plugin = plugin;
    this.store = store;
    const dir =
      plugin.manifest.dir ?? `${plugin.app.vault.configDir}/plugins/${plugin.manifest.id}`;
    this.pending = new PendingResults(plugin.app.vault.adapter, `${dir}/data/pending-results`);
    this.noteProcessor = plugin.createNoteProcessor();
    this.noteFactory = new NoteFactory(plugin.app);
    this.store.setRunner((job, report) => this.runJob(job, report));
    this.store.setConcurrency(plugin.settings.batchConcurrency || 2);
    // Only after something waits for a model: nothing runs at startup.
    plugin.register(this.store.subscribe(() => this.watchModel()));
    plugin.register(plugin.onLiteReadyChange(() => this.watchModel()));
    plugin.register(() => this.stopModelWatch());
  }

  /** Looks every two seconds whether a summary model is ready, while a job or the card waits for one. */
  private modelTimer: number | null = null;

  private watchModel() {
    if (this.modelTimer !== null || !this.waitsForModel() || this.plugin.liteReady()) return;
    this.modelTimer = window.setInterval(() => this.modelMaybeReady(), 2000);
  }

  private stopModelWatch() {
    if (this.modelTimer === null) return;
    window.clearInterval(this.modelTimer);
    this.modelTimer = null;
  }

  private waitsForModel(): boolean {
    const away = this.store.turnedAway();
    return (
      this.store.waitingForModel().length > 0 ||
      (!!away && asksForModel(away) && !this.plugin.liteReady())
    );
  }

  private modelMaybeReady() {
    // A key can be added in Obsidian's keychain without a settings save: show it.
    this.plugin.noteLiteReady();
    if (!this.waitsForModel()) {
      // Either nothing waits any more, or the card that asked for a model can now offer the paths.
      this.stopModelWatch();
      const away = this.store.turnedAway();
      if (away) this.store.setTurnedAway({ ...away });
      return;
    }
    if (this.plugin.liteReady()) {
      this.stopModelWatch();
      // The readiness signal redraws the card. Only its Start button may send the transcript.
      return;
    }
    // A backend was set up meanwhile, or the light tier turned off: the backend takes them, as before.
    if (this.store.waitingForModel().length > 0 && !this.backendNeverSetUp()) {
      void this.releaseToBackend();
    }
  }

  startModelJob(id: string) {
    const released = this.store.releaseModelWaits(
      (job) => job.id === id && this.liteFor(job.input, job.mode).lite,
    );
    if (!released) {
      new Notice(
        tr(
          '未能开始处理，请检查总结模型和任务状态。',
          'Could not start processing. Check the summary model and job status.',
          '処理を開始できませんでした。要約モデルとジョブの状態を確認してください。',
        ),
      );
    }
    this.watchModel();
  }

  private releasingToBackend = false;

  private async releaseToBackend() {
    if (this.releasingToBackend) return;
    this.releasingToBackend = true;
    this.stopModelWatch();
    try {
      // Holds the queue while the backend is off; the jobs start once it answers.
      await this.plugin.backend.readyOrHold(false);
      this.store.releaseModelWaits(() => false, true);
    } finally {
      this.releasingToBackend = false;
    }
  }

  /** The extension sent this video with its captions: it no longer waits on the card. */
  sentFromPage(url: string) {
    this.store.setTurnedAway(withoutCaptured(this.store.turnedAway(), url));
  }

  /** No backend was ever set up here (see NoBackendPaths). */
  backendNeverSetUp(): boolean {
    return backendNeverSetUp(setupFactsOf(this.plugin.settings, this.plugin.hasBackend()));
  }

  /** No backend on this computer to start or check (see nothingInstalled). */
  nothingInstalled(): boolean {
    return nothingInstalled(setupFactsOf(this.plugin.settings, this.plugin.hasBackend()));
  }

  /** Of the last submit's queued items, how many carried a question that they will not answer. */
  private unasked = 0;

  /** How many items of the last submit went without the question the person typed. */
  unaskedQuestions(): number {
    return this.unasked;
  }

  /** 提交一批草稿：JSON 直接落笔记，其余建占位笔记后入队 */
  async submit(drafts: JobDraft[], options: SubmitOptions): Promise<number> {
    this.unasked = 0;
    if (drafts.length === 0) return 0;

    const jsonDrafts = drafts.filter((draft) => draft.source === 'json');
    const runnableDrafts = drafts.filter((draft) => draft.source !== 'json');
    // A result pasted as JSON is written as it is: nothing answers a question for it.
    this.unasked += dropUnansweredQuestions(
      jsonDrafts,
      jsonDrafts.map(() => false),
    );

    let jsonCreated = 0;
    for (const draft of jsonDrafts) {
      if (await this.createNoteFromJson(draft.rawJson || '', options.language)) {
        jsonCreated += 1;
      }
    }

    this.store.setTurnedAway(
      awayAfterSubmit(
        this.store.turnedAway(),
        runnableDrafts.flatMap((draft) => (draft.input.url ? [draft.input.url] : [])),
      ),
    );
    if (runnableDrafts.length === 0) return jsonCreated;
    await this.readArticles(runnableDrafts, options.mode);

    let decisions = runnableDrafts.map((draft) =>
      this.liteFor(withAnalysisOptions(draft.input, options), options.mode),
    );
    // No backend was ever set up: what needs one is not queued and gets no note. The side panel
    // shows the ways without a backend instead. A transcript that only lacks a model waits for it.
    const waitsForModel = decisions.map(() => false);
    if (this.backendNeverSetUp()) {
      const away = runnableDrafts.filter((_, i) => routeJob(decisions[i], true) === 'away');
      if (away.length > 0) {
        this.store.setTurnedAway(
          describeTurnedAway(
            away.map((draft) => draft.input),
            options.mode,
            // readArticles reads a page only with a model ready.
            { pagesUnread: !this.plugin.liteReady() },
          ),
        );
      }
      const kept = runnableDrafts.filter((draft) => !away.includes(draft));
      decisions = kept.map((draft) => decisions[runnableDrafts.indexOf(draft)]);
      runnableDrafts.splice(0, runnableDrafts.length, ...kept);
      decisions.forEach((decision, i) => {
        if (routeJob(decision, true) === 'model') waitsForModel[i] = true;
      });
      if (runnableDrafts.length === 0) return jsonCreated;
    }
    const liteFlags = decisions.map((decision) => decision.lite);
    // Only jobs that run the answer step keep the question; the rest never record it.
    this.unasked += dropUnansweredQuestions(
      runnableDrafts,
      decisions.map((decision, i) => answersQuestion(decision, options.mode, waitsForModel[i])),
    );

    // 轻量档任务不经过后端；只有要后端的任务才去问后端在不在
    if (liteFlags.some((lite, i) => !lite && !waitsForModel[i])) {
      await this.waitForBackendOrExplain(
        runnableDrafts
          .filter((_, i) => !liteFlags[i])
          .map((draft) => withAnalysisOptions(draft.input, options)),
        options.mode,
      );
    }

    let queued = 0;
    for (const draft of runnableDrafts) {
      const file = await this.noteFactory.createStubNote(draft, {
        outputFolder: this.plugin.settings.outputFolder || '',
        successStatusValue: this.plugin.settings.successStatusValue ?? 'success',
      });
      if (!file) {
        new Notice(
          tr(
            `创建笔记失败: ${draft.title}`,
            `Could not create the note: ${draft.title}`,
            `ノートを作成できませんでした：${draft.title}`,
          ),
        );
        continue;
      }
      let origin = await this.originOf(file);
      if (waitsForModel[runnableDrafts.indexOf(draft)]) {
        origin = await this.showTranscript(file, options.previewBeforeWrite, origin);
      }
      this.store.enqueue({
        title: draft.title,
        input: withAnalysisOptions(draft.input, options),
        mode: options.mode,
        language: options.language,
        useCache: options.useCache,
        notePath: file.path,
        noteCtime: file.stat.ctime,
        origin,
        platform: draft.platform,
        awaitingWrite: options.previewBeforeWrite,
        lite: liteFlags[runnableDrafts.indexOf(draft)],
        waitsForModel: waitsForModel[runnableDrafts.indexOf(draft)],
        subtitleFile: draft.subtitleFile,
      });
      queued += 1;
    }
    return queued + jsonCreated;
  }

  /** 对已有笔记发起处理（笔记库里的 ▶ 和重跑都走这里） */
  async submitFile(file: TFile, options: SubmitOptions): Promise<Job | null> {
    const content = await this.plugin.app.vault.read(file);
    const input = this.noteProcessor.buildVideoInput(content);
    // A re-run copy whose run failed is still a copy when it is run again from its note.
    const origin = this.copyOrigins.get(file.path);
    if (origin !== undefined && !this.plugin.noteRecords.recordIdFor(file.path))
      input.copiedFromArtifactId = origin;
    return this.submitPreparedFile(file, input, options);
  }

  /** Re-run copies made this session that have no record yet, and the record each came from. */
  private copyOrigins = new Map<string, string>();

  /**
   * Run a note again. A finished note keeps what it says: the new run writes to a copy beside
   * it, so the two results can be compared. Notes that never finished run in place.
   */
  async submitRerun(file: TFile, options: SubmitOptions): Promise<Job | null> {
    const content = await this.plugin.app.vault.read(file);
    const done = this.plugin.settings.successStatusValue ?? 'success';
    if (!VideoUtils.isFinishedNote(content, done)) return this.submitFile(file, options);
    // No copy for a run that has nowhere to go.
    if (this.turnedAwayWithoutBackend(this.noteProcessor.buildVideoInput(content), options)) {
      return null;
    }
    // The copy is a new note: it gets its own record, starting from the original's highlights.
    const copiedFrom = this.recordIdOf(file);
    const copy = await this.noteFactory.copyForRerun(file);
    this.copyOrigins.set(copy.path, copiedFrom);
    const input = this.noteProcessor.buildVideoInput(await this.plugin.app.vault.read(copy));
    input.copiedFromArtifactId = copiedFrom;
    const job = await this.submitPreparedFile(copy, input, options);
    if (!job) {
      await this.plugin.app.fileManager.trashFile(copy);
      return null;
    }
    new Notice(
      tr(
        `新结果写进「${copy.basename}」，原笔记保留`,
        `The new result goes to “${copy.basename}”; the original note stays`,
        `新しい結果は「${copy.basename}」に書き込みます。元のノートはそのまま残ります`,
      ),
    );
    return job;
  }

  /**
   * Queue a caller-supplied, already validated input. Reproducible reprocessing
   * uses this path so the stored transcript can be sent without source fetch.
   */
  async submitPreparedFile(
    file: TFile,
    input: VideoInput,
    options: SubmitOptions,
  ): Promise<Job | null> {
    if (!input.url && !input.transcript && !input.localFile && !input.localFiles?.length) {
      new Notice(
        tr(
          '笔记里没有链接、文稿或本地文件',
          'The note has no link, transcript or local file',
          'ノートにリンク、文字起こし、ローカルファイルのどれもありません',
        ),
      );
      return null;
    }
    const decision = this.liteFor(withAnalysisOptions(input, options), options.mode);
    // With no backend ever set up, a transcript only lacks a model and waits for one; anything
    // else would wait forever, so the note stays as it is and the card says what to do.
    const route = routeJob(decision, this.backendNeverSetUp());
    if (route === 'away') {
      this.showTurnedAway(input, options.mode, options.fromCapture);
      return null;
    }
    const lite = route === 'lite';
    const waitsForModel = route === 'model';
    // Before any wait: what the note says now is what this input was built from.
    let origin = await this.originOf(file);
    if (waitsForModel) {
      origin = await this.showTranscript(file, options.previewBeforeWrite, origin);
    }
    if (route === 'backend')
      await this.waitForBackendOrExplain([withAnalysisOptions(input, options)], options.mode);

    await this.updateCourseProgressForFile(file, 'queued', 0, input.artifactId);
    try {
      return this.store.enqueue({
        lite,
        waitsForModel,
        title: file.basename,
        input: withAnalysisOptions(input, options),
        mode: options.mode,
        language: options.language,
        useCache: options.useCache,
        notePath: file.path,
        noteCtime: file.stat.ctime,
        origin,
        platform: input.url ? detectPlatform(input.url) : undefined,
        awaitingWrite: options.previewBeforeWrite,
      });
    } catch (error) {
      await this.updateCourseProgressForFile(file, 'pending', 0, input.artifactId);
      throw error;
    }
  }

  /** Whether running this note now would need a backend nobody set up. Changes nothing. */
  async needsMissingBackend(file: TFile, mode: ProcessingMode): Promise<boolean> {
    if (!this.backendNeverSetUp()) return false;
    const input = this.noteProcessor.buildVideoInput(await this.plugin.app.vault.read(file));
    return routeJob(this.liteFor(input, mode), true) === 'away';
  }

  /** Whether this input, run from a note, needs a backend nobody set up; if so, says so. */
  private turnedAwayWithoutBackend(input: VideoInput, options: SubmitOptions): boolean {
    if (!input.url && !input.transcript && !input.localFile && !input.localFiles?.length) {
      return false;
    }
    const decision = this.liteFor(withAnalysisOptions(input, options), options.mode);
    if (routeJob(decision, this.backendNeverSetUp()) !== 'away') return false;
    this.showTurnedAway(input, options.mode);
    return true;
  }

  private awayNotice: Notice | null = null;
  private awayNoticeAt = 0;

  /**
   * A note run from the library, a re-run or the extension that needs a backend nobody set up:
   * the side panel's card, and a short notice (the panel may be closed) with a button to it.
   * Notes turned away in a row (a batch) add up on one card and one notice.
   */
  private showTurnedAway(input: VideoInput, mode: ProcessingMode, fromCapture = false) {
    const fresh = describeTurnedAway([input], mode, { fromNote: true });
    const current = this.store.turnedAway();
    const inRow = Date.now() - this.awayNoticeAt < AWAY_NOTICE_MS && !!current?.fromNote;
    const away = inRow && current ? mergeTurnedAway(current, fresh) : fresh;
    this.store.setTurnedAway(away);
    this.awayNoticeAt = Date.now();
    this.awayNotice?.hide();
    const fragment = createFragment();
    const box = fragment.createDiv({ cls: 'vs-backend-notice' });
    box.createDiv({
      cls: 'vs-backend-notice-title',
      text: fromCapture
        ? away.unsupported
          ? tr(
              '已存进收件箱，没有开始：不支持这个网站',
              'Saved to the inbox; not started: this site is not supported',
              '受信箱に保存しました。このサイトには対応していないため、開始していません',
            )
          : tr(
              '已存进收件箱，没有开始：这篇要后端',
              'Saved to the inbox; not started: this needs the backend',
              '受信箱に保存しました。バックエンドが必要なため、開始していません',
            )
        : away.unsupported
          ? away.count > 1
            ? tr(
                `${away.count} 篇没有开始：网站不支持`,
                `${away.count} notes not started: their sites are not supported`,
                `${away.count} 件は開始していません：対応していないサイトです`,
              )
            : tr(
                '没有开始：不支持这个网站',
                'Not started: this site is not supported',
                '開始していません：このサイトには対応していません',
              )
          : away.count > 1
            ? tr(
                `${away.count} 篇没有开始：要后端`,
                `${away.count} notes not started: they need the backend`,
                `${away.count} 件は開始していません：バックエンドが必要です`,
              )
            : tr(
                '没有开始：这篇要后端',
                'Not started: this needs the backend',
                '開始していません：バックエンドが必要です',
              ),
    });
    // A site nobody can process: there are no options to see.
    if (noBackendActions(away, true).length > 0) {
      const button = box.createEl('button', {
        text: tr('查看办法', 'See options', '方法を見る'),
        attr: { type: 'button' },
      });
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        this.awayNotice?.hide();
        void this.plugin.showJobsPanel();
      });
    }
    this.awayNotice = new Notice(fragment, AWAY_NOTICE_MS);
  }

  /**
   * A pasted transcript for a failed job: it goes where a new transcript would. One that still
   * needs a backend nobody set up (info-only, a stored reprocess) is not queued: the card says so.
   * false when it was not queued.
   */
  retryWithTranscript(job: Job, transcript: string): boolean {
    if (!transcript.trim()) return false;
    if (this.backendNeverSetUp()) {
      const input = transcriptRetryInput(job.input, transcript);
      if (routeJob(this.liteFor(input, job.mode), true) === 'away') {
        this.showTurnedAway(input, job.mode);
        return false;
      }
    }
    this.store.retryWithTranscript(job.id, transcript, (retried) => {
      // With a backend set up, the job goes where it went before.
      if (!this.backendNeverSetUp()) return undefined;
      const route = routeJob(this.liteFor(retried.input, retried.mode), true);
      if (route === 'lite') return { lite: true };
      if (route === 'model') return { lite: false, waitsForModel: true };
      return undefined;
    });
    return true;
  }

  async cancel(job: Job) {
    this.store.cancel(job.id);
    this.liteControllers.get(job.id)?.abort();
    const noteName = job.notePath ? basenameOf(job.notePath) : job.title;
    await this.plugin.api.cancelByNoteName(noteName);
    const file = this.fileFor(job);
    if (file) {
      await this.noteProcessor.setProcessingStatus(file, 'pending');
      await this.updateCourseProgressForFile(file, 'pending', 0);
    }
  }

  /** The text writeResult would put into the note. */
  previewText(job: Job): string {
    if (!job.result) return '';
    const link = job.input.url || job.input.sourceUrl;
    return this.noteProcessor.previewText(job.result, link, job.notePath);
  }

  /** 预览确认后写入笔记 */
  async writeResult(job: Job): Promise<boolean> {
    if (!job.result) return false;
    const file = this.fileFor(job);
    if (!file) {
      new Notice(
        tr('目标笔记已不存在', 'The target note no longer exists', '対象のノートがもうありません'),
      );
      return false;
    }
    try {
      titleFromSubtitleFile(job.result, job);
      const origin = job.origin ?? originFromInput(job.input);
      await this.noteProcessor.assertOrigin(file, job.mode, origin, true);
      await this.persistArtifact(job, job.result);
      await this.applyResult(file, job.result, job.mode, job, {
        origin,
        keepEditedTranscript: true,
        autoRename: job.autoRename,
      });
      await this.updateCourseProgressForFile(
        file,
        'complete',
        100,
        job.input.artifactId || job.result.artifact?.artifact_id,
      );
      this.store.update(job.id, {
        state: 'success',
        awaitingWrite: false,
        writeFailed: false,
        error: undefined,
      });
      await this.dropPending(job.id);
      this.plugin.addToHistory(file.basename, 'success', job.mode, {
        path: file.path,
        url: job.input.url || job.input.sourceUrl,
        platform: job.platform,
        durationMs: job.endedAt && job.startedAt ? job.endedAt - job.startedAt : undefined,
      });
      return true;
    } catch (error) {
      new Notice(
        tr(
          `写入失败: ${messageOf(error)}`,
          `Could not write: ${messageOf(error)}`,
          `書き込めませんでした：${messageOf(error)}`,
        ),
      );
      return false;
    }
  }

  /** What a note says its source is, read when a run is submitted for it. */
  private async originOf(file: TFile): Promise<NoteOrigin | undefined> {
    try {
      return this.noteProcessor.readOrigin(await this.plugin.app.vault.read(file));
    } catch {
      return undefined;
    }
  }

  /**
   * The plugin itself changed the note's transcript (a finished run, a browser capture): jobs
   * already submitted for this note must not take that for the person's edit. Only what the plugin
   * wrote is passed on: the note itself may already hold a correction.
   */
  transcriptWritten(
    file: TFile,
    now: Partial<Pick<NoteOrigin, 'provided' | 'written'>>,
    earlierPath = file.path,
  ): void {
    const paths = [file.path, earlierPath];
    const jobs = this.store
      .getAll()
      .filter((job) => job.origin && job.notePath && paths.includes(job.notePath));
    for (const job of jobs) {
      if (job.origin) {
        job.origin = { ...job.origin, ...now };
      }
    }
  }

  /**
   * For a note that gets no summary now (no model chosen, only captured, or the run failed): its
   * transcript can be read meanwhile. A run that will write one goes straight to it. Not when
   * results are read in the side panel before anything goes into the note.
   */
  async showTranscript(
    file: TFile,
    previewBeforeWrite: boolean,
    origin?: NoteOrigin,
  ): Promise<NoteOrigin | undefined> {
    if (previewBeforeWrite) return origin;
    const paths = [file.path];
    try {
      const shown = await this.noteProcessor.showTranscript(file, {
        autoRename: this.plugin.settings.autoRenameEnabled,
        conflictStrategy: this.plugin.settings.renameConflictStrategy,
      });
      if (!shown) return origin;
      paths.push(file.path);
      // Only a run started from exactly what was moved follows it; for any other, the note has
      // changed, and that must still show.
      const follow = (from: NoteOrigin): NoteOrigin =>
        originChange(from, shown.was) ? from : { ...shown.now, url: from.url };
      for (const job of this.store.getAll()) {
        if (job.origin && job.notePath && paths.includes(job.notePath)) {
          job.origin = follow(job.origin);
        }
      }
      return origin && follow(origin);
    } catch (error) {
      // It stays in the properties; the run goes on.
      console.warn('[Video Summary] 文稿没能提前写进笔记', error);
      return origin;
    }
  }

  /** Whether running this note now would only wait for a summary model. Changes nothing. */
  async needsModel(file: TFile, mode: ProcessingMode): Promise<boolean> {
    if (!this.backendNeverSetUp()) return false;
    const input = this.noteProcessor.buildVideoInput(await this.plugin.app.vault.read(file));
    return routeJob(this.liteFor(input, mode), true) === 'model';
  }

  /** 丢弃结果，把笔记退回待处理 */
  async discardResult(job: Job) {
    const file = this.fileFor(job);
    if (file) {
      await this.noteProcessor.setProcessingStatus(file, 'pending');
      await this.updateCourseProgressForFile(file, 'pending', 0);
    }
    this.store.update(job.id, { state: 'cancelled', awaitingWrite: false, writeFailed: false });
    await this.dropPending(job.id);
  }

  private async dropPending(id: string) {
    await this.pending.remove(id).catch((error) => {
      console.warn('[Video Summary] 暂存结果删除失败', error);
    });
  }

  /** Results kept by an earlier session come back as ready to write. Called once the layout is ready. */
  async restorePending() {
    try {
      for (const record of await this.pending.list()) this.store.restore(record);
    } catch (error) {
      console.warn('[Video Summary] 读取暂存结果失败', error);
    }
  }

  /** 把结果按正常写入规则应用到当前打开的笔记（等价旧版"应用到当前文件"） */
  async applyToActiveNote(result: ProcessingResult, mode: ProcessingMode) {
    const activeFile = this.plugin.app.workspace.getActiveFile();
    if (!activeFile) {
      new Notice(tr('请先打开一个笔记', 'Open a note first', '先にノートを開いてください'));
      return;
    }
    try {
      const noteInput = this.noteProcessor.buildVideoInput(
        await this.plugin.app.vault.read(activeFile),
      );
      const inferredInput = extractVideoInputFromPayload(result);
      const context: ArtifactJobContext = {
        title: activeFile.basename,
        notePath: activeFile.path,
        noteCtime: activeFile.stat.ctime,
        input: {
          ...inferredInput,
          url: noteInput.url || inferredInput.url,
          localFile: noteInput.localFile,
          transcript: noteInput.transcript || inferredInput.transcript,
        },
        platform: result.video_platform,
      };
      const saved = await this.persistArtifact(context, result);
      await this.applyResult(activeFile, result, mode, context);
      await this.updateCourseProgressForFile(activeFile, 'complete', 100, saved.artifact_id);
      new Notice(
        tr('已应用到当前笔记', 'Applied to the current note', '現在のノートに適用しました'),
      );
    } catch (error) {
      new Notice(
        tr(
          `应用失败: ${messageOf(error)}`,
          `Could not apply: ${messageOf(error)}`,
          `適用できませんでした：${messageOf(error)}`,
        ),
      );
    }
  }

  /** 把结果插到当前打开的笔记末尾 */
  async insertIntoActiveNote(result: ProcessingResult) {
    const activeFile = this.plugin.app.workspace.getActiveFile();
    if (!activeFile) {
      new Notice(tr('请先打开一个笔记', 'Open a note first', '先にノートを開いてください'));
      return;
    }
    // Read and write in one step, so an edit made meanwhile is not overwritten.
    await this.plugin.app.vault.process(
      activeFile,
      (content) => `${content.trim()}\n\n${buildInsertionContent(result)}`,
    );
    new Notice(
      tr('已插入当前笔记', 'Inserted into the current note', '現在のノートに挿入しました'),
    );
  }

  /** 用结果新建一篇笔记 */
  async createNoteFromResult(job: Job) {
    if (!job.result) return;
    const file = await this.noteFactory.createNoteFromResult(
      {
        result: job.result,
        input: job.input,
        mode: job.mode,
        language: job.language,
        timestamp: job.endedAt || Date.now(),
      },
      {
        outputFolder: this.plugin.settings.outputFolder || '',
        successStatusValue: this.plugin.settings.successStatusValue ?? 'success',
      },
    );
    if (file)
      new Notice(
        tr(
          `已创建笔记: ${file.basename}`,
          `Created note: ${file.basename}`,
          `ノートを作成しました：${file.basename}`,
        ),
      );
  }

  /**
   * A note from a result pasted as JSON. A video that already has a note gets it updated, unless
   * `asNewNote` asks for a new one.
   */
  async createNoteFromJson(
    jsonText: string,
    language: SupportedLanguage,
    asNewNote = false,
  ): Promise<TFile | null> {
    let parsed: unknown;
    let result: ProcessingResult;
    let input: VideoInput;
    try {
      parsed = JSON.parse(jsonText);
      result = this.plugin.api.normalizeWebhookPayload(parsed);
      input = extractVideoInputFromPayload(parsed);
    } catch (error) {
      new Notice(
        tr(
          `JSON 解析失败: ${messageOf(error)}`,
          `Could not parse the JSON: ${messageOf(error)}`,
          `JSON を解析できませんでした：${messageOf(error)}`,
        ),
      );
      return null;
    }

    try {
      // Find the note this video already has before saving anything: saving first, without a
      // note, would detach the record from its note and hand it to a new one.
      const videoId = hasPreNoteArtifactIdentity(input, result)
        ? (await resolveArtifactPersistenceIdentity({ jobInput: input, result })).artifactId
        : result.artifact?.artifact_id;
      // The note that owns the video's record (NoteRecords), or the one note that owns a record of
      // this video (an earlier import went to it); none, or several, means a new note.
      await this.plugin.noteLinks.ready;
      const ownerPath =
        videoId && !asNewNote ? this.plugin.noteRecords.noteForVideo(videoId) : undefined;
      const owner = ownerPath ? this.plugin.app.vault.getAbstractFileByPath(ownerPath) : null;
      const existingFile = owner instanceof TFile ? owner : null;
      const file =
        existingFile ||
        (await this.noteFactory.createNoteFromResult(
          {
            result,
            input,
            mode: 'summary',
            language,
            timestamp: Date.now(),
          },
          {
            outputFolder: this.plugin.settings.outputFolder || '',
            successStatusValue: this.plugin.settings.successStatusValue ?? 'success',
          },
        ));
      if (file) {
        try {
          await this.persistArtifact(
            {
              title: file.basename,
              notePath: file.path,
              noteCtime: file.stat.ctime,
              input,
              platform: result.video_platform,
            },
            result,
          );
          await this.noteProcessor.updateNote(file, result, 'summary');
          await this.noteProcessor.markProcessingSuccess(
            file,
            this.plugin.settings.successStatusValue ?? 'success',
          );
          new Notice(
            tr(
              `${existingFile ? '已更新' : '已根据 JSON 创建'}笔记: ${file.basename}`,
              `${existingFile ? 'Updated' : 'Created from JSON'}: ${file.basename}`,
              `${existingFile ? '更新しました' : 'JSON から作成しました'}：${file.basename}`,
            ),
          );
          return file;
        } catch (error) {
          try {
            await this.noteProcessor.setProcessingError(file, error, false);
          } catch (statusError) {
            console.error('[Video Summary] JSON 失败状态写回失败', statusError);
          }
          new Notice(
            tr(
              `JSON 笔记写入失败，已保留为错误状态: ${messageOf(error)}`,
              `Could not write the JSON note; kept as an error: ${messageOf(error)}`,
              `JSON のノートを書き込めませんでした。エラーとして残しています：${messageOf(error)}`,
            ),
            8000,
          );
          return null;
        }
      }
      return null;
    } catch (error) {
      new Notice(
        tr(
          `JSON 工件或笔记创建失败: ${messageOf(error)}`,
          `Could not create the JSON artifact or note: ${messageOf(error)}`,
          `JSON のアーティファクトまたはノートを作成できませんでした：${messageOf(error)}`,
        ),
        8000,
      );
      return null;
    }
  }

  /**
   * 兼容仍保留专用交互的命令入口。它们可以继续自行控制提示/重命名，
   * 但机器可读工件必须与任务队列走同一份持久化逻辑。
   */
  async persistExternalResult(
    context: ArtifactJobContext,
    result: ProcessingResult,
  ): Promise<VideoKnowledgeArtifact> {
    return this.persistArtifact(context, result);
  }

  /**
   * A result that a command or dialog got from the API itself, finished like a queued job's: held
   * for a yes when results are previewed first, and kept in the side panel when it cannot be
   * written (the note changed meanwhile, the write failed) instead of being lost.
   */
  async finishExternalResult(
    file: TFile,
    run: {
      input: VideoInput;
      mode: ProcessingMode;
      language: SupportedLanguage;
      /** The note's source, read when its input was built. */
      origin: NoteOrigin;
      autoRename?: boolean;
    },
    result: ProcessingResult,
  ): Promise<'written' | 'review'> {
    const spec: JobSpec = {
      title: file.basename,
      notePath: file.path,
      noteCtime: file.stat.ctime,
      origin: run.origin,
      autoRename: run.autoRename,
      input: run.input,
      mode: run.mode,
      language: run.language,
      platform: result.video_platform,
      useCache: false,
    };
    if (this.plugin.settings.previewBeforeWrite === true) {
      this.store.hold(spec, result);
      await this.updateCourseProgressForFile(file, 'processing', 90);
      return 'review';
    }
    try {
      await this.noteProcessor.assertOrigin(file, run.mode, run.origin);
      await this.persistArtifact(spec, result);
      await this.applyResult(file, result, run.mode, spec, {
        origin: run.origin,
        autoRename: run.autoRename,
      });
    } catch (error) {
      const message = messageOf(error);
      const job = this.store.hold({ ...spec, notePath: file.path }, result, message);
      await this.pending.save(job, result, message).catch((failure) => {
        console.warn('[Video Summary] 暂存结果失败', failure);
      });
      throw error;
    }
    await this.updateCourseProgressForFile(file, 'complete', 100, result.artifact?.artifact_id);
    return 'written';
  }

  /** Refresh the sidecar and reproducibility source path after auto-rename. */
  async relinkExternalResult(
    context: ArtifactJobContext,
    result: ProcessingResult,
    file: TFile,
  ): Promise<void> {
    if (context.notePath === file.path) return;
    await this.persistArtifact({ ...context, notePath: file.path }, result);
  }

  private async runJob(
    job: Job,
    report: (progress: { stageLabel?: string; progress?: number; message?: string }) => void,
  ): Promise<ProcessingResult> {
    const file = this.fileFor(job);
    const noteName = file ? file.basename : job.title;

    this.assertNotCancelled(job);
    if (file) {
      try {
        // Changed while the job waited: its input is out of date, so no model is asked.
        await this.noteProcessor.assertOrigin(file, job.mode, job.origin);
      } catch (error) {
        if (!(error instanceof NoteOriginChangedError)) throw error;
        await this.updateCourseProgressForFile(file, 'pending', 0, job.input.artifactId);
        throw new Error(
          tr(
            '排队期间笔记里的链接或文稿改过，这次没有运行。从笔记重新运行，就会用新的内容。',
            'The link or transcript in this note changed while it waited, so it was not run. Run it again from the note to use what it says now.',
            '待っている間にノートのリンクか文字起こしが変わったため、実行していません。ノートからもう一度実行すると、今の内容を使います。',
          ),
        );
      }
      await this.noteProcessor.setProcessingStatus(file, 'running');
      await this.updateCourseProgressForFile(file, 'processing', 10, job.input.artifactId);
    }

    // Read the screen first when asked, so the note is written from the speech and the screen
    // together. A failure here only means the note is written from the speech alone.
    const sourceUrl = job.input.url || job.input.sourceUrl;
    let screens: ReadMoment[] = [];
    const requestedType = job.input.contentType || this.plugin.settings.defaultContentType;
    const screenFirst =
      !!file &&
      canReadScreen(sourceUrl) &&
      wantsVisualBefore(this.plugin.settings.visualReader, requestedType);
    if (file && sourceUrl && screenFirst) {
      try {
        report({ stageLabel: tr('读画面', 'Reading the screen', '画面を読み取り中'), progress: 5 });
        screens = await this.plugin.visualReader.collectQueued(file, sourceUrl, (step) =>
          report({
            stageLabel: tr(
              `读画面 · ${step}`,
              `Reading the screen · ${step}`,
              `画面を読み取り中 · ${step}`,
            ),
          }),
        );
        this.assertNotCancelled(job);
        if (screens.length) {
          job.input = { ...job.input, screenNotes: screenNotesFor(screens) };
          // A cached note was written without the screen.
          job.useCache = false;
        }
      } catch (error) {
        if (error instanceof JobCancelledError) throw error;
        new Notice(
          tr(
            `读画面没成功，这篇先只用文稿写：${messageOf(error)}`,
            `Could not read the screen; this note is written from the speech only: ${messageOf(error)}`,
            `画面を読み取れませんでした。このノートは音声だけから書いています：${messageOf(error)}`,
          ),
          10000,
        );
      }
    }

    try {
      this.assertNotCancelled(job);
      // 处理中每 45 秒问一次后端还在不在；连着两次没应答就立刻失败，不等总超时
      const result = job.lite
        ? await this.runLite(job, report)
        : await withBackendWatch(
            this.plugin.api.processVideo(
              noteName,
              job.input,
              job.mode,
              job.language,
              job.useCache,
              report,
            ),
            {
              ping: () => this.plugin.api.pingService(),
              onLost: () => {
                void this.plugin.api.cancelByNoteName(noteName);
                this.plugin.backend.lostWhileRunning();
              },
              lostMessage: backendLostText(),
            },
          );
      // Some remote workers cannot abort an already-running job. Never persist
      // or write a late response after the local user has cancelled it.
      this.assertNotCancelled(job);
      // A dropped subtitle file names a note whose result has no title (transcript-only).
      titleFromSubtitleFile(result, job);

      if (job.awaitingWrite) {
        // Review gate: keep the result only in JobStore. No artifact,
        // reproducibility sidecar, memory index, or note body is written until
        // writeResult receives explicit confirmation.
        if (file) {
          await this.updateCourseProgressForFile(file, 'processing', 90, job.input.artifactId);
        }
        return result;
      }

      // Kept before anything is written: if the note cannot be written, the model's work waits.
      await this.pending.save(job, result).catch((error) => {
        console.warn('[Video Summary] 暂存结果失败', error);
      });
      try {
        if (file) await this.noteProcessor.assertOrigin(file, job.mode, job.origin);
        await this.persistArtifact(job, result);
        this.assertNotCancelled(job);
        if (file) {
          this.assertNotCancelled(job);
          await this.applyResult(file, result, job.mode, job, { origin: job.origin });
          this.assertNotCancelled(job);
          await this.updateCourseProgressForFile(
            file,
            'complete',
            100,
            job.input.artifactId || result.artifact?.artifact_id,
          );
        }
      } catch (error) {
        if (error instanceof JobCancelledError || this.store.isCancelRequested(job.id)) {
          await this.dropPending(job.id);
          throw error;
        }
        const message =
          error instanceof NoteChangedError
            ? tr(
                '结果回来前，这篇笔记被移走或换成了另一个文件',
                'The note was moved or replaced by another file before the result came back',
                '結果が返る前に、ノートが移動されたか別のファイルに置き換えられました',
              )
            : messageOf(error);
        await this.pending.save(job, result, message).catch(() => undefined);
        throw new WriteFailedError(
          tr(
            `笔记没写进去：${message}`,
            `The note could not be written: ${message}`,
            `ノートを書き込めませんでした：${message}`,
          ),
          result,
        );
      }
      await this.dropPending(job.id);
      if (file && sourceUrl && screens.length) {
        // Screens the writer left out go next to the part of the note they belong to.
        void this.plugin.visualReader.place(file, screens, sourceUrl).catch((error) => {
          console.warn('[Video Summary] placing screens', error);
        });
      } else if (
        file &&
        sourceUrl &&
        !screenFirst &&
        wantsVisual(this.plugin.settings.visualReader, result.content_type)
      ) {
        this.plugin.visualReader.enqueue(file, sourceUrl);
      }
      this.plugin.addToHistory(file?.basename || noteName, 'success', job.mode, {
        path: file?.path,
        url: job.input.url || job.input.sourceUrl,
        platform: job.platform,
        durationMs: job.startedAt ? Date.now() - job.startedAt : undefined,
      });
      return result;
    } catch (error) {
      if (error instanceof JobCancelledError || this.store.isCancelRequested(job.id)) {
        if (file) {
          await this.noteProcessor.setProcessingStatus(file, 'pending');
          await this.updateCourseProgressForFile(file, 'pending', 0);
        }
        throw error instanceof JobCancelledError ? error : new JobCancelledError();
      }
      // n8n 被停掉时会先给还没答完的请求回一个空响应，再关端口。所以“空响应”和连接错误
      // 先确认后端还在不在：不在了就照实说“后端停了”，而不是让人去查工作流。
      let failure: unknown = error;
      if (error instanceof BackendLostError) {
        this.plugin.backend.lostWhileRunning();
      } else if (
        !(error instanceof WriteFailedError) &&
        !job.lite &&
        mayMeanBackendGone(messageOf(error)) &&
        (await this.plugin.backend.goneAfterFailure())
      ) {
        failure = new BackendLostError(backendLostText());
      }
      const message = messageOf(failure);
      if (file) {
        // A summary that only could not be written is still to come.
        if (!(failure instanceof WriteFailedError)) {
          await this.showTranscript(file, job.awaitingWrite === true);
        }
        await this.noteProcessor.setProcessingError(file, failure, !job.lite);
        await this.updateCourseProgressForFile(file, 'error', 0, job.input.artifactId);
      }
      this.plugin.addToHistory(noteName, 'error', job.mode, {
        url: job.input.url || job.input.sourceUrl,
        platform: job.platform,
        error: message,
        durationMs: job.startedAt ? Date.now() - job.startedAt : undefined,
      });
      throw failure;
    }
  }

  /**
   * A link to an ordinary web page, with the light tier ready: its text is read here and the
   * draft becomes a pasted article with its link, written without the backend. A page with too
   * little text (a login wall, a page drawn by script) is left as it was.
   */
  private async readArticles(drafts: JobDraft[], mode: ProcessingMode) {
    if (mode === 'info-only' || this.plugin.settings.liteTierEnabled === false) return;
    if (!this.plugin.liteReady()) return;
    const videoSitesAsPages = !this.backendNeverSetUp();
    const pages = drafts.filter(
      (draft) =>
        isArticleLink(draft.input.url, { videoSitesAsPages }) &&
        !draft.input.transcript?.trim() &&
        !draft.input.localFile &&
        !draft.input.localFiles?.length,
    );
    if (pages.length === 0) return;
    const notice = new Notice(
      tr('正在读取网页正文…', 'Reading the page…', 'ページを読み込み中…'),
      0,
    );
    try {
      await Promise.all(
        pages.map(async (draft) => {
          const url = draft.input.url as string;
          try {
            const reply = await requestUrl({ url, method: 'GET', throw: false });
            if (reply.status >= 400 || !reply.text) return;
            const doc = new DOMParser().parseFromString(reply.text, 'text/html');
            const { title, text } = extractArticle(doc);
            // A WeChat article with an uploaded video: the backend transcribes the video.
            if (detectPlatform(url) === 'wechat' && wechatVideoKind(reply.text) === 'upload') {
              if (title) draft.title = title;
              return;
            }
            if (text.length < MIN_ARTICLE_CHARS) return;
            draft.input = { ...draft.input, transcript: text, article: true };
            if (title) draft.title = title;
            draft.platform = 'web';
          } catch (error) {
            console.warn('[Video Summary] 读取网页失败', url, error);
          }
        }),
      );
    } finally {
      notice.hide();
    }
  }

  /** Whether the light tier takes this input: on in settings, a transcript, a summary key. */
  liteFor(input: VideoInput, mode: ProcessingMode) {
    const enabled = this.plugin.settings.liteTierEnabled !== false;
    return liteDecision(enabled, this.plugin.liteReady(), input, mode);
  }

  /**
   * Before queueing a job that needs the backend. With no backend at all, says what the
   * full tier is for and holds the job; otherwise the usual check, which holds the queue
   * and offers Start backend when the backend is off.
   */
  private async waitForBackendOrExplain(inputs: VideoInput[], mode: ProcessingMode) {
    // The same test as the routing above: anyone on the backend path (a connection, a backend
    // folder, links sent unchecked, a finished backend job) gets the usual check.
    if (!this.backendNeverSetUp()) {
      const liteReady = this.plugin.liteReady();
      const fromPage = inputs.some((input) => linkWantsPageCapture(input, liteReady, mode));
      await this.plugin.backend.readyOrHold(fromPage);
      return;
    }
    this.plugin.jobs.setHeld(true);
    new Notice(
      tr(
        '这条要完整档：只有链接或本地文件时，由后端下载并转写。装好后端后它会自动开始。\n不装后端：在 YouTube 或 B 站的视频页用浏览器扩展发送，或贴文稿。',
        'This one needs the full tier: with only a link or a local file, the backend downloads and transcribes it. It starts by itself once a backend is installed.\nWithout a backend: send from the YouTube or Bilibili page with the browser extension, or paste a transcript.',
        'これにはフルティアが必要です。リンクやローカルファイルだけのときは、バックエンドがダウンロードして文字起こしします。バックエンドをインストールすると自動で始まります。\nバックエンドなしなら、YouTube か Bilibili のページからブラウザ拡張機能で送るか、文字起こしを貼り付けてください。',
      ),
      12_000,
    );
  }

  /** Title, uploader, duration and cover already on the job's note, as the backend would have them. */
  private async videoMetaFor(job: Job): Promise<LiteVideoMeta> {
    const file = this.fileFor(job);
    let fm: Record<string, unknown> | undefined = file
      ? this.plugin.app.metadataCache.getFileCache(file)?.frontmatter
      : undefined;
    // Right after Obsidian starts (a link can be what starts it) the cache may not have the
    // note yet; read it, or the note's file name would replace the video's title.
    if (file && !fm) {
      try {
        const info = getFrontMatterInfo(await this.plugin.app.vault.read(file));
        fm = info.exists ? (parseYaml(info.frontmatter) as Record<string, unknown>) : undefined;
      } catch {
        fm = undefined;
      }
    }
    const text = (value: unknown) =>
      typeof value === 'string' && value.trim() ? value.trim() : undefined;
    const url = job.input?.url || job.input?.sourceUrl;
    let title = text(fm?.video_title) || job.title;
    let author = text(fm?.video_author);
    // A pasted link carries no title: ask YouTube once, or the note keeps the made-up
    // "YouTube视频_<id>" title and the postmark has no channel.
    if (isPlaceholderTitle(title, url) || !author) {
      const info = await youTubeOEmbed(url, async (endpoint) => {
        const response = await requestUrl({ url: endpoint, throw: false });
        return response.status === 200 ? (response.json as unknown) : null;
      });
      if (info.title && isPlaceholderTitle(title, url)) title = info.title;
      author = author || info.author;
    }
    return {
      title,
      author,
      duration: text(fm?.video_duration),
      cover: text(fm?.video_cover),
      frames: text(fm?.video_frames),
      frameFiles: text(fm?.video_frame_files),
    };
  }

  /** Light tier: the job's transcript, then the person's model, streamed. */
  private async runLite(
    job: Job,
    report: (progress: JobProgress) => void,
  ): Promise<ProcessingResult> {
    const { settings } = this.plugin;
    const slot = { ...settings.ai };
    const controller = new AbortController();
    this.liteControllers.set(job.id, controller);
    // The note grows a few characters at a time; redraw the panel at most a few times a second.
    let lastLive = 0;
    let lastStage = '';
    const throttled = (progress: JobProgress) => {
      // While a reasoning model thinks, the same stage arrives many times a second.
      if (progress.liveText === undefined && !progress.message) {
        if (progress.stageLabel === lastStage) return;
        lastStage = progress.stageLabel || '';
      }
      if (progress.liveText !== undefined && !progress.message) {
        lastStage = progress.stageLabel || '';
        const now = Date.now();
        if (now - lastLive < 150 && progress.liveText) return;
        lastLive = now;
      }
      report(progress);
    };
    try {
      // Bilibili's pictures only load with a Bilibili referer: saved into the vault first.
      let images: NoteImage[] = [];
      const source = job.input.url || job.input.sourceUrl;
      if (job.mode === 'summary' && bilibiliRef(source) && job.notePath) {
        throttled({
          stageLabel: tr(
            '保存封面和截帧',
            'Saving the cover and frames',
            'カバーとフレームを保存中',
          ),
        });
        try {
          const meta = await this.videoMetaFor(job);
          images = await bilibiliNoteImages(
            this.plugin.app,
            source,
            job.notePath,
            meta.cover,
            meta.frames,
            meta.frameFiles,
          );
        } catch (error) {
          console.warn('[Video Summary] B 站图片保存失败', error);
        }
      } else if (job.mode === 'summary') {
        images = await sharpestNoteImages(noteImagesFor(source), async (url) => {
          const reply = await requestUrl({ url, method: 'HEAD', throw: false });
          return reply.status === 200;
        });
      }
      return await runLiteJob(
        {
          chat: kitChat(this.plugin.ai, slot, aiLang()),
          // A CLI left to pick its own model is named by the CLI.
          model: slot.model || slot.provider,
          noteStyle: editableText(settings, 'noteStyle'),
          images,
          selfTestQuestions: settings.learningSelfTestQuestions === true,
        },
        job.input,
        job.mode,
        job.language,
        throttled,
        controller.signal,
        await this.videoMetaFor(job),
      );
    } finally {
      this.liteControllers.delete(job.id);
    }
  }

  private assertNotCancelled(job: Job): void {
    if (this.store.isCancelRequested(job.id)) throw new JobCancelledError();
  }

  private async applyResult(
    file: TFile,
    result: ProcessingResult,
    mode: ProcessingMode,
    context?: ArtifactJobContext,
    write: { origin?: NoteOrigin; keepEditedTranscript?: boolean; autoRename?: boolean } = {},
  ) {
    const originalPath = file.path;
    const now = await this.noteProcessor.updateNote(file, result, mode, {
      autoRename: write.autoRename ?? this.plugin.settings.autoRenameEnabled,
      conflictStrategy: this.plugin.settings.renameConflictStrategy,
      origin: write.origin,
      keepEditedTranscript: write.keepEditedTranscript,
      usedTranscript: write.origin ? context?.input.transcript : undefined,
    });
    this.transcriptWritten(file, { provided: now.provided, written: now.written }, originalPath);
    if (context && file.path !== originalPath) {
      await this.persistArtifact({ ...context, notePath: file.path }, result);
    }
    await this.noteProcessor.markProcessingSuccess(
      file,
      this.plugin.settings.successStatusValue ?? 'success',
    );
  }

  private async persistArtifact(
    job: ArtifactJobContext,
    result: ProcessingResult,
  ): Promise<VideoKnowledgeArtifact> {
    let previous: VideoKnowledgeArtifact | undefined;
    if (job.input.skipSourceFetch && job.input.artifactId) {
      try {
        previous = await this.plugin.artifactStore.load(job.input.artifactId);
      } catch (error) {
        if (!(error instanceof ArtifactNotFoundError)) throw error;
      }
    }
    const managedMediaRoot = mediaAssetRoot(this.plugin.settings.outputFolder);
    stripBackendMediaAssetPaths(result);
    hydratePersistedReprocessResult(result, job.input, previous);
    stripUntrustedPersistedMediaAssetPaths(result, previous, managedMediaRoot);

    const requestedContentType =
      job.input.contentType || this.plugin.settings.defaultContentType || 'auto';
    const contentRouting =
      requestedContentType !== 'auto' || !result.content_routing
        ? resolveContentRoute({
            requestedType: requestedContentType,
            autoRoute: job.input.autoRoute ?? this.plugin.settings.autoRouteContent,
            backendType: result.content_type,
            backendConfidence: result.content_routing?.confidence,
            backendReasons: result.content_routing?.reasons,
            title: result.video_title || job.title,
            author: result.video_author,
            transcript: result.video_transcript,
          })
        : result.content_routing;
    result.content_type = contentRouting.type;
    result.content_routing = contentRouting;

    const attentionEnabled =
      job.input.attentionAssessment ?? this.plugin.settings.attentionAssessmentEnabled;
    const hasAttentionEvidence =
      (result.video_segments?.length || 0) > 0 ||
      (result.evidence_claims?.length || 0) > 0 ||
      result.attention !== undefined;
    if (attentionEnabled && hasAttentionEvidence) {
      result.attention = evaluateAttention({
        segments: result.video_segments,
        claims: result.evidence_claims,
        durationSeconds: parseDurationSeconds(result.video_duration),
        contentType: result.content_type,
        userContext: this.attentionContextFor(job),
        backendAssessment: result.attention,
      }).assessment;
    } else if (!attentionEnabled) {
      result.attention = undefined;
    }

    const identity = await resolveArtifactPersistenceIdentity({
      jobInput: job.input,
      result,
      notePath: job.notePath,
      previous,
    });
    const { source, sourceHash } = identity;
    // Claims for one video run one at a time, so two notes saved at once never both take the
    // video's record; the note is checked, the record chosen and written, and an out-of-date id
    // property dropped, all under that claim (saveNoteRecord). Other videos still save in parallel.
    await this.plugin.noteLinks.ready;
    const saved = await saveNoteRecord<VideoKnowledgeArtifact, VideoKnowledgeArtifact>(
      {
        records: this.plugin.noteRecords,
        locks: this.claimLocks,
        // A record that cannot be read stops the save (the result waits) instead of passing for
        // missing.
        load: (id) => this.loadIfStored(id),
        freeId: (videoId) => this.freeForkId(videoId),
        occupied: (id) => this.idStillUsed(id),
        adopt: (record) => {
          this.plugin.noteLinks.adopt(record);
          this.plugin.memoryIndex.upsert(record);
        },
        recoverUnread: () => this.plugin.recoverUnreadRecords(),
        dropProperty: (notePath, staleId, created) =>
          this.dropStaleRecordId(notePath, staleId, created),
      },
      {
        notePath: job.notePath,
        sourceHash,
        videoId: identity.artifactId,
        claimedId: job.input.claimedArtifactId,
        copiedFromId: job.input.copiedFromArtifactId,
        previous,
        expectedCreated: job.noteCtime,
      },
      async (target, noteCreated) => {
        // One record per note, decided by NoteRecords: a copy of the same video gets its own record
        // instead of taking over the original's evidence, study cards, highlights and progress.
        const artifactId = target.artifactId;
        const previous = target.previous;
        const forkedFrom = target.forkedFrom;
        if (job.mode === 'info-only' && previous) {
          // The record keeps its transcript, evidence, cards and highlights.
          const info = videoInfoOf(result);
          const written = await this.plugin.artifactStore.save({
            ...previous,
            source: {
              ...previous.source,
              note_path: source.note_path,
              note_created: noteCreated,
              note_removed_at: undefined,
            },
            title: info.video_title || previous.title,
            author: info.video_author || previous.author,
            platform: info.video_platform || previous.platform,
            duration: info.video_duration || previous.duration,
            cover: info.video_cover || previous.cover,
            updated_at: new Date().toISOString(),
          });
          this.plugin.memoryIndex.upsert(written);
          return written;
        }
        const localizedMedia = await new MediaAssetLocalizer(
          this.plugin.app.vault.adapter,
          managedMediaRoot,
        ).localizeResult(result, artifactId);
        result.video_segments = localizedMedia.result.video_segments;
        result.visual_evidence = localizedMedia.result.visual_evidence;

        const now = new Date().toISOString();
        const provenance = {
          ...(result.artifact || {}),
          schema_version: VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION,
          artifact_id: artifactId,
          source_url: source.url,
          source_hash: sourceHash,
          // What actually wrote the note: the light tier and its model, or the backend and the
          // model it reports. The setting is only a fallback for backends that report nothing.
          backend: result.artifact?.backend || (job.lite ? 'lite' : 'n8n'),
          model: result.artifact?.model || (job.lite ? undefined : this.plugin.settings.aiModel),
          prompt_profile: contentRouting.prompt_profile.id,
          prompt_version: result.artifact?.prompt_version || 'video-knowledge-v3',
          processing_depth:
            result.artifact?.processing_depth ||
            job.input.processingDepth ||
            this.plugin.settings.defaultProcessingDepth,
          content_routing: {
            source: contentRouting.source,
            confidence: contentRouting.confidence,
            reasons: contentRouting.reasons.map((reason) => reason.message),
            prompt_profile: contentRouting.prompt_profile.id,
          },
          generated_at: result.artifact?.generated_at || now,
          transcript_source: result.transcript_source || result.artifact?.transcript_source,
          media_asset_root: managedMediaRoot,
          warnings: uniqueStrings([
            ...(result.artifact?.warnings || []),
            ...localizedMedia.warnings,
          ]),
        } satisfies VideoKnowledgeArtifact['provenance'];

        const carried = carriedOver(previous, forkedFrom);
        const artifact: VideoKnowledgeArtifact = {
          schema_version: VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION,
          artifact_id: artifactId,
          source: {
            ...source,
            source_hash: sourceHash,
            // The note file this record belongs to: a different note later put at its path is not it.
            note_created: noteCreated,
            note_removed_at: undefined,
          },
          title: result.video_title || job.title,
          author: result.video_author,
          platform: result.video_platform || job.platform,
          duration: result.video_duration,
          cover: result.video_cover,
          content_type: result.content_type,
          timing_quality: result.timing_quality || 'none',
          transcript: result.video_transcript,
          segments: result.video_segments || [],
          claims: result.evidence_claims || [],
          visual_evidence: result.visual_evidence || [],
          attention: result.attention,
          learning: result.learning,
          // Reviewed cross-video relations are user-owned state, like highlights.
          // A backend omitting this optional field must not erase prior approvals.
          // `related_notes` is the reviewed state, never backend-owned output.
          // Suggestions are shown by Knowledge Lab and enter this array only via
          // ArtifactStore.updateRelatedNotes after explicit confirmation.
          related_notes: carried.relatedNotes,
          highlights: rebaseHighlightsForSegments(
            carried.highlights,
            carried.highlightSegments,
            result.video_segments || [],
          ),
          course_ids: await this.courseIdsFor(job, carried.previousForCourses),
          provenance,
          created_at: carried.createdAt || now,
          updated_at: now,
        };
        const written = await this.plugin.artifactStore.save(artifact);
        this.plugin.memoryIndex.upsert(written);
        return written;
      },
    );
    if (job.mode !== 'info-only' && saved.transcript?.trim()) {
      try {
        const reproducibility = await createReproducibilityManifest({
          source: saved.source,
          artifact_id: saved.artifact_id,
          transcript: saved.transcript,
          segments: saved.segments,
          evidence_claims: saved.claims,
          visual_evidence: saved.visual_evidence,
          backend: saved.provenance.backend || 'n8n',
          model: saved.provenance.model || this.plugin.settings.aiModel,
          prompt: saved.provenance.prompt_profile || 'video-content-general-v1',
          version: saved.provenance.prompt_version || 'video-knowledge-v3',
          depth: saved.provenance.processing_depth || this.plugin.settings.defaultProcessingDepth,
          generated_at: saved.provenance.generated_at || saved.updated_at,
        });
        await this.plugin.reproducibilityStore.save(reproducibility);
      } catch (error) {
        console.warn('[Video Summary] 可复现工件保存失败', error);
      }
    }
    result.artifact = {
      ...saved.provenance,
      artifact_id: saved.artifact_id,
      source_hash: saved.source.source_hash,
    };
    result.timing_quality = saved.timing_quality;
    job.input.artifactId = saved.artifact_id;
    job.input.claimedArtifactId = saved.artifact_id;
    if (job.notePath) this.copyOrigins.delete(job.notePath);
    job.input.highlightedSegmentIds = saved.highlights.map((highlight) => highlight.segment_id);
    return saved;
  }

  private async loadIfStored(artifactId: string): Promise<VideoKnowledgeArtifact | undefined> {
    try {
      return await this.plugin.artifactStore.load(artifactId);
    } catch (error) {
      if (error instanceof ArtifactNotFoundError) return undefined;
      throw error;
    }
  }

  /** A deleted copy's origin is forgotten, so a new note at the same path is not taken for it. */
  forgetCopy(path: string): void {
    this.copyOrigins.delete(path);
  }

  /** A remembered copy origin follows its note when the note is renamed. */
  followCopyRename(oldPath: string, newPath: string): void {
    const origin = this.copyOrigins.get(oldPath);
    if (origin === undefined) return;
    this.copyOrigins.delete(oldPath);
    this.copyOrigins.set(newPath, origin);
  }

  /** Remember where a re-run copy came from, so running it again after a failure keeps that. */
  rememberCopy(copyPath: string, copiedFrom: string): void {
    this.copyOrigins.set(copyPath, copiedFrom);
  }

  /** The record a note uses ('' when it has none): its links entry, else an older property. */
  recordIdOf(file: TFile): string {
    return this.plugin.noteRecords.recordIdFor(file.path) || '';
  }

  private claimLocks = new ClaimLocks();

  /**
   * After a note got its own record, an older id in its properties (copied from the original)
   * would still point readers at the original's record.
   */
  private async dropStaleRecordId(
    notePath: string,
    staleId: string,
    created: number | undefined,
  ): Promise<void> {
    const file = this.plugin.app.vault.getAbstractFileByPath(notePath);
    // Only the note this save was for: another file put at its path keeps its properties.
    if (!(file instanceof TFile) || file.stat.ctime !== created) return;
    await this.plugin.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      if (fm.video_artifact_id === staleId) delete fm.video_artifact_id;
    });
  }

  private noteCreatedAt(path: string | undefined): number | undefined {
    const file = path ? this.plugin.app.vault.getAbstractFileByPath(path) : null;
    return file instanceof TFile ? file.stat.ctime : undefined;
  }

  /** Whether study progress or a reproducibility manifest still use an id whose record is gone. */
  private async idStillUsed(id: string): Promise<boolean> {
    // A file that cannot be read counts as used: only an id known to be free is handed out.
    let progress;
    try {
      progress = await this.plugin.learningStore.getArtifactProgress(id);
    } catch {
      return true;
    }
    if (progress && Object.keys(progress.items).length > 0) return true;
    try {
      await this.plugin.reproducibilityStore.load(id);
      return true;
    } catch (error) {
      return (error as Error)?.name !== 'ReproducibilityManifestNotFoundError';
    }
  }

  /** A copy's new id, checked against the store so two copies never share one. */
  private async freeForkId(baseId: string): Promise<string> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const id = forkArtifactId(baseId, randomHex);
      if (!(await this.loadIfStored(id)) && !(await this.idStillUsed(id))) return id;
    }
    throw new Error('Could not find a free record id for the copy');
  }

  private attentionContextFor(job: ArtifactJobContext): AttentionUserContext | undefined {
    if (!job.notePath) return undefined;
    const file = this.plugin.app.vault.getAbstractFileByPath(job.notePath);
    if (!(file instanceof TFile)) return undefined;
    const frontmatter = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter;
    const terms = uniqueStrings(
      [
        ...toStrings(frontmatter?.video_interest_terms),
        ...toStrings(frontmatter?.research_topics),
        ...toStrings(frontmatter?.tags),
      ].filter((value) => !/^video-summary(?:\/|$)/i.test(value)),
    ).slice(0, 100);
    return terms.length
      ? {
          query_terms: terms,
          label: `笔记 ${file.path} 的显式 tags / research_topics`,
        }
      : undefined;
  }

  /**
   * Keep a course manifest and its managed index synchronized regardless of
   * whether processing was launched from the sidebar, command, or batch modal.
   */
  async updateCourseProgressForFile(
    file: TFile,
    status: CourseProgressStatus,
    percent: number,
    artifactId?: string,
  ): Promise<void> {
    try {
      const cached = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter;
      let courseId = stringValue(cached?.video_course_id);
      let itemId = stringValue(cached?.video_course_item_id);
      if (!courseId || !itemId) {
        const content = await this.plugin.app.vault.read(file);
        courseId ||= frontmatterScalar(content, 'video_course_id');
        itemId ||= frontmatterScalar(content, 'video_course_item_id');
      }
      if (!courseId || !itemId) return;
      await this.withCourseProgressLock(courseId, async () => {
        const saved = await this.plugin.courseStore.update(courseId, (manifest) => {
          const item = manifest.items.find((candidate) => candidate.item_id === itemId);
          if (!item) return;
          item.progress = {
            ...item.progress,
            status,
            percent: Math.min(100, Math.max(0, Math.round(percent))),
            note_path: file.path,
            ...(artifactId ? { artifact_id: artifactId } : {}),
            updated_at: new Date().toISOString(),
          };
        });
        if (!saved?.index_note_path) return;
        await syncCourseIndexAtomic(
          this.plugin.app.vault,
          this.plugin.courseStore,
          saved.course_id,
          false,
        );
      });
    } catch (error) {
      console.warn('[Video Summary] 课程进度更新失败', error);
      throw error;
    }
  }

  private async withCourseProgressLock<T>(
    courseId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.courseProgressLocks.get(courseId) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    this.courseProgressLocks.set(courseId, current);
    try {
      return await current;
    } finally {
      if (this.courseProgressLocks.get(courseId) === current) {
        this.courseProgressLocks.delete(courseId);
      }
    }
  }

  private async courseIdsFor(
    job: ArtifactJobContext,
    previous: VideoKnowledgeArtifact | undefined,
  ): Promise<string[]> {
    const ids = new Set(previous?.course_ids || []);
    if (!job.notePath) return [...ids].sort();
    const file = this.plugin.app.vault.getAbstractFileByPath(job.notePath);
    if (!(file instanceof TFile)) return [...ids].sort();
    const frontmatter = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter;
    const values = [frontmatter?.video_course_id, frontmatter?.video_course_ids].flat();
    const currentFileIds = new Set<string>();
    values.forEach((value) => {
      if (typeof value === 'string' && value.trim()) {
        currentFileIds.add(value.trim());
        ids.add(value.trim());
      }
    });
    if (currentFileIds.size === 0) {
      const content = await this.plugin.app.vault.read(file);
      const scalar = frontmatterScalar(content, 'video_course_id');
      if (scalar) ids.add(scalar);
    }
    return [...ids].sort();
  }

  /** The job's note, only while it is the same note (a note put at its path since is another). */
  private fileFor(job: Job): TFile | null {
    if (!job.notePath) return null;
    const file = this.plugin.app.vault.getAbstractFileByPath(job.notePath);
    if (!(file instanceof TFile)) return null;
    return job.noteCtime === undefined || file.stat.ctime === job.noteCtime ? file : null;
  }
}

/**
 * For a result kept from an earlier session, whose note was not recorded: what the run was given.
 * A reprocess of stored text names the record's link, which may be written another way.
 */
function originFromInput(input: VideoInput): NoteOrigin {
  return {
    url: input.skipSourceFetch ? '' : input.url || input.sourceUrl || '',
    provided: input.transcript || '',
    written: input.transcript || '',
  };
}

/** How long the notice for notes turned away stays, and how close in time they share it. */
const AWAY_NOTICE_MS = 8000;

function basenameOf(path: string): string {
  const name = path.split('/').pop() || path;
  return name.replace(/\.md$/i, '');
}

/** Fresh backend payloads never get to assert that a Vault path is already trusted. */
function stripBackendMediaAssetPaths(result: ProcessingResult): void {
  result.video_segments = result.video_segments?.map((segment) => ({
    ...segment,
    keyframe: segment.keyframe ? { ...segment.keyframe, path: undefined } : undefined,
  }));
  result.visual_evidence = result.visual_evidence?.map((evidence) => ({
    ...evidence,
    keyframe: evidence.keyframe ? { ...evidence.keyframe, path: undefined } : undefined,
  }));
}

function backendLostText(): string {
  return tr(
    '处理到一半后端停了，任务已中止。启动后端后点“重试”。',
    'The backend stopped in the middle of this job. Start the backend, then choose Retry.',
    'このジョブの途中でバックエンドが止まりました。バックエンドを起動してから「再試行」を押してください。',
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? errorMessage(error) : String(error);
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function toStrings(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(toStrings);
  if (typeof value !== 'string') return [];
  return value
    .split(/[,，]/)
    .map((item) => item.replace(/^#/, '').trim())
    .filter(Boolean);
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function frontmatterScalar(content: string, key: string): string {
  const block = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  if (!block) return '';
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = block.match(new RegExp(`^${escaped}:\\s*(.+?)\\s*$`, 'm'));
  if (!match) return '';
  return match[1].trim().replace(/^['"]|['"]$/g, '');
}

function hasPreNoteArtifactIdentity(input: VideoInput, result: ProcessingResult): boolean {
  return Boolean(
    input.url ||
    input.sourceUrl ||
    input.localFile ||
    input.localFiles?.length ||
    result.video_transcript?.trim() ||
    result.artifact?.source_url,
  );
}

function withAnalysisOptions(input: VideoInput, options: SubmitOptions): VideoInput {
  return {
    ...input,
    processingDepth: input.processingDepth || options.processingDepth,
    contentType: input.contentType || options.contentType,
    autoRoute: input.autoRoute ?? options.autoRoute,
    attentionAssessment: input.attentionAssessment ?? options.attentionAssessment,
    generateLearning: input.generateLearning ?? options.generateLearning,
  };
}
