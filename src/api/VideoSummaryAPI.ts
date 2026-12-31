import {
  fillNoteStyle,
  noteImagesFor,
  promptVersionFor,
  stampDate,
  youTubeVideoId,
} from '../core/NoteStyle';
import {
  ProcessingMode,
  SupportedLanguage,
  VideoInput,
  ProcessingResult,
  WebhookHistoryEntry,
  ConnectionTestResult,
  WorkflowHealthInfo,
  ProcessingDepth,
  RequestedContentType,
  WebhookAuthConfig,
  PayloadKeys,
} from '../types';
import { CacheManager } from '../utils/CacheManager';
import { UrlResolver } from '../utils/UrlResolver';
import type { RequestUrlParam, RequestUrlResponse, Vault } from 'obsidian';
import {
  BACKEND_DEFAULT_MODEL_LABEL,
  DEFAULT_WEBHOOK_AUTH_HEADER,
  RECOMMENDED_WORKFLOW,
} from '../constants';
import { normalizeRichProcessingResult } from '../core/KnowledgeModel';
import {
  buildContentRoutingPromptContract,
  CONTENT_ROUTER_CONTRACT_VERSION,
} from '../core/ContentRouter';
import { buildArtifactFingerprint, type ArtifactFingerprint } from '../core/ArtifactFingerprint';

import { errorMessage } from '../utils/errors';
import { asArray, asRecord, asText, isRecord, type JsonRecord } from '../utils/json';
import { tr } from '../utils/i18n';
import {
  type BackendRefusal,
  BackendRefusalError,
  connectionRefusalMessage,
  readRefusal,
  refusalMessage,
} from './BackendRefusal';
import {
  type BackendDiagnosis,
  type WebhookAnswer,
  diagnoseBackend,
  endpointOrigin,
} from '../core/BackendHealth';
const CACHE_ARTIFACT_SCHEMA_VERSION = 3;

/** How long a running but busy backend gets to answer the connection test. */
const SLOW_BACKEND_TIMEOUT_MS = 15000;

/**
 * 处理进度回调。n8n 是一次性 POST，拿不到中间态；目前只在命中缓存时调用，平时界面只显示计时。
 */
export type ProcessProgressReporter = (progress: {
  stageLabel?: string;
  progress?: number;
  message?: string;
}) => void;

const NO_SUMMARY = '服务器没有返回总结';
const NO_TRANSCRIPT = '服务器没有返回转录文本';
const BACKEND_ERROR = '后端报错';
/** The workflow's error branch puts its message in summary as "Error: …". */
const ERROR_SUMMARY = /^\s*Error\s*[:：]\s*/i;

/** What the mode needs and the reply lacks, or null. Video details alone do not count as content. */
export function missingContent(result: ProcessingResult, mode: ProcessingMode): string | null {
  if (mode === 'summary') {
    const summary = (result.summary || '').trim();
    const note = (result.note || '').trim();
    // The error branch leaves the note empty or puts an error there too. A summary that begins with
    // "Error:" over a real note is a summary.
    if (ERROR_SUMMARY.test(summary) && (!note || ERROR_SUMMARY.test(note))) {
      return `${BACKEND_ERROR}：${summary.replace(ERROR_SUMMARY, '').slice(0, 300)}`;
    }
    return note || summary ? null : NO_SUMMARY;
  }
  if (mode === 'transcript-only') {
    return (result.video_transcript || '').trim() || result.video_segments?.length
      ? null
      : NO_TRANSCRIPT;
  }
  return null;
}

interface WebhookReply {
  status: number;
  /** 2xx. */
  ok: boolean;
  text: string;
}

interface BatchOutcome {
  success: boolean;
  result?: ProcessingResult;
  error?: string;
  noteName: string;
}

/** Where a reply may carry a video detail, the first name that holds text winning. */
const DETAIL_FIELDS = [
  ['video_title', ['video_title', 'title', 'name']],
  ['video_author', ['video_author', 'author', 'channel', 'creator', 'uploader', 'up']],
  ['video_duration', ['video_duration', 'duration']],
  ['video_cover', ['video_cover', 'cover', 'thumbnail', 'thumbnail_url', 'thumbnailUrl']],
] as const;

const RICH_FIELDS = [
  'video_segments',
  'evidence_claims',
  'visual_evidence',
  'attention',
  'learning',
  'artifact',
];

/** Any of these in a wrapped object (`{ data: … }`) says it is the result. */
const RESULT_FIELDS = [
  ...RICH_FIELDS,
  ...DETAIL_FIELDS.map(([field]) => field),
  'summary',
  'note',
  'video_transcript',
  'content_type',
  'content_routing',
  'cover',
  'thumbnail',
  'metadata',
  'info',
];

const isNil = (value: unknown): boolean => value === undefined || value === null;
const filled = (value: unknown): boolean => typeof value === 'string' && value.trim() !== '';
const blank = (value: unknown): boolean => isNil(value) || value === '';

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function unlessEmpty<T>(list: T[] | undefined): T[] | undefined {
  return list?.length ? list : undefined;
}

