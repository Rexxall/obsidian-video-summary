import type { AiSlot, ModelCacheData } from './vendor/rex-ai-kit/index';
import type { EditableKey } from './core/EditablePrompts';
import type { PromptBase } from './core/PromptVersions';
import { TFile } from 'obsidian';

export interface WebhookAuthConfig {
  /** HTTP header name used by an authenticated n8n Webhook. */
  headerName: string;
  /** Secret header value. An empty string disables webhook authentication. */
  secret: string;
  /** The server asks for a secret that this device does not have: nothing is sent. */
  missing?: boolean;
}

export interface WebhookProfile extends WebhookAuthConfig {
  id: string;
  name: string;
  url: string;
  /** While `url` is empty: the address the secret was used with. */
  secretServer?: string;
  /**
   * Only in data.json: true when the server needs a secret, kept in each device's Keychain; false when
   * it was emptied by hand.
   */
  secretInKeychain?: boolean;
  /** Only in data.json: a device without a working Keychain needs the secret here. */
  secretStaysInFile?: boolean;
}

export type ProcessingDepth = 'quick' | 'evidence' | 'deep-visual';

export type VideoContentType =
  | 'course'
  | 'interview'
  | 'tutorial'
  | 'news'
  | 'meeting'
  | 'review'
  | 'general';

export type RequestedContentType = VideoContentType | 'auto';

export type ContentRoutingSource = 'manual' | 'backend' | 'local' | 'fallback';

export type ContentRoutingSignal =
  | 'request'
  | 'backend'
  | 'title'
  | 'author'
  | 'transcript'
  | 'chapter'
  | 'structure'
  | 'fallback';

export interface ContentPromptSchemaProperty {
  type: 'object' | 'array' | 'string' | 'number' | 'boolean';
  description?: string;
  const?: string;
  required?: string[];
  properties?: Record<string, ContentPromptSchemaProperty>;
  items?: ContentPromptSchemaProperty;
}

export interface ContentPromptOutputSchema {
  type: 'object';
  required: string[];
  properties: Record<string, ContentPromptSchemaProperty>;
}

export interface ContentPromptSection {
  key: string;
  heading: string;
  purpose: string;
  required: boolean;
  evidence: 'required' | 'recommended' | 'optional';
}

export interface ContentPromptProfile {
  id: string;
  version: number;
  content_type: VideoContentType;
  objective: string;
  sections: ContentPromptSection[];
  output_schema: ContentPromptOutputSchema;
  guardrails: string[];
}

export interface ContentRoutingReason {
  signal: ContentRoutingSignal;
  message: string;
  weight?: number;
}

export interface ContentRoutingDecision {
  type: VideoContentType;
  confidence: number;
  source: ContentRoutingSource;
  reasons: ContentRoutingReason[];
  prompt_profile: ContentPromptProfile;
  candidate_scores?: Partial<Record<VideoContentType, number>>;
}

export type EvidenceSourceType = 'speech' | 'screen' | 'comment' | 'user' | 'ai-inference';

export type TimingQuality = 'exact' | 'aligned' | 'estimated' | 'none';

export interface MediaAssetReference {
  id: string;
  /** Vault-relative or plugin-data-relative path after localization. */
  path?: string;
  /** Remote source URL before localization. */
  url?: string;
  mime_type?: string;
  sha256?: string;
  width?: number;
  height?: number;
  bytes?: number;
}

export interface VideoSegment {
  /** Stable across reprocessing when source URL, timestamp, and text are unchanged. */
  id: string;
  start: number | null;
  end?: number | null;
  text: string;
  speaker?: string;
  source: EvidenceSourceType;
  timing_quality?: TimingQuality;
  timestamp_url?: string;
  keyframe?: MediaAssetReference;
  visual_text?: string;
  confidence?: number;
}

export interface VisualEvidence {
  id: string;
  start: number;
  end?: number;
  description: string;
  ocr_text?: string;
  keyframe?: MediaAssetReference;
  kind?: 'slide' | 'chart' | 'code' | 'interface' | 'object' | 'scene' | 'other';
  confidence?: number;
}

export interface EvidenceReference {
  segment_id: string;
  source: EvidenceSourceType;
  quote?: string;
  asset_id?: string;
}

export interface EvidenceClaim {
  id: string;
  claim: string;
  evidence: EvidenceReference[];
  start?: number | null;
  end?: number | null;
  confidence?: number;
  review_state?: 'supported' | 'needs-review' | 'inference';
}

export interface AttentionRange {
  start: number;
  end: number;
  reason: string;
}

export interface AttentionAssessment {
  action: 'watch' | 'skim' | 'skip';
  score?: number;
  confidence?: number;
  rationale: string;
  context?: string;
  information_density?: number;
  originality?: number;
  actionability?: number;
  vault_relevance?: number;
  promotional_ratio?: number;
  estimated_useful_seconds?: number;
  evidence_segment_ids?: string[];
  limitations?: string[];
  must_watch?: AttentionRange[];
  skippable?: AttentionRange[];
}

export interface LearningCard {
  id: string;
  /** Optional backend id retained only as provenance; local id is content-stable. */
  provider_id?: string;
  front: string;
  back: string;
  evidence_segment_ids?: string[];
  tags?: string[];
}

export interface QuizQuestion {
  id: string;
  /** Optional backend id retained only as provenance; local id is content-stable. */
  provider_id?: string;
  prompt: string;
  choices?: string[];
  answer: string;
  explanation?: string;
  evidence_segment_ids?: string[];
  difficulty?: 'easy' | 'medium' | 'hard';
}

export interface LearningPackage {
  flashcards?: LearningCard[];
  questions?: QuizQuestion[];
  feynman_prompts?: string[];
}

export interface ArtifactProvenance {
  schema_version: number;
  artifact_id?: string;
  source_url?: string;
  source_hash?: string;
  transcript_hash?: string;
  /** Complete cache identity for this exact source + processing configuration. */
  fingerprint?: string;
  fingerprint_version?: number;
  fingerprint_digest?: string;
  run_hash?: string;
  backend?: ProcessingBackend;
  model?: string;
  prompt_profile?: string;
  prompt_version?: string;
  processing_depth?: ProcessingDepth;
  content_routing?: {
    source: ContentRoutingSource;
    confidence: number;
    reasons: string[];
    prompt_profile: string;
  };
  generated_at?: string;
  transcript_source?: string;
  /** Exact Vault-relative root used by the plugin's verified media localizer. */
  media_asset_root?: string;
  warnings?: string[];
}

export interface RelatedNoteSuggestion {
  note_path: string;
  /** Creation time of the note it points to, so a different file later at that path is not it. */
  note_created?: number;
  relation: 'supplements' | 'repeats' | 'conflicts' | 'updates' | 'related';
  reason: string;
  confidence?: number;
}

export interface UserHighlight {
  id: string;
  segment_id: string;
  note?: string;
  created_at: string;
  /** Previous segment id when a reprocess changed segmentation. */
  original_segment_id?: string;
  /** The highlight was retained but its new segment mapping needs user review. */
  needs_review?: boolean;
}

export interface VideoKnowledgeArtifact {
  schema_version: number;
  artifact_id: string;
  source: {
    url?: string;
    local_file?: string;
    note_path?: string;
    /**
     * When the record's note file was created (its ctime). A rename keeps it; another note later
     * put at the same path does not, so that note is not taken for the record's note.
     */
    note_created?: number;
    /**
     * When the record's note was deleted. Such a record is kept, but no other note takes it over;
     * it is cleared when the record belongs to a note again.
     */
    note_removed_at?: string;
    /** Stable identity for transcript-only inputs whose note may be renamed. */
    transcript_hash?: string;
    source_hash: string;
  };
  title?: string;
  author?: string;
  platform?: string;
  duration?: string;
  cover?: string;
  content_type?: VideoContentType;
  timing_quality: TimingQuality;
  transcript?: string;
  segments: VideoSegment[];
  claims: EvidenceClaim[];
  visual_evidence: VisualEvidence[];
  attention?: AttentionAssessment;
  learning?: LearningPackage;
  related_notes: RelatedNoteSuggestion[];
  highlights: UserHighlight[];
  course_ids: string[];
  provenance: ArtifactProvenance;
  created_at: string;
  updated_at: string;
}