function readStringArray(value: unknown): string[] | undefined {
  return unlessEmpty(asArray(value).flatMap((item) => readString(item) ?? []));
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** What the backend said in an error built by missingContent. */
function backendWords(message: string): string {
  return message.slice(BACKEND_ERROR.length).replace(/^[:：]\s*/, '');
}

/**
 * The one error item known to come from the video-details step and nothing else: Code: Parse
 * Metadata in backend/workflows/video-summary.json writes `{ error: "无法读取视频元数据", link }`
 * when yt-dlp printed no title and no stderr, and Set: Metadata (includeOtherFields) adds empty
 * video_author, video_title and video_duration. Every other error item, including Set: Error
 * Transcript's `{ error, video_transcript }` (shared by the details, download and model steps)
 * and a newer backend's `error_code: "needs_cookies"` (details or download), is not known to be
 * a side step, so it still fails the request.
 */
const DETAILS_FAILURE = '无法读取视频元数据';
function isDetailsFailure(item: JsonRecord): boolean {
  if (item.error !== DETAILS_FAILURE || typeof item.link !== 'string') return false;
  return Object.entries(item).every(
    ([key, value]) =>
      key === 'error' ||
      key === 'link' ||
      (['video_author', 'video_title', 'video_duration'].includes(key) && blank(value)),
  );
}

function hasTranscript(item: JsonRecord): boolean {
  const segments = item.video_segments;
  return filled(item.video_transcript) || (Array.isArray(segments) && segments.length > 0);
}

/** Whether an object holds any of the content a job is for. */
function carriesContent(item: JsonRecord): boolean {
  return filled(item.summary) || filled(item.note) || hasTranscript(item);
}

/**
 * Whether one object, on its own, carries what the mode is for, by the rule of
 * `missingContent`: a summary job needs a note or summary and no summary that is the workflow's
 * "Error: …" message; a transcript job needs transcript text or segments. Video details do not
 * count, and info-only jobs never count.
 */
function producesFor(mode: ProcessingMode, item: JsonRecord): boolean {
  if (mode === 'transcript-only') return hasTranscript(item);
  if (mode !== 'summary') return false;
  if (filled(item.summary) && ERROR_SUMMARY.test(String(item.summary))) return false;
  return filled(item.note) || filled(item.summary);
}

/** The Keychain does not sync: a secret entered on one device has to be entered on the next. */
function secretMissingText(): string {
  return tr(
    '这台设备的钥匙串里没有后端的鉴权 Secret，所以没有发送。请到“设置 → Video Summary → 连接 → 后端”填一次；钥匙串不随库同步，每台设备各填一次。',
    'This device’s Keychain has no auth secret for the backend, so nothing was sent. Enter it once in Settings → Video Summary → Connection → Backend; the Keychain does not sync, so every device needs it once.',
    'この端末のキーチェーンにバックエンドの認証 Secret がないため、送信しませんでした。Settings → Video Summary → Connection → Backend で一度入力してください。キーチェーンは同期されないので、端末ごとに必要です。',
  );
}

export class VideoSummaryAPI {
  private webhookUrl: string;
  private timeout = 30 * 60 * 1000;
  private debugMode = false;
  private aiModel: string = BACKEND_DEFAULT_MODEL_LABEL;
  private webhookAuth: WebhookAuthConfig = {
    headerName: DEFAULT_WEBHOOK_AUTH_HEADER,
    secret: '',
  };
  private cacheManager: CacheManager;
  private payloadKeys: PayloadKeys;
  private expandShortLinksEnabled = false;
  private analysisDefaults: {
    processingDepth: ProcessingDepth;
    contentType: RequestedContentType;
    autoRoute: boolean;
    attentionAssessment: boolean;
    generateLearning: boolean;
    noteStyle: string;
  } = {
    processingDepth: 'evidence',
    contentType: 'auto',
    autoRoute: true,
    attentionAssessment: true,
    generateLearning: false,
    noteStyle: '',
  };
  private webhookHistory: WebhookHistoryEntry[] = [];
  private webhookHistoryLimit = 50;
  private historyListener?: (history: WebhookHistoryEntry[]) => void;
  /** Shows a message that does not stop the job (the plugin passes Obsidian's Notice). */
  private noticeListener?: (message: string) => void;
  private controllers: Map<string, AbortController> = new Map();

  constructor(
    webhookUrl: string,
    vault: Vault,
    pluginDataPath?: string,
    payloadKeys?: PayloadKeys,
    webhookAuth?: Partial<WebhookAuthConfig>,
    timeoutMinutes?: number,
  ) {
    this.webhookUrl = webhookUrl;
    this.timeout = this.resolveTimeoutMs(timeoutMinutes);
    this.setWebhookAuth(webhookAuth);
    this.cacheManager = new CacheManager(vault, pluginDataPath);
    this.payloadKeys = payloadKeys || {
      mode: 'mode',
      language: 'language',
      ai: 'ai',
      info_only: 'info_only',
      link: 'link',
      provided_transcript: 'provided_transcript',
      local_file: 'local_file',
    };
  }

  setAiModel(model: string) {
    this.aiModel = model;
  }

  setPayloadKeys(keys: PayloadKeys) {
    this.payloadKeys = keys;
  }

  setWebhookAuth(auth?: Partial<WebhookAuthConfig>) {
    this.webhookAuth = {
      headerName: auth?.headerName?.trim() || DEFAULT_WEBHOOK_AUTH_HEADER,
      secret: typeof auth?.secret === 'string' ? auth.secret : '',
      missing: auth?.missing === true,
    };
  }

  private buildN8nHeaders(): Record<string, string> {
    const { headerName, secret, missing } = this.webhookAuth;
    if (!secret && missing) throw new Error(secretMissingText());
    const headers = { 'Content-Type': 'application/json' };
    if (!secret) return headers;
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(headerName)) {
      throw new Error('Webhook 鉴权 Header 名称无效。');
    }
    if (/[\0\r\n]/.test(secret)) {
      throw new Error('Webhook 鉴权 Secret 不能包含换行符或空字符。');
    }
    return { ...headers, [headerName]: secret };
  }

  private redactWebhookSecret(value: string): string {
    const secret = this.webhookAuth.secret;
    return secret && value.includes(secret) ? value.split(secret).join('[REDACTED]') : value;
  }

  /** 是否在发送前自动展开短链 */
  setExpandShortLinks(enabled: boolean) {
    this.expandShortLinksEnabled = enabled;
  }

  setAnalysisDefaults(defaults: Partial<typeof this.analysisDefaults>) {
    this.analysisDefaults = { ...this.analysisDefaults, ...defaults };
  }

  /**
   * 短链展开（fail-open）：失败时原样返回 input。
   * 在缓存检查之前调用，保证缓存 key 用的是展开后的最终链接。
   */
  private async resolveInputUrl(input: VideoInput): Promise<VideoInput> {
    if (!this.expandShortLinksEnabled || !input.url || !UrlResolver.isShortLink(input.url)) {
      return input;
    }
    try {
      const url = await UrlResolver.expandShortUrl(input.url);
      if (url) return { ...input, url };
    } catch {
      if (this.debugMode) console.warn('[VideoSummaryAPI] 短链展开失败，使用原链接');
    }
    return input;
  }

  setDebug(debug: boolean) {
    this.debugMode = debug;
  }

  /** 处理单个视频；同名任务仅允许一个并行请求，后来的会中止前一个 */
  processVideo(
    noteName: string,
    input: VideoInput,
    mode: ProcessingMode,
    language: SupportedLanguage = 'zh',
    useCache: boolean = true,
    onProgress?: ProcessProgressReporter,
    timeoutMinutes?: number,
  ): Promise<ProcessingResult> {
    const job = { noteName, input, mode, language, useCache, onProgress, timeoutMinutes };
    return this.request({ ...job, cancellable: true });
  }

  /** 简单处理视频（不更新笔记，也不按笔记名取消） */
  processVideoSimple(
    input: VideoInput,
    mode: ProcessingMode,
    language: SupportedLanguage = 'zh',
    useCache: boolean = true,
    timeoutMinutes?: number,
  ): Promise<ProcessingResult> {
    return this.request({ noteName: 'temp', input, mode, language, useCache, timeoutMinutes });
  }

  private async request(job: {
    noteName: string;
    input: VideoInput;
    mode: ProcessingMode;
    language: SupportedLanguage;
    useCache: boolean;
    timeoutMinutes?: number;
    onProgress?: ProcessProgressReporter;
    cancellable?: boolean;
  }): Promise<ProcessingResult> {
    const { noteName, mode, language, useCache } = job;
    // 短链先展开再处理（缓存 key 也用展开后的链接）
    const input = await this.resolveInputUrl(
      this.withAnalysisDefaults(this.forMode(job.input, mode)),
    );
    const cacheFingerprint = this.buildCacheFingerprint(input, mode, language);

    // 富结果只按完整指纹读取，不回退到无法验证 provenance 的旧 URL key。
    if (useCache) {
      const cachedResult = await this.cacheManager.getByFingerprint(cacheFingerprint);
      // An earlier version cached replies that had no summary; never serve those again.
      if (cachedResult && !missingContent(cachedResult, mode)) {
        if (this.debugMode) {
          console.debug(`[VideoSummaryAPI] 使用指纹缓存: ${cacheFingerprint.key}`);
        }
        job.onProgress?.({
          stageLabel: tr('命中缓存', 'From cache'),
          progress: 1,
          message: tr('命中缓存，未请求后端', 'From cache; the backend was not called'),
        });
        return cachedResult;
      }
    }

    const payload = this.buildPayload(noteName, input, mode, language);
    const requestTimeoutMs = this.resolveTimeoutMs(job.timeoutMinutes);
    const controller = new AbortController();
    if (job.cancellable) {
      this.controllers.get(noteName)?.abort();
      this.controllers.set(noteName, controller);
    }

    // 没有这个超时，挂起的请求会永久卡住
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, requestTimeoutMs);

    try {
      const response = await this.post(payload, requestTimeoutMs + 1000, controller.signal);
      if (!response.ok) throw this.httpFailure(response);

      const data = this.readJsonReply(response.text);
      const reply = this.parseSummaryReply(data, input, mode);
      const result = this.withCacheFingerprint(reply.result, cacheFingerprint);
      // Title and author alone are not a result: fail the job so it can be retried, and cache nothing.
      const missing = missingContent(result, mode);
      if (missing) throw new Error(missing);
      if (reply.detailsFailed) await this.reportDetailsFailure(mode, cacheFingerprint);

      this.recordWebhookResult({ result, input, mode, language });

      // 将结果存入缓存；有一步失败的结果不缓存，下次再处理时后端还能补上
      if (useCache && !reply.detailsFailed) {
        const label = this.cacheSourceLabel(input);
        await this.cacheManager.setByFingerprint(cacheFingerprint, result, label);
      }
      return result;
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        throw new Error(
          timedOut
            ? `请求超时（超过 ${Math.round(requestTimeoutMs / 60000)} 分钟未响应）`
            : '请求被取消',
        );
      }
      // A refusal keeps its type so retry logic can tell it apart from a passing problem.
      if (error instanceof BackendRefusalError) throw error;
      throw new Error(this.formatUserFacingError(error));
    } finally {
      window.clearTimeout(timeoutId);
      if (this.controllers.get(noteName) === controller) this.controllers.delete(noteName);
    }
  }

  getWebhookHistory(limit: number = this.webhookHistoryLimit) {
    return this.webhookHistory.slice(0, limit).map((entry) => ({ ...entry }));
  }

  normalizeWebhookPayload(data: unknown): ProcessingResult {
    return this.parseMergedReply(data, {});
  }

  setWebhookHistory(history: WebhookHistoryEntry[]) {
    this.webhookHistory = Array.isArray(history) ? [...history] : [];
  }

  onWebhookHistoryChange(listener: (history: WebhookHistoryEntry[]) => void) {
    this.historyListener = listener;
  }

  onNotice(listener: (message: string) => void) {
    this.noticeListener = listener;
  }

  /**
   * The result came back but the video-details step failed: say so without failing the job, and
   * drop any older cached result for the same request, which would otherwise be served next time
   * instead of asking the backend again. Nothing here sends a request.
   */
  private async reportDetailsFailure(mode: ProcessingMode, fingerprint: ArtifactFingerprint) {
    const message =
      mode === 'transcript-only'
        ? tr(
            '文稿拿到了，但后端没读到这条视频的信息，标题、作者、时长可能不全。',
            'Got the transcript, but the backend could not read the video details, so the title, author or length may be missing.',
            '文字起こしは取得できましたが、動画の情報を読み取れなかったため、タイトル・投稿者・長さが欠けているかもしれません。',
          )
        : tr(
            '总结拿到了，但后端没读到这条视频的信息，标题、作者、时长可能不全。',
            'Got the summary, but the backend could not read the video details, so the title, author or length may be missing.',
            '要約は取得できましたが、動画の情報を読み取れなかったため、タイトル・投稿者・長さが欠けているかもしれません。',
          );
    this.noticeListener?.(this.redactForUser(message));
    try {
      await this.cacheManager.removeByFingerprint(fingerprint);
    } catch (error) {
      console.warn('[VideoSummaryAPI] 清除旧缓存失败', error);
    }
  }

  /** Final pass over a message built from backend values: the webhook secret, in any case, goes. */
  private redactForUser(value: string): string {
    const { secret } = this.webhookAuth;
    if (!secret) return value;
    const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return this.redactWebhookSecret(value).replace(new RegExp(escaped, 'gi'), '[REDACTED]');
  }

  // 取消指定笔记的请求。
  async cancelByNoteName(noteName: string): Promise<void> {
    this.controllers.get(noteName)?.abort();
    this.controllers.delete(noteName);
  }

  getCacheStats() {
    return this.cacheManager.getStats();
  }

  /** 清空缓存；返回没能删掉的条数 */
  clearCache(): Promise<number> {
    return this.cacheManager.clear();
  }

  cleanupCache() {
    void this.cacheManager.cleanup();
  }

  setCacheConfig(maxSize: number, expiryDays: number) {
    this.cacheManager.setConfig(maxSize, expiryDays);
  }

  /** 禁用时连同现有缓存一起清空 */
  setCacheEnabled(enabled: boolean) {
    this.cacheManager.setEnabled(enabled);
    if (enabled) return;
    this.cacheManager
      .clear()
      .catch((error) => console.error('[VideoSummaryAPI] 清空缓存失败:', error));
  }

  /** 所有缓存项（用于预览） */
  getAllCacheItems() {
    return this.cacheManager.getAllItems();
  }

  removeCacheItem(key: string): Promise<boolean> {
    return this.cacheManager.removeItem(key);
  }

  private buildPayload(
    name: string,
    input: VideoInput,
    mode: ProcessingMode,
    language: SupportedLanguage,
  ) {
    const keys = this.payloadKeys;
    const metadata: JsonRecord = {
      [keys.mode]: mode,
      [keys.language]: language,
      [keys.ai]: this.aiModel,
    };
    if (mode === 'info-only') metadata[keys.info_only] = true;
    if (input.url && !input.skipSourceFetch) metadata[keys.link] = input.url;
    if (input.transcript) metadata[keys.provided_transcript] = input.transcript;
    if (input.localFile && !input.skipSourceFetch) metadata[keys.local_file] = input.localFile;
    // The key names are the user's: a field left out must not blank one that was renamed to it.
    for (const [key, value] of Object.entries(this.analysisMetadata(input, language))) {
      if (value !== undefined) metadata[key] = value;
    }
    return { name, metadata, content: '' };
  }

  /**
   * An info update is about the link. Sent with the note's transcript, the backend summarises the
   * transcript instead and never looks the video up.
   */
  private forMode(input: VideoInput, mode: ProcessingMode): VideoInput {
    if (mode !== 'info-only' || !input.url || input.skipSourceFetch) return input;
    return { ...input, transcript: undefined };
  }

  private withAnalysisDefaults(input: VideoInput) {
    const defaults = this.analysisDefaults;
    const depth = input.processingDepth || defaults.processingDepth;
    return {
      ...input,
      processingDepth: depth === 'deep-visual' ? ('evidence' as const) : depth,
      contentType: input.contentType || defaults.contentType,
      autoRoute: input.autoRoute ?? defaults.autoRoute,
      attentionAssessment: input.attentionAssessment ?? defaults.attentionAssessment,
      generateLearning: input.generateLearning ?? defaults.generateLearning,
    };
  }

  private buildCacheFingerprint(
    given: VideoInput,
    mode: ProcessingMode,
    language: SupportedLanguage,
  ): ArtifactFingerprint {
    const input = this.withAnalysisDefaults(given);
    return buildArtifactFingerprint({
      input,
      mode,
      language,
      model: this.aiModel,
      backend: 'n8n',
      schemaVersion: CACHE_ARTIFACT_SCHEMA_VERSION,
      processingDepth: input.processingDepth,
      requestedContentType: input.contentType,
      autoRoute: input.autoRoute,
      visual: input.processingDepth === 'quick' ? 'off' : 'keyframes',
      attention: input.attentionAssessment,
      learning: input.generateLearning,
      promptVersion: promptVersionFor(this.analysisDefaults.noteStyle),
    });
  }

  private withCacheFingerprint(
    result: ProcessingResult,
    fingerprint: ArtifactFingerprint,
  ): ProcessingResult {
    return {
      ...result,
      artifact: {
        ...(result.artifact || {}),
        schema_version: fingerprint.run.schema_version,
        source_hash: fingerprint.source.source_hash,
        transcript_hash: fingerprint.source.transcript_hash || result.artifact?.transcript_hash,
        backend: fingerprint.run.backend,
        model: fingerprint.run.model,
        prompt_version: fingerprint.run.prompt_version,
        processing_depth: fingerprint.run.processing_depth,
        fingerprint_version: fingerprint.version,
        fingerprint: fingerprint.key,
        fingerprint_digest: fingerprint.digest,
        run_hash: fingerprint.run_hash,
      },
    };
  }

  private cacheSourceLabel(input: VideoInput): string {
    return (
      input.url ||
      input.sourceUrl ||
      input.localFile ||
      input.localFiles?.filter(Boolean).join(', ') ||
      (input.transcript ? 'provided-transcript' : '')
    );
  }

  private analysisMetadata(given: VideoInput, language: SupportedLanguage): JsonRecord {
    const input = this.withAnalysisDefaults(given);
    const { noteStyle } = this.analysisDefaults;
    const { contentType, autoRoute, processingDepth } = input;
    const contract = buildContentRoutingPromptContract(contentType, autoRoute);
    const link = input.url || input.sourceUrl;
    return {
      artifact_schema_version: CACHE_ARTIFACT_SCHEMA_VERSION,
      prompt_version: promptVersionFor(noteStyle),
      // The backend learns the channel and duration only later; what is known is filled in.
      note_style: noteStyle.trim()
        ? fillNoteStyle(noteStyle, {
            date: stampDate(),
            videoId: youTubeVideoId(link) || '',
            language,
          })
        : undefined,
      note_images: unlessEmpty(noteImagesFor(link)),
      screen_notes: unlessEmpty(input.screenNotes),
      processing_depth: processingDepth,
      content_type: contentType,
      auto_route: autoRoute,
      content_router_contract: contract,
      prompt_profile:
        contentType === 'auto' ? CONTENT_ROUTER_CONTRACT_VERSION : contract.profiles[0]?.id,
      attention_assessment: input.attentionAssessment,
      generate_learning: input.generateLearning,
      ...(input.skipSourceFetch
        ? {
            skip_source_fetch: true,
            source_url_for_citation: input.sourceUrl || undefined,
            persisted_video_segments: unlessEmpty(input.persistedSegments),
            persisted_evidence_claims: unlessEmpty(input.persistedEvidenceClaims),
            persisted_visual_evidence: unlessEmpty(input.persistedVisualEvidence),
            persisted_run: input.persistedRun,
          }
        : {}),
      artifact_id: input.artifactId || undefined,
      highlighted_segment_ids: unlessEmpty([...new Set(input.highlightedSegmentIds)]),
      requested_capabilities: [
        'artifact-v3',
        'timestamped-segments',
        'evidence-claims',
        ...(processingDepth === 'quick' ? [] : ['visual-evidence']),
        ...(input.attentionAssessment ? ['attention-assessment'] : []),
        ...(input.generateLearning ? ['learning-package'] : []),
      ],
    };
  }

  private recordWebhookResult(entry: Omit<WebhookHistoryEntry, 'timestamp'>) {
    this.webhookHistory = [{ ...entry, timestamp: Date.now() }, ...this.webhookHistory].slice(
      0,
      this.webhookHistoryLimit,
    );
    this.historyListener?.(this.getWebhookHistory());
  }

  private resolveTimeoutMs(timeoutMinutes?: number): number {
    const minutes = Number(timeoutMinutes);
    return Number.isFinite(minutes) && minutes > 0 ? minutes * 60 * 1000 : this.timeout;
  }

  /** Network layer for webhook calls; Obsidian's requestUrl by default, replaceable in tests. */
  static transport: (request: RequestUrlParam) => Promise<RequestUrlResponse> = (request) =>
    import('obsidian').then(({ requestUrl }) => requestUrl(request));

  /**
   * n8n webhook calls go through Obsidian's native request layer (no browser fetch, no CORS).
   */
  private async post(
    body: unknown,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<WebhookReply> {
    const { status, text } = await VideoSummaryAPI.nativeRequest(
      {
        url: this.webhookUrl,
        method: 'POST',
        contentType: 'application/json',
        headers: this.buildN8nHeaders(),
        body: JSON.stringify(body),
      },
      timeoutMs,
      signal,
    );
    if (status < 200 || status > 599) throw new Error(`HTTP ${status}`);
    const emptyBody = [204, 205, 304].includes(status);
    return {
      status,
      ok: status < 300,
      // JSON.parse does not take a byte order mark.
      text: emptyBody ? '' : (text || '').replace(/^\uFEFF/, ''),
    };
  }

  private static async nativeRequest(
    request: RequestUrlParam,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<RequestUrlResponse> {
    const safeTimeoutMs = Math.max(1, Math.floor(Number(timeoutMs) || 1));
    let timeoutId: number | undefined;
    let onAbort = () => {};
    const stopped = new Promise<never>((_, reject) => {
      const stop = (name: string, message: string) =>
        reject(Object.assign(new Error(message), { name }));
      timeoutId = window.setTimeout(
        () => stop('TimeoutError', `${safeTimeoutMs}ms 内无响应（服务可能未启动）`),
        safeTimeoutMs,
      );
      onAbort = () => stop('AbortError', 'Aborted');
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    });

    try {
      return await Promise.race([VideoSummaryAPI.transport({ ...request, throw: false }), stopped]);
    } finally {
      window.clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * The result in a reply, and whether a side step failed beside it. The backend
   * answers 200 with one object per step and puts a failed step's message in that object's
   * `error` (backend/README.md); any error used to fail the whole request, even when only the
   * video details were missing. That still holds unless `sideStepReply` accepts the reply.
   */
  private parseSummaryReply(data: unknown, input: VideoInput, mode: ProcessingMode) {
    const accepted = this.sideStepReply(data, mode);
    return {
      result: this.parseMergedReply(accepted ?? data, input),
      detailsFailed: accepted !== null,
    };
  }

  /**
   * A reply array whose only failures are the video-details step (`isDetailsFailure`), and in
   * which exactly one object carries content and that object is what the mode needs. Each
   * object is unwrapped first (data/result/output/response, as unwrapResponsePayload does), and
   * an error on the wrapper or inside it counts. Returns the objects to merge: the content
   * object, the details-only objects, and from each failed item its link; null otherwise, so
   * anything uncertain fails as before.
   */
  private sideStepReply(data: unknown, mode: ProcessingMode): JsonRecord[] | null {
    if (!Array.isArray(data) || !data.every(isRecord)) return null;
    const entries = data.map((outer) => {
      const unwrapped = this.unwrapResponsePayload(outer);
      const inner = isRecord(unwrapped) ? unwrapped : outer;
      return { outer, inner, failed: Boolean(outer.error) || Boolean(inner.error) };
    });
    const failed = entries.filter((entry) => entry.failed);
    // A failed item is accepted only as itself, never wrapped.
    if (
      failed.length === 0 ||
      !failed.every((entry) => entry.inner === entry.outer && isDetailsFailure(entry.outer))
    ) {
      return null;
    }
    const content = entries.filter((entry) => !entry.failed && carriesContent(entry.inner));
    if (content.length !== 1 || !producesFor(mode, content[0].inner)) return null;
    return entries.map(({ failed, outer, inner }) => {
      if (!failed) return inner;
      return filled(outer.link) ? { link: outer.link } : {};
    });
  }

  private parseMergedReply(data: unknown, input: VideoInput): ProcessingResult {
    // n8n 可能返回数组，需要合并所有对象的数据
    let merged: unknown = data;
    if (Array.isArray(data)) {
      const combined: JsonRecord = {};
      for (const [key, value] of data.filter(isRecord).flatMap(Object.entries<unknown>)) {
        if (value === undefined || value === null) continue;
        // The first step that wrote text keeps it; details are the latest step's.
        const keepsFirst = key === 'summary' || key === 'note' || key === 'video_transcript';
        if (!keepsFirst || blank(combined[key])) combined[key] = value;
      }
      merged = combined;
    }

    // 检查是否是错误响应。包装层（data/result/output/response 之外）的 error 也算：
    // 解包会丢掉外层，以前 `[{ data: { summary } }, { error }]` 因此被当成成功。
    const payload = this.unwrapResponsePayload(merged);
    const replyError = asRecord(payload).error || asRecord(merged).error;
    if (replyError) throw new Error(asText(replyError) ?? JSON.stringify(replyError));
    if (!isRecord(payload)) throw new Error('服务器返回无效的数据格式');

    // 兼容 info-only/summary 混合数据的字段命名（支持嵌套结构）
    const infoSources = [
      payload,
      payload.info,
      payload.videoInfo,
      payload.video_info,
      payload.metadata,
    ].filter(isRecord);
    const result: ProcessingResult = {};
    if (payload.summary && typeof payload.summary === 'string') result.summary = payload.summary;
    if (payload.note && typeof payload.note === 'string') {
      // 处理换行符
      result.note = payload.note.replace(/\\n/g, '\n');
    }
    if (payload.video_transcript && typeof payload.video_transcript === 'string') {
      result.video_transcript = payload.video_transcript;
    }
    for (const [field, aliases] of DETAIL_FIELDS) {
      const found = infoSources
        .flatMap((source) => aliases.map((key) => readString(source[key])))
        .find(Boolean);
      if (found) payload[field] = found;
      const value = payload[field];
      if (value && typeof value === 'string') result[field] = value;
    }
    for (const field of ['note_title', 'tldr'] as const) {
      const value = readString(payload[field]);
      if (value) result[field] = value;
    }

    const hasRichPayload = RICH_FIELDS.some((field) => !isNil(payload[field]));
    if (Object.keys(result).length === 0 && !hasRichPayload) {
      throw new Error('服务器返回的数据中没有有效内容');
    }

    return normalizeRichProcessingResult(result, payload, {
      sourceUrl: input.sourceUrl || input.url,
      backend: 'n8n',
      model: this.aiModel,
      processingDepth: input.processingDepth,
      promptVersion: promptVersionFor(this.analysisDefaults.noteStyle),
      requestedContentType: input.contentType,
      autoRoute: input.autoRoute,
    });
  }

  private unwrapResponsePayload(payload: unknown): unknown {
    if (!isRecord(payload)) return payload;
    const inner = ['data', 'result', 'output', 'response']
      .map((key) => payload[key])
      .filter(isRecord)
      .find((candidate) => RESULT_FIELDS.some((field) => candidate[field] !== undefined));
    return inner ?? payload;
  }

  // 批量处理API - 支持实时回调
  async batchProcess(
    requests: Array<{
      noteName: string;
      input: VideoInput;
      mode: ProcessingMode;
      language: SupportedLanguage;
    }>,
    concurrency: number = 3,
    onProgress?: (result: BatchOutcome & { index: number }) => void | Promise<void>,
    useCache: boolean = true,
  ): Promise<BatchOutcome[]> {
    const results: BatchOutcome[] = [];
    const size = Math.max(1, Math.floor(Number(concurrency) || 1));
    for (let start = 0; start < requests.length; start += size) {
      const chunk = requests.slice(start, start + size);
      const outcomes = chunk.map(async ({ noteName, input, mode, language }, offset) => {
        const finish = async (outcome: BatchOutcome) => {
          await onProgress?.({ ...outcome, index: start + offset });
          return outcome;
        };
        try {
          const result = await this.processVideo(noteName, input, mode, language, useCache);
          return await finish({ success: true, result, noteName });
        } catch (error) {
          return finish({ success: false, error: errorMessage(error), noteName });
        }
      });
      results.push(...(await Promise.all(outcomes)));
    }
    return results;
  }

  /**
   * 体检：POST 一次测试 payload，再按结果分出“没有服务／工作流没激活／工作流出错／空响应”。
   * 只有 404 时才多问一次 n8n 自己的 /healthz，用来区分“工作流没激活”和“地址不对”。
   */
  async diagnose(timeoutMs = 4000): Promise<BackendDiagnosis> {
    const url = (this.webhookUrl || '').trim();
    if (!url) return { ok: false, fault: 'not-configured', checkedAt: Date.now() };

    if (this.webhookAuth.missing && !this.webhookAuth.secret) {
      return { ok: false, fault: 'no-secret', checkedAt: Date.now() };
    }

    const ask = async (wait: number): Promise<WebhookAnswer> => {
      try {
        const response = await VideoSummaryAPI.nativeRequest(
          {
            url,
            method: 'POST',
            contentType: 'application/json',
            headers: this.buildN8nHeaders(),
            body: JSON.stringify(this.buildConnectionTestPayload()),
          },
          wait,
        );
        return { status: response.status, bodyEmpty: !(response.text || '').trim() };
      } catch (error) {
        return (error as Error)?.name === 'TimeoutError'
          ? { timedOut: true }
          : { networkError: errorMessage(error) };
      }
    };
    let answer = await ask(timeoutMs);
    // A backend busy with a video can take longer than the short check to answer the test.
    // When the service itself is up, give the workflow one longer try before calling it down.
    // Only a health page that answers 2xx is a backend that is running but busy; a custom
    // workflow without one is not sent the test request a second time.
    if (answer.timedOut && (await this.pingService(timeoutMs, true))) {
      answer = await ask(Math.max(timeoutMs, SLOW_BACKEND_TIMEOUT_MS));
    }
    const serviceUp = answer.status === 404 ? await this.pingService(timeoutMs) : undefined;
    return diagnoseBackend(answer, serviceUp, Date.now());
  }

  /** n8n 进程还在不在：/healthz 有任何 HTTP 应答都算在。只用于处理中的掉线探测。 */
  async pingService(timeoutMs = 4000, healthyOnly = false): Promise<boolean> {
    const origin = endpointOrigin(this.webhookUrl || '');
    if (!origin) return false;
    try {
      const response = await VideoSummaryAPI.nativeRequest(
        { url: `${origin}/healthz`, method: 'GET' },
        timeoutMs,
      );
      return !healthyOnly || (response.status >= 200 && response.status < 300);
    } catch {
      return false;
    }
  }

  // 测试连接（返回耗时、响应片段和下一步建议，便于诊断）
  async testConnection(): Promise<ConnectionTestResult> {
    const started = Date.now();
    try {
      const { status, ok, text } = await this.post(
        this.buildConnectionTestPayload(),
        this.resolveTimeoutMs(),
      );
      const reply = {
        durationMs: Date.now() - started,
        status,
        bodySnippet: this.redactWebhookSecret(text.slice(0, 180)),
      };
      const fail = (error: string) => ({
        ...reply,
        success: false,
        error,
        hint: this.getConnectionHint(error),
      });

      if (!ok) {
        const reason = this.refusalText(readRefusal(status, text), connectionRefusalMessage);
        // A refusal is a reason, not a fault in the reply: show the reason, not the raw body.
        if (reason) {
          return { success: false, durationMs: reply.durationMs, status, error: reason };
        }
        return fail(this.formatHttpError(status, text));
      }
      if (!text.trim()) {
        return {
          ...fail(tr('服务器返回空响应', 'The server returned an empty response')),
          bodySnippet: undefined,
        };
      }

      const parsed = tryParseJson(text);
      if (!parsed) {
        if (!['测试成功', '测试成功！', 'ok', 'success'].includes(text.trim().toLowerCase())) {
          return fail(tr('服务器返回的不是 JSON', 'The server did not return JSON'));
        }
        const warnings = [
          tr(
            '当前工作流测试分支未返回版本信息。建议重新导入仓库内最新 workflow。',
            "This workflow's test branch returned no version. Import the latest workflow from the repository again.",
          ),
        ];
        return { ...reply, success: true, warnings };
      }
      if (isRecord(parsed) && parsed.error) {
        return fail(this.redactWebhookSecret(errorMessage(parsed.error)));
      }

      const workflow = this.extractWorkflowHealthInfo(parsed);
      const warnings = this.getWorkflowCompatibilityWarnings(workflow);
      return { ...reply, success: true, workflow, warnings };
    } catch (error) {
      const message = this.formatUserFacingError(error);
      return {
        success: false,
        durationMs: Date.now() - started,
        error: message,
        hint: this.getConnectionHint(message),
      };
    }
  }

  /**
   * Ask the packaged backend for its health report. `deep` also lists the model provider's models
   * and transcribes a one-second sample, which proves both keys work.
   */
  async checkBackend(
    deep: boolean,
  ): Promise<{ status?: number; error?: string; report?: unknown }> {
    try {
      const { status, text } = await this.post(
        { name: 'test', metadata: deep ? { check: 'deep' } : {}, content: '' },
        deep ? 120_000 : 15_000,
      );
      return { status, report: tryParseJson(text) ?? undefined };
    } catch (error) {
      return { error: this.redactWebhookSecret(errorMessage(error)) };
    }
  }

  /** Save a Netscape cookies.txt for one platform into the backend's cookies folder. */
  async uploadCookies(
    platform: string,
    cookies: string,
  ): Promise<{ ok: boolean; message: string }> {
    try {
      const { status, ok, text } = await this.post(
        { name: 'save-cookies', metadata: { platform, cookies }, content: '' },
        30_000,
      );
      const parsed = tryParseJson(text);
      if (ok && isRecord(parsed) && parsed.ok === true) {
        const count = String(parsed.cookies);
        return { ok: true, message: tr(`已保存 ${count} 条 cookie。`, `Saved ${count} cookies.`) };
      }
      if (status !== 500) throw new Error(`HTTP ${status}`);
      return {
        ok: false,
        message: tr(
          '后端没接受这段内容：需要浏览器扩展导出的 cookies.txt（每行用 Tab 分隔的 7 列），并且包含这个网站的 cookie。',
          "The backend did not accept this: it needs a cookies.txt exported by a browser extension (7 tab-separated columns per line) that contains this site's cookies.",
        ),
      };
    } catch (error) {
      return { ok: false, message: this.formatUserFacingError(error) };
    }
  }

  /** Summarise a short built-in text end to end; proves the model really answers. */
  async trialRun(
    sample: string,
    language: SupportedLanguage = 'zh',
  ): Promise<{ ok: boolean; durationMs: number; message: string }> {
    const started = Date.now();
    const finish = (ok: boolean, message: string) => ({
      ok,
      durationMs: Date.now() - started,
      message,
    });
    try {
      const name = tr('首次配置试运行', 'First-run trial');
      const { status, ok, text } = await this.post(
        this.buildPayload(name, { transcript: sample }, 'summary', language),
        180_000,
      );
      if (!ok) throw new Error(`HTTP ${status}`);
      const parsed = tryParseJson(text);
      const first = Array.isArray(parsed) ? (parsed[0] as unknown) : parsed;
      const summary = readString(asRecord(first).summary) || '';
      if (!summary || summary.startsWith('Error')) {
        const reason = summary.replace(/^Error:\s*/, '');
        return finish(
          false,
          reason || tr('后端没有返回总结。', 'The backend returned no summary.'),
        );
      }
      // The summary is one or two sentences; cut only a runaway reply, and say that it was cut.
      return finish(true, summary.length > 400 ? `${summary.slice(0, 400)}…` : summary);
    } catch (error) {
      return finish(false, this.formatUserFacingError(error));
    }
  }

  private buildConnectionTestPayload() {
    return this.buildPayload('test', {}, 'transcript-only', 'zh');
  }

  private extractWorkflowHealthInfo(payload: unknown): WorkflowHealthInfo | undefined {
    const source = asRecord(payload);
    const workflow =
      source.workflow || source.videoSummaryWorkflow || asRecord(source.health).workflow;
    if (!isRecord(workflow)) return undefined;
    return {
      name: readString(workflow.name),
      version: readString(workflow.version),
      variant: readString(workflow.variant),
      webhookPath: readString(workflow.webhookPath || workflow.webhook_path),
      models: readStringArray(workflow.models),
      requiredTools: readStringArray(workflow.requiredTools || workflow.required_tools),
      uploadsPath: readString(workflow.uploadsPath || workflow.uploads_path),
    };
  }

  private getWorkflowCompatibilityWarnings(workflow?: WorkflowHealthInfo): string[] {
    if (!workflow) {
      return [
        tr(
          '当前工作流未返回版本信息。建议重新导入仓库内最新 workflow 后再运行诊断。',
          'This workflow returned no version. Import the latest workflow from the repository, then run diagnostics again.',
        ),
      ];
    }

    const { version, webhookPath, models = [], requiredTools: tools = [] } = workflow;
    const wanted = RECOMMENDED_WORKFLOW;
    const missingModels = wanted.models.filter((model) => !models.includes(model));
    const missingTools = wanted.requiredTools.filter((tool) => !tools.includes(tool));
    const warnings: string[] = [];
    if (!version) {
      warnings.push(
        tr(
          `workflow 未声明版本。推荐版本是 ${wanted.version}。`,
          `The workflow declares no version. The recommended version is ${wanted.version}.`,
        ),
      );
    } else if (version !== wanted.version) {
      warnings.push(
        tr(
          `当前 workflow 版本是 ${version}，推荐版本是 ${wanted.version}。`,
          `This workflow is version ${version}; the recommended version is ${wanted.version}.`,
        ),
      );
    }
    if (webhookPath && webhookPath !== wanted.webhookPath) {
      warnings.push(
        tr(
          `当前 webhook path 是 ${webhookPath}，推荐 path 是 ${wanted.webhookPath}。`,
          `This webhook path is ${webhookPath}; the recommended path is ${wanted.webhookPath}.`,
        ),
      );
    }
    if (models.length > 0 && missingModels.length > 0) {
      warnings.push(
        tr(
          `workflow 未声明推荐模型标签: ${missingModels.join(', ')}。`,
          `The workflow does not declare the recommended model tags: ${missingModels.join(', ')}.`,
        ),
      );
    }
    if (tools.length > 0 && missingTools.length > 0) {
      warnings.push(
        tr(
          `workflow 未声明推荐媒体工具: ${missingTools.join(', ')}。`,
          `The workflow does not declare the recommended media tools: ${missingTools.join(', ')}.`,
        ),
      );
    }
    return warnings;
  }

  private readJsonReply(text: string): unknown {
    if (!text.trim()) throw new Error('服务器返回空响应');
    const parsed = tryParseJson(text);
    if (!parsed) throw new Error(`服务器返回的不是 JSON${this.replySnippet(text)}`);
    return parsed;
  }

  private replySnippet(text: string): string {
    const cut = text.length > 180 ? `${text.slice(0, 180)}...` : text;
    return cut && `。响应片段: ${this.redactWebhookSecret(cut)}`;
  }

  /** What to show for a refusal; '' when the reply is not one or gives no reason. */
  private refusalText(refusal: BackendRefusal | null, known = refusalMessage): string {
    if (!refusal) return '';
    // A code this plugin does not know shows the backend's own text, through the text-matched hints.
    const text =
      known(refusal) ?? (refusal.error && this.formatUserFacingError(new Error(refusal.error)));
    return this.redactForUser(text);
  }

  /**
   * The error for a reply that is not 2xx. A 4xx refusal with a reason code becomes a message for
   * that code, or the backend's own text for a code this plugin does not know (which the
   * text-matched hints in formatUserFacingError still read). Any other reply reads as before.
   */
  private httpFailure({ status, text }: WebhookReply): Error {
    const refusal = readRefusal(status, text);
    const message = this.refusalText(refusal);
    return refusal && message
      ? new BackendRefusalError(message, refusal.code, status)
      : new Error(this.formatHttpError(status, text));
  }

  private formatHttpError(status: number, text: string): string {
    return `HTTP ${status} ${this.replySnippet(text)}`;
  }

  formatUserFacingError(error: unknown): string {
    if (error instanceof BackendRefusalError) return error.message;
    const message = this.redactWebhookSecret(errorMessage(error));
    const lower = message.toLowerCase();
    const has = (...parts: string[]) => parts.some((part) => message.includes(part));
    const says = (...parts: string[]) => parts.some((part) => lower.includes(part));

    // The first line that applies is the one shown.
    const reasons: Array<[applies: boolean, zh: string, en: string]> = [
      [has('请求被取消'), '请求已取消。', 'Request cancelled.'],
      [
        has('HTTP 404'),
        `后端还没准备好，或者地址不对。第一次启动要等一分钟左右；如果一直这样，确认连接码里的端口和启动脚本显示的一致。当前地址: ${this.webhookUrl}`,
        `The backend is not ready yet, or the address is wrong. The first start takes about a minute; if it stays like this, check that the port in the connection code matches the start script. Current address: ${this.webhookUrl}`,
      ],
      [
        has('HTTP 401', 'HTTP 403'),
        '后端拒绝了这个连接码。在后端文件夹运行 vs-backend code，把连接码重新粘贴到设置的“首次配置”。',
        'The backend rejected this connection code. Run vs-backend code in the backend folder and paste the code again into first-run setup.',
      ],
      [
        says('bilibili') && says('http error 412', 'precondition failed'),
        'B 站拒绝了下载请求。先在首次配置里扫码登录 B 站；仍失败时换新版后端，新版带新的下载器。',
        'Bilibili refused the download. Log in to Bilibili in first-run setup; if it still fails, install the newest backend, which comes with a newer downloader.',
      ],
      // Douyin and Xiaohongshu now need a browser session to read; the backend does not use the
      // user's browser cookies, so offer what works without them.
      [
        says('[douyin]') && says('fresh cookies'),
        '抖音要求登录后才给这条视频。在 Chrome 里登录 douyin.com，然后在浏览器扩展的设置里点“抖音登录 · 同步”，再重试。',
        'Douyin wants a signed-in viewer for this video. Sign in at douyin.com in Chrome, press Douyin sign-in · Sync in the browser extension settings, then retry.',
      ],
      [
        has('WECHAT_CHANNELS_VIDEO'),
        '这篇公众号里的视频是嵌入的视频号，微信不给下载地址，读不到。可以在微信里打开视频号，复制文案贴到侧栏；或者手动录下来，再拖进侧栏。',
        'The video in this WeChat article is an embedded Channels (视频号) video, which WeChat gives no download address for. Copy its text from WeChat into the side panel, or record it yourself and drop the file in.',
      ],
      [
        has('WECHAT_NO_VIDEO'),
        '这篇公众号文章里没有视频。纯文字文章要在设置里填好 AI 模型，插件会直接读正文总结。',
        'This WeChat article has no video. For text-only articles, set up an AI model in settings and the plugin reads the article itself.',
      ],
      [
        has('WECHAT_VERIFY'),
        '微信要求先做人机验证才给看这篇文章，后端过不去。过一会儿再试；或者在浏览器打开文章，复制正文贴到侧栏。',
        'WeChat asked for a verification before showing this article, which the backend cannot pass. Try again later, or open the article in a browser and paste its text into the side panel.',
      ],
      [
        has('WECHAT_DELETED'),
        '这篇公众号文章已被删除或屏蔽。',
        'This WeChat article was deleted or blocked.',
      ],
      [
        has('WECHAT_SILENT'),
        '这篇公众号里的视频没有声音，没有可以转写的内容。',
        'The video in this WeChat article has no sound, so there is nothing to transcribe.',
      ],
      [
        has('WECHAT_TOO_LONG', 'WECHAT_TOO_LARGE'),
        '这篇公众号里的视频太长或太大（上限 4 小时、600 MB），没有下载。',
        'The video in this WeChat article is too long or too large (4 hours, 600 MB at most); it was not downloaded.',
      ],
      [
        says('[twitter]') && says('no video could be found'),
        '这条 X 帖子里没有视频。',
        'This X post has no video.',
      ],
      [
        says('[twitter]') && says('unavailable', 'suspended', 'deleted'),
        '这条 X 帖子已删除、设了权限，或者作者账号被封。',
        'This X post was deleted, is protected, or its account is suspended.',
      ],
      [
        says('[twitter]'),
        'X 要登录后才给这条视频。在 Chrome 里登录 x.com，然后在浏览器扩展的设置里点“X 登录 · 同步”，再重试。',
        'X wants a signed-in viewer for this video. Sign in at x.com in Chrome, press X sign-in · Sync in the browser extension settings, then retry.',
      ],
      [
        has('X URL must point to one post'),
        '这个 X 链接不是一条帖子。打开带视频的那条帖子，复制它的链接（地址里有 /status/）。',
        'This X link is not a single post. Open the post with the video and copy its link (it has /status/ in it).',
      ],
      [
        says('[xiaohongshu]') && says('no video formats found'),
        '小红书目前读不到这条笔记的视频。可以把文案复制下来，粘贴到侧栏总结；或者截图保存；也可以手动下载视频，再拖进侧栏。',
        "Xiaohongshu can't be read at the moment. Copy the post's text and paste it into the side panel, save a screenshot, or download the video yourself and drop it into the side panel.",
      ],
      [
        says('sign in to confirm'),
        'YouTube 暂时要求确认“不是机器人”，常见于短时间内处理太多视频或用了 VPN。过一会儿再试；急用时可以手动下载视频，再拖进侧栏。',
        'YouTube wants to confirm you are not a bot, which happens after many videos in a short time or behind a VPN. Try again later; if it is urgent, download the video yourself and drop it into the side panel.',
      ],
      [
        says('yt-dlp') && says('not found'),
        '后端缺少 yt-dlp。请用后端安装包里的启动脚本启动，不要用官方 n8n 镜像。',
        'The backend has no yt-dlp. Start it with the start script from the backend package, not the official n8n image.',
      ],
      [
        says('ffmpeg') && says('not found'),
        '后端缺少 ffmpeg。请用后端安装包里的启动脚本启动，不要用官方 n8n 镜像。',
        'The backend has no ffmpeg. Start it with the start script from the backend package, not the official n8n image.',
      ],
      [
        has('HTTP 500', 'HTTP 502', 'HTTP 503'),
        `后端处理时出错。在后端文件夹运行 vs-backend logs 查看日志。原始错误: ${message}`,
        `The backend failed while processing. Run vs-backend logs in the backend folder. Original error: ${message}`,
      ],
      [
        says('failed to fetch', 'load failed', 'networkerror', 'connection refused'),
        `无法连接后端，它没在运行。点状态栏的“视频 离线”，再点“启动后端”；或者打开 Docker 后运行后端文件夹里的启动脚本。当前地址: ${this.webhookUrl}`,
        `Cannot reach the backend; it is not running. Click "Video offline" in the status bar and choose Start backend, or open Docker and run the start script in the backend folder. Current address: ${this.webhookUrl}`,
      ],
      [
        has('服务器返回空响应'),
        '后端收到了请求但没有回内容：工作流里有节点出错，或回复节点断开了。打开 n8n 的 Executions，看最近一次执行停在哪个节点。',
        'The backend took the request and sent nothing back: a node in the workflow failed, or the Respond node is disconnected. Open Executions in n8n and see where the latest run stopped.',
      ],
      [
        has('服务器返回的不是 JSON'),
        `${message}。请确认 URL 指向 n8n Webhook，而不是 n8n 登录页、反向代理错误页或普通网页。`,
        `${message}. Make sure the URL points at the n8n webhook, not the n8n login page, a proxy error page or a normal web page.`,
      ],
      [
        message.startsWith(BACKEND_ERROR),
        `后端没写出总结，笔记没有写。可以重试；连着几次都这样，检查 n8n 里的模型和凭据。后端的原话：${backendWords(message)}`,
        `The backend did not write a summary, so nothing was written. Retry; if it keeps happening, check the model and its credential in n8n. The backend said: ${backendWords(message)}`,
      ],
      [
        has(NO_SUMMARY),
        '后端只回了视频信息，没有总结，笔记没有写。可以重试；连着几次都这样，就贴一份文稿。',
        'The backend sent the video details but no summary, so nothing was written. Retry; if it keeps happening, paste a transcript.',
      ],
      [
        has(NO_TRANSCRIPT),
        '后端只回了视频信息，没有转录文本，笔记没有写。可以重试。',
        'The backend sent the video details but no transcript text, so nothing was written. Retry.',
      ],
      [
        has('服务器返回的数据中没有有效内容'),
        '处理服务已响应，但没有返回 summary、note、video_transcript 或视频信息字段。请检查 n8n 最后的 Respond to Webhook 输出。',
        'The backend answered without summary, note, video_transcript or video info fields. Check the last Respond: Result node in n8n.',
      ],
      [
        !message,
        '未知错误。请打开调试模式后重试，并查看 Obsidian 开发者控制台。',
        "Unknown error. Turn on debug mode, try again and check Obsidian's developer console.",
      ],
    ];
    const reason = reasons.find(([applies]) => applies);
    return reason ? tr(reason[1], reason[2]) : message;
  }

  private getConnectionHint(message: string): string {
    const hints: Array<[RegExp, string, string]> = [
      [
        /Webhook 不存在|HTTP 404|后端还没准备好|not ready yet/,
        '等一分钟再试；仍不行就重新运行启动脚本，并重新粘贴它显示的连接码。',
        'Wait a minute and try again; if it still fails, run the start script again and paste the connection code it shows.',
      ],
      [
        /无法连接处理服务|无法连接后端|Cannot reach the backend/,
        '先打开 Docker，再在后端文件夹运行启动脚本（macOS 双击 start-mac.command，Windows 双击 start-windows.cmd）。',
        'Open Docker, then run the start script in the backend folder (macOS: double-click start-mac.command; Windows: double-click start-windows.cmd).',
      ],
      [
        /Bilibili 拒绝|B 站拒绝|Bilibili refused/,
        '先在首次配置里扫码登录 B 站；仍失败时换新版后端。',
        'Log in to Bilibili in first-run setup; if it still fails, install the newest backend.',
      ],
      [
        /空响应|empty response/,
        '检查 Respond: Health Report 节点是否仍连接在测试分支上。',
        'Check that the Respond: Health Report node is still connected to the test branch.',
      ],
      [
        /不是 JSON|没有有效内容|not JSON|without summary/,
        '检查最后一个 Respond: Result 节点，确保返回 JSON，且包含 note、summary、video_transcript 或 video_title。',
        'Check the last Respond: Result node: it must return JSON with note, summary, video_transcript or video_title.',
      ],
      [
        /拒绝访问|refused access|rejected this connection code/,
        '如果你使用远程 n8n，请检查登录、反向代理和 CORS/鉴权配置。',
        'If you use a remote n8n, check login, reverse proxy and CORS/auth settings.',
      ],
      [
        /^/,
        '打开 Obsidian 设置里的调试模式，然后查看 n8n Execution 日志定位失败节点。',
        'Turn on debug mode in Obsidian settings, then read the n8n execution log to find the failing node.',
      ],
    ];
    const hint = hints.find(([pattern]) => pattern.test(message));
    return hint ? tr(hint[1], hint[2]) : '';
  }
}