export interface VideoSummarySettings {
  // API 配置
  n8nWebhookUrl: string;
  webhookProfiles: WebhookProfile[];
  activeWebhookId: string;
  setupGuideDismissed: boolean;
  /** Receive videos from the browser extension on 127.0.0.1 so Obsidian is not brought forward. */
  extensionBridgeEnabled: boolean;
  extensionBridgePort: number;
  extensionBridgeToken: string;
  /** Draw video notes (cssclass ih-film) in the Ithaca notebook style that ships in styles.css. */
  notebookStyle: boolean;

  // 处理配置
  defaultLanguage: 'zh' | 'en' | 'ja';
  defaultMode: ProcessingMode;
  defaultProcessingDepth: ProcessingDepth;
  /** Read the picture for a note: off, tutorials and courses, or every video. */
  visualReader: 'off' | 'lessons' | 'always';
  /** How a screen block is drawn in a note: one line, a film frame, or open. */
  screenBlocks: 'row' | 'film' | 'open';
  /** What looks at the picture: agy, Codex, or Codex when agy fails. */
  visualEngine: 'agy' | 'codex' | 'agy-codex';
  /** The agy model for reading the screen. */
  visualModel: string;
  defaultContentType: RequestedContentType;
  autoRouteContent: boolean;
  attentionAssessmentEnabled: boolean;
  generateLearningArtifacts: boolean;
  /** With learning on, the light tier also writes three short-answer self-test questions. */
  learningSelfTestQuestions: boolean;
  /** 阅读器里复制或插入文稿段落时用的 Markdown 模板；只存改过的，空 = 默认（用 editableText() 读） */
  readerQuoteTemplate: string;
  /** The backend's model name from the last setup check; recorded with each result. */
  aiModel: string;
  timeoutMinutes: number;
  autoSave: boolean;

  // 批量处理配置
  batchConcurrency: number;

  // 输出配置
  outputFolder: string;
  /** Added to cssclasses of every note the plugin writes, for a vault snippet to style; empty adds none. */
  noteCssClass: string;
  /** Finished video notes open in reading view. */
  readingViewForVideoNotes: boolean;
  /** A time link in a video note plays that second in the read-along player instead of the browser. */
  playTimestampsInObsidian: boolean;
  /** Signature layer shared by the plugins: the one number of the panel in serif italic. */
  serifNumbers: boolean;
  /** 处理成功时补进笔记的属性，一行一个“名称: 值” */
  defaultNoteProperties: string;
  /** Tags for notes made from a pasted article or transcript, instead of the default tags */
  articleTags: string;
  /** The reader's own way of writing notes, or their edit of the preset; read it with editableText(). */
  noteStyle: string;
  /** Set when the reader chose the Ithaca preset: `noteStyle` then holds only an edit of it. */
  noteStylePreset?: 'ithaca';
  /** The default each edited text was edited from (core/EditablePrompts.ts). */
  promptBases?: Partial<Record<EditableKey, PromptBase>>;
  /** AI 写的 [[双链]] 指向不存在的笔记时改成纯文字 */
  unlinkMissingNotes: boolean;
  /** 给认识 ih-sub / ih-circ / ih-stamp-done 的主题加标记 */
  themeMarks: boolean;
  // 自动重命名配置
  autoRenameEnabled: boolean;
  renameConflictStrategy: 'skip' | 'append-number' | 'append-date';

  // 高级配置
  enableDebugMode: boolean;
  retryCount: number;

  // 成功状态自定义
  successStatusValue: string;

  // 缓存配置
  enableCache: boolean;
  cacheExpiryDays: number;

  // 一键处理配置
  quickSummaryOptions: QuickProcessingOptions;
  quickTranscriptOptions: QuickProcessingOptions;

  // Payload 键配置
  payloadKeys: PayloadKeys;

  // UI 配置
  fileListSortBy: string; // 文件列表排序方式
  historySortBy: string; // 历史记录排序方式
  statusFilterValue: string; // 状态筛选值
  /** 侧栏当前停留的分页：任务流 / 笔记库 */
  activePanelTab: 'jobs' | 'library';
  /** 处理完先进预览，确认后才写入笔记 */
  previewBeforeWrite: boolean;

  // 历史记录
  // 注意：history / webhookHistory 自 2.2.0 起持久化在插件目录的 history.json，
  // 不再写入 data.json（避免 data.json 无限膨胀）。内存中仍挂在 settings 上以兼容视图。
  history: ProcessingHistory[];
  webhookHistory: WebhookHistoryEntry[];
  historyLimit: number;

  // 处理前后端自检
  preflightCheckEnabled: boolean;
  /** YouTube videos with captions and pasted transcripts go straight to the summary model, without the backend */
  liteTierEnabled: boolean;

  // 短链自动展开
  expandShortLinks: boolean;

  // cookies 目录（后端文件夹里 cookies 的绝对路径，桌面端）
  cookiesDirPath: string;
  /** Folder with the backend's compose.yaml; used by Start backend when no container exists yet. */
  backendDirPath: string;

  // 模型与密钥（core/ModelSettings.ts 读这些；密钥只存钥匙串里的名字）
  /** The summary model: provider, model and Keychain name (rex-ai-kit). Holds no key. */
  ai: AiSlot;
  /** Model lists fetched in settings, so the picker opens without a request. */
  modelCache: ModelCacheData;
  /** Name of the speech-to-text key in Obsidian's secret storage; '' = not set */
  speechKeySecret: string;
  /** '' = SiliconFlow */
  speechBaseUrl: string;
  /** '' = SenseVoice */
  speechModel: string;
  /** Advanced: another image for the backend (a mirror or a local tag); '' = the official one. */
  backendImage: string;
  /** Fingerprint of the model settings last handed to the managed backend; holds no key. */
  backendAppliedConfig: string;
}

export interface PayloadKeys {
  mode: string;
  language: string;
  ai: string;
  info_only: string;
  link: string;
  provided_transcript: string;
  local_file: string;
}

/** Backend recorded on a result. Notes made before 2.11 may still say codex-worker. */
export type ProcessingBackend = 'n8n' | 'codex-worker' | 'lite';

export interface QuickProcessingOptions {
  language: 'zh' | 'en' | 'ja';
  mode: ProcessingMode;
  outputFolder: string;
  timeoutMinutes: number;
}

export interface ProcessingHistory {
  file: string;
  /** The note's path; kept up to date when the note is renamed or moved (since 2.13.3) */
  path?: string;
  time: string;
  result: 'success' | 'error';
  mode: ProcessingMode;
  language?: string;
  // 以下字段自 2.3.0 起记录；旧记录没有，读的时候都当可选处理
  url?: string;
  platform?: string;
  /** 失败原因原文，界面直接显示，不用再翻控制台 */
  error?: string;
  durationMs?: number;
}

export interface WebhookHistoryEntry {
  result: ProcessingResult;
  input: VideoInput;
  mode: ProcessingMode;
  language: SupportedLanguage;
  timestamp: number;
}

export interface ConnectionTestResult {
  success: boolean;
  durationMs?: number;
  status?: number;
  bodySnippet?: string;
  error?: string;
  hint?: string;
  workflow?: WorkflowHealthInfo;
  warnings?: string[];
}

export interface WorkflowHealthInfo {
  name?: string;
  version?: string;
  variant?: string;
  webhookPath?: string;
  models?: string[];
  requiredTools?: string[];
  uploadsPath?: string;
}

export interface PlatformCapability {
  platform: string;
  status: 'recommended' | 'supported' | 'limited' | 'local';
  input: string;
  /** One line: what the platform needs, or what to expect. */
  requirements: string;
}

export type ProcessingMode = 'summary' | 'transcript-only' | 'info-only';

export type SupportedLanguage = 'zh' | 'en' | 'ja';

export interface VideoInput {
  url?: string;
  /** Stable source identity retained when the backend must not fetch the URL. */
  sourceUrl?: string;
  transcript?: string;
  /** The transcript is a web page's text read from `url`: the note is an article. */
  article?: boolean;
  localFile?: string;
  localFiles?: string[];
  merge?: boolean;
  processingDepth?: ProcessingDepth;
  contentType?: RequestedContentType;
  autoRoute?: boolean;
  attentionAssessment?: boolean;
  generateLearning?: boolean;
  artifactId?: string;
  /** A re-run copy: the record of the note it was copied from. The copy gets its own record. */
  copiedFromArtifactId?: string;
  /** The record this run already saved to; later saves of the same run (auto-rename) keep it. */
  claimedArtifactId?: string;
  highlightedSegmentIds?: string[];
  /** Reprocess only persisted raw inputs; the backend must not download/transcribe. */
  skipSourceFetch?: boolean;
  /** Integrity-checked evidence snapshot used by no-fetch reprocessing. */
  persistedSegments?: VideoSegment[];
  persistedEvidenceClaims?: EvidenceClaim[];
  persistedVisualEvidence?: VisualEvidence[];
  /** What the person wants to know from this video; the light tier opens the note with its answer. */
  question?: string;
  /** What was read off the screen before the note is written: time, title, text, frame path. */
  screenNotes?: { time: string; title: string; text: string; image?: string }[];
  persistedRun?: {
    backend: ProcessingBackend;
    model: string;
    prompt: string;
    version: string;
  };
}

export interface ProcessingResult {
  summary?: string;
  /** The question the person brought to the video (see core/LiteQuestion.ts). */
  question?: string;
  /** 按笔记语言起的可读标题（可以和视频原标题不同） */
  note_title?: string;
  /** 一句话结论 */
  tldr?: string;
  note?: string;
  video_transcript?: string;
  video_title?: string;
  video_author?: string;
  video_duration?: string;
  /** 后端返回的视频封面；只作为展示元数据，不主动联网补抓 */
  video_cover?: string;
  video_id?: string;
  video_platform?: string;
  video_published_at?: string;
  transcript_source?: string;
  timing_quality?: TimingQuality;
  /**
   * The backend sent the transcript in segments and none of them has a start time
   * (speech-to-text without timing). Segments the plugin split from plain text do not count.
   */
  transcript_untimed?: boolean;
  video_segments?: VideoSegment[];
  evidence_claims?: EvidenceClaim[];
  visual_evidence?: VisualEvidence[];
  content_type?: VideoContentType;
  content_routing?: ContentRoutingDecision;
  attention?: AttentionAssessment;
  learning?: LearningPackage;
  artifact?: ArtifactProvenance;
  related_notes?: RelatedNoteSuggestion[];
  error?: string;
}

export interface ProcessingStatus {
  stage: 'idle' | 'running' | 'complete' | 'error';
  message: string;
  progress: number;
  file?: string;
}

export interface BatchProcessingOptions {
  mode: ProcessingMode;
  language: SupportedLanguage;
  files: TFile[];
  concurrency: number;
}

export interface VideoMetadata {
  title?: string;
  author?: string;
  duration?: number;
  platform?: string;
  url?: string;
}

export interface NoteMetadata {
  status?: string;
  video_summary_status?: string;
  video_summary?: boolean;
  source_type?: string;
  link?: string;
  video_title?: string;
  video_author?: string;
  video_duration?: string;
  video_cover?: string;
  video_artifact_id?: string;
  video_content_type?: string;
  video_attention_action?: string;
  video_processing_depth?: string;
  video_review_due?: string;
  summary?: string;
  video_transcript?: string;
  date?: string;
  updated?: string;
}

// 缓存项类型定义
export interface CacheItem {
  url: string;
  mode: ProcessingMode;
  language: SupportedLanguage;
  result: ProcessingResult;
  timestamp: number;
  expiryTimestamp: number;
}

// 缓存配置
export interface CacheConfig {
  enabled: boolean;
  expiryDays: number;
  maxSize: number;
}

export interface APIResponse {
  success: boolean;
  data?: ProcessingResult;
  error?: string;
  message?: string;
}

export interface BatchProgress {
  total: number;
  completed: number;
  failed: number;
  current: string;
  status: 'idle' | 'running' | 'complete' | 'error';
}

export interface PlaylistItem {
  bvid: string;
  title: string;
  author: string;
  duration?: string;
  url: string;
}

export interface PlaylistInfo {
  title: string;
  description?: string;
  itemCount: number;
  items: PlaylistItem[];
}
