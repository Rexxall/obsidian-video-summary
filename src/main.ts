import { NoteRecords } from './core/NoteRecords';
import { bodyVideoUrl, noteSourceFrom } from './core/NoteSource';
import { fileTitle } from './utils/fileTitle';
import {
  editableState,
  editableText,
  migrateEditablePrompts,
  resetEditable,
  saveEditable,
  useIthacaPreset,
} from './core/EditablePrompts';
import type { EditableKey, EditableStatus } from './core/EditablePrompts';
import { PromptCompareModal } from './modals/PromptCompareModal';
import { timestampForNote } from './core/TimestampLinks';
import { screenBlockMode, SCREEN_BLOCK_MODES } from './core/ScreenBlockMode';
import { decorateScreenBlocks } from './core/ScreenBlockView';
import { installReadingView } from './core/ReadingView';
import { relinkVideoJobs } from './utils/NoteOutput';
import { ExtensionBridge, bridgePairingCode, newBridgeToken } from './core/ExtensionBridge';
import {
  App,
  ButtonComponent,
  Editor,
  MarkdownView,
  Menu,
  Notice,
  Platform,
  apiVersion,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  WorkspaceLeaf,
  DropdownComponent,
  getLanguage,
  parseYaml,
  type SettingDefinitionItem,
} from 'obsidian';
import { setInterfaceLanguage } from './utils/i18n';
import { demoNoteContent, demoNotePath } from './core/DemoNote';
import { VideoSummaryModal } from './modals';
import { BatchProcessingModal } from './BatchProcessingModal';
import {
  VideoSummarySettings,
  ProcessingMode,
  WebhookProfile,
  ConnectionTestResult,
  PlatformCapability,
  ProcessingDepth,
  RequestedContentType,
  VideoInput,
  VideoKnowledgeArtifact,
  ProcessingResult,
  ProcessingHistory,
} from './types';
import {
  BACKEND_DEFAULT_MODEL_LABEL,
  platformCapabilities,
  DEFAULT_SETTINGS,
  DEFAULT_N8N_WEBHOOK_URL,
  DEFAULT_WEBHOOK_AUTH_HEADER,
  DEFAULT_HISTORY_LIMIT,
  LEGACY_DEFAULT_N8N_WEBHOOK_URL,
  LEGACY_N8N_WEBHOOK_URL,
  SETUP_GUIDE_URL,
  setupTrialTranscript,
  SUPPORTED_PLATFORMS,
  isFreshInstall,
  withDefaultSettings,
} from './constants';
import { pollQrLogin, startQrLogin, type QrLoginTicket } from './core/BilibiliLogin';
import { saveFrameImages } from './core/BilibiliImages';
import { parseFrameImages } from './core/BilibiliRef';
import { drawQrCode } from './views/qrCode';
import {
  interpretSetupCheck,
  isWebAddress,
  parseConnectionCode,
  reportedChatModel,
  sameServer,
  type ConnectionCode,
  type SetupStep,
} from './core/BackendSetup';
import { WebhookSecrets } from './core/WebhookSecrets';
import { VideoSummaryAPI } from './api/VideoSummaryAPI';
import { VideoSummaryView, VIDEO_SUMMARY_VIEW_TYPE } from './views/VideoSummaryView';
import { ConfirmModal } from './modals';
import { VideoUtils } from './utils/VideoUtils';
import { FileProcessor } from './utils/FileProcessor';
import { RetryUtils } from './utils/RetryUtils';
import { NoteProcessor } from './utils/NoteProcessor';
import { safeExternalHttpUrl } from './utils/SafeExternalUrl';
import { JobStore } from './core/JobStore';
import { JobService } from './core/JobService';
import { BackendControl } from './core/BackendControl';
import { visualEngine } from './core/VisualEngine';
import {
  DEFAULT_VISUAL_MODEL,
  VisualReader,
  type VisualReaderMode,
  visualSettingState,
} from './core/VisualReader';
import { BackendInstaller } from './core/BackendInstaller';
import { ChangeSignal } from './core/ChangeSignal';
import { renderBackendSettings, renderModelSettings } from './views/BackendSettings';
import { renderNotePreview } from './views/NotePreview';
import {
  settingPlacements,
  targetForLine,
  targetMenuTitle,
  targetSettingName,
} from './core/SettingsMap';
import {
  LEGACY_LLM_FIELDS,
  hasSecretStorage,
  migrateAiSlot,
  modelChosen,
} from './core/ModelSettings';
import { aiLang, createAiClient } from './core/AiKit';
import { asideName, readJsonGuarded, sameJson, writeJsonChecked } from './core/SafeFiles';
import { STRINGS, type AiClient } from './vendor/rex-ai-kit/index';
import { NoteArtifactLinks } from './core/NoteArtifactLinks';
import { pageVideoDetails } from './core/LiteRunner';
import { BackendHealthModal } from './views/BackendHealthModal';
import { faultReason, statusClass, statusWord } from './views/backendText';
import { NoteIndex } from './core/NoteIndex';
import {
  ArtifactNotFoundError,
  ArtifactStore,
  canonicalSourceIdentity,
} from './core/ArtifactStore';
import { CrossModalMemoryIndex } from './core/CrossModalMemory';
import { KnowledgeLabModal } from './modals/KnowledgeLabModal';
import { LearningProgressStore, learningItemsFromArtifact } from './core/LearningProgressStore';
import { LearningReviewModal, selectReviewItems } from './views/LearningReviewModal';
import {
  CaptureInbox,
  CaptureInboxEntry,
  CaptureInboxRepositoryResult,
  CaptureNoteDraft,
  protocolCaptureAction,
} from './core/CaptureInbox';
import {
  CapturedNotes,
  isCaptureTarget,
  statedIdentities,
  stillCaptured,
} from './core/CapturedNotes';
import { normalizeVideoSummaryBaseFolder, upsertVideoSummaryBase } from './core/BasesGenerator';
import { restoreReprocessPayload } from './core/ReproducibilityManifest';
import { ReproducibilityStore } from './core/ReproducibilityStore';
import { CourseStore } from './core/CourseStore';
import { DEFAULT_QUOTE_TEMPLATE } from './core/TranscriptQuote';
import { syncCourseIndexAtomic } from './core/CourseIndexWriter';
import { Modal } from 'obsidian';
import { ReconnectRecordModal } from './modals/ReconnectRecordModal';
import { feedbackUrl, platformName, type FeedbackKind } from './utils/feedback';
import { mergedTranscriptPart } from './core/MergedTranscript';

import { fire } from './utils/fire';
import { errorMessage } from './utils/errors';
import { asArray, asRecord, isRecord, type JsonRecord } from './utils/json';
import { withCssClass } from './utils/noteCssClass';
import { normalizeSuccessStatusText } from './utils/successStatus';
import {
  desktopRequire,
  openPathInSystem,
  type DesktopFs,
  type DesktopPath,
} from './utils/desktop';
import { watchSettingGroups } from './utils/settingGroups';
import {
  LEGACY_PLUGIN_IDS,
  isHistoryEntry,
  isWebhookEntry,
  mergeHistory,
  mergeWebhookHistory,
  salvageSettingsJson,
} from './core/LegacyData';
import { SETTINGS_SEARCH_TERMS } from './views/settingsSearch';
import {
  CONNECTION_BODY_CLASS,
  CONNECTION_LINE_CLASS,
  openFoldsAround,
} from './views/settingsReveal';
import { tr } from './utils/i18n';
import { followRename, resolveHistoryPath, type HistoryLookup } from './core/HistoryLinks';
export default class VideoSummaryPlugin extends Plugin {
  settings: VideoSummarySettings;
  /** The extension's local endpoint; null on mobile or before layout is ready. */
  bridge: ExtensionBridge | null = null;
  api: VideoSummaryAPI;
  /** The summary model (rex-ai-kit): keys read from the Keychain when a request is sent. */
  ai: AiClient;
  fileProcessor: FileProcessor;
  noteProcessor: NoteProcessor;
  /** 任务与索引挂在插件上，侧栏开关不影响它们 */
  jobs: JobStore;
  jobService: JobService;
  noteIndex: NoteIndex;
  artifactStore: ArtifactStore;
  /** Which stored record belongs to which note; notes no longer carry the id themselves. */
  readonly noteLinks = new NoteArtifactLinks();
  /** Which record each note owns: every lookup between notes and records goes through it. */
  readonly noteRecords = new NoteRecords({
    record: (id) => this.noteLinks.view(id),
    recordIds: () => this.noteLinks.ids(),
    linkedId: (path) => this.noteLinks.get(path)?.artifactId,
    linkedPath: (id) => this.noteLinks.pathFor(id),
    propertyId: (path) => {
      const file = this.app.vault.getAbstractFileByPath(path);
      const named: unknown =
        file instanceof TFile
          ? this.app.metadataCache.getFileCache(file)?.frontmatter?.video_artifact_id
          : undefined;
      return typeof named === 'string' && named.trim() ? named.trim() : undefined;
    },
    noteSource: (path) => {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return undefined;
      const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
      return noteSourceFrom(frontmatter, this.bodyLinks.get(path));
    },
    notesNaming: (id) =>
      this.app.vault
        .getMarkdownFiles()
        .filter((file) => {
          const named: unknown =
            this.app.metadataCache.getFileCache(file)?.frontmatter?.video_artifact_id;
          return typeof named === 'string' && named.trim() === id;
        })
        .map((file) => file.path),
    recordsAt: (path) => this.noteLinks.idsAt(path),
    noteCreated: (path) => {
      const file = this.app.vault.getAbstractFileByPath(path);
      return file instanceof TFile ? file.stat.ctime : undefined;
    },
    notesCreatedAt: (created) => this.creationCounts().get(created) ?? 0,
    exists: (path) => this.app.vault.getAbstractFileByPath(path) instanceof TFile,
  });
  /** Video links found in notes' text (only where the properties have none), as notes change. */
  private readonly bodyLinks = new Map<string, string>();
  /** How many notes were created at each time; rebuilt when notes are added or removed. */
  private creationCountCache: Map<number, number> | null = null;
  /** Record files that could not be read at start-up; saves read them again before deciding. */
  private readonly unreadRecords = new Set<string>();
  /** Renames and deletes of notes are handled one at a time, in the order they happened. */
  private noteEventQueue: Promise<void> = Promise.resolve();

  private creationCounts(): Map<number, number> {
    if (this.creationCountCache) return this.creationCountCache;
    const counts = new Map<number, number>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      counts.set(file.stat.ctime, (counts.get(file.stat.ctime) ?? 0) + 1);
    }
    this.creationCountCache = counts;
    return counts;
  }

  /** Rebuilt from versioned sidecars after restart; never scrapes arbitrary notes. */
  memoryIndex: CrossModalMemoryIndex;
  learningStore: LearningProgressStore;
  reproducibilityStore: ReproducibilityStore;
  courseStore: CourseStore;
  captureInbox: CaptureInbox;
  private readonly captureLocks = new Map<string, Promise<CaptureInboxRepositoryResult>>();
  private capturedNotes: CapturedNotes;
  private readonly captureProcessingLocks = new Map<string, Promise<void>>();

  // history.json 延迟写入
  private historySaveTimer: number | null = null;

  /** 后端在不在、按住队列、“启动后端”都在这里 */
  backend: BackendControl;
  visualReader: VisualReader;
  /** 从设置页安装、接管、更新后端，并把模型和密钥交给它 */
  installer: BackendInstaller;

  /** Every NoteProcessor reads the same note-writing settings: style class, success text, default properties. */
  createNoteProcessor(): NoteProcessor {
    return new NoteProcessor(
      this.app.vault,
      () => this.settings.noteCssClass ?? '',
      () => ({
        successText: this.settings.successStatusValue ?? 'success',
        readingView: this.settings.readingViewForVideoNotes !== false,
        defaultProperties: this.settings.defaultNoteProperties ?? '',
        linkExists: this.settings.unlinkMissingNotes
          ? (linkpath, sourcePath) =>
              !!this.app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath)
          : undefined,
        themeMarks: this.settings.themeMarks ?? false,
        articleTags: this.settings.articleTags ?? '',
      }),
    );
  }

  async onload() {
    setInterfaceLanguage(getLanguage());
    // 加载设置
    await this.loadSettings();
    this.ai = createAiClient(this.app, this.settings.modelCache);
    this.noteLiteReady();

    // 初始化API
    this.initializeApiInstance();
    if (hasSecretStorage(this.app)) {
      this.registerEvent(
        this.app.secretStorage.on('changed', () => {
          if (this.webhookSecrets.refresh(this.settings.webhookProfiles)) {
            this.reinitializeApi();
            this.backend?.endpointChanged();
          }
        }),
      );
    }

    this.register(
      installReadingView(
        this.app,
        () => this.settings.readingViewForVideoNotes !== false,
        (path) => this.noteIndex?.get(path)?.status,
      ),
    );

    this.registerMarkdownPostProcessor((el, ctx) =>
      decorateScreenBlocks(this.app, el, ctx, () => screenBlockMode(this.settings.screenBlocks)),
    );
    // A time link in a video note plays that second in the read-along beside the note; Cmd/Ctrl-click
    // (or a note without a stored record) still opens the browser.
    this.registerDomEvent(
      document,
      'click',
      (event: MouseEvent) => void this.playTimestampLink(event),
      { capture: true },
    );
    this.applyScreenBlockStyle();

    // 初始化文件与笔记处理器
    this.fileProcessor = new FileProcessor(this.app, this);
    this.noteProcessor = this.createNoteProcessor();
    const pluginDir =
      this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    this.artifactStore = new ArtifactStore(
      this.app.vault.adapter,
      `${pluginDir}/data/knowledge-artifacts`,
      { onSaved: (artifact) => this.noteLinks.record(artifact) },
    );
    this.memoryIndex = new CrossModalMemoryIndex();
    this.learningStore = new LearningProgressStore(
      this.app.vault.adapter,
      `${pluginDir}/data/learning-progress`,
    );
    this.reproducibilityStore = new ReproducibilityStore(
      this.app.vault.adapter,
      `${pluginDir}/data/reproducibility`,
    );
    this.courseStore = new CourseStore(
      this.app.vault.adapter,
      `${pluginDir}/data/course-manifests`,
    );
    this.capturedNotes = new CapturedNotes(
      this.app.vault.adapter,
      `${pluginDir}/data/captured-notes.json`,
    );
    this.captureInbox = new CaptureInbox({
      putIfAbsent: (sourceHash, draft) => this.putCaptureIfAbsent(sourceHash, draft),
    });

    // 任务队列 + 视频笔记索引
    this.jobs = new JobStore();
    this.jobService = new JobService(this, this.jobs);
    this.backend = new BackendControl(this);
    this.backend.attach();
    this.visualReader = new VisualReader({
      app: this.app,
      endpoint: () => this.backend.endpoint(),
      engine: () => visualEngine(this.settings.visualEngine),
      model: () => this.settings.visualModel || DEFAULT_VISUAL_MODEL,
      language: () => this.settings.defaultLanguage,
    });
    this.installer = new BackendInstaller(this);
    this.addBackendStatusBar();
    this.noteIndex = new NoteIndex(
      this.app,
      `${pluginDir}/data/cache/platform-covers.json`,
      (path) => this.noteRecords.recordIdFor(path),
    );
    this.noteLinks.subscribe(() => this.noteIndex.refreshArtifactIds());
    this.noteIndex.subscribe(() => {
      this.historyLookupCache = null;
      if (!this.historyPathsFilled) window.setTimeout(() => this.fillHistoryPaths(), 2000);
    });
    this.app.workspace.onLayoutReady(() => {
      this.noteIndex.build();
      void this.jobService.restorePending();
    });
    // The stored records are read once at start-up and shared by the note links and the
    // memory index; reading them twice read the same JSON files twice.
    this.app.workspace.onLayoutReady(() => {
      void this.artifactStore
        .list({ onUnreadable: (id) => this.unreadRecords.add(id) })
        .then((artifacts) => {
          try {
            this.noteLinks.rebuild(artifacts);
          } catch (error) {
            console.warn('[Video Summary] 笔记与记录对应表重建失败', error);
          }
          // Records from versions that did not keep the note's creation time get it, once the
          // notes' properties are read, wherever the note can be told for certain.
          const stamp = () =>
            void this.stampRecordCreation(artifacts).catch((error) =>
              console.warn('[Video Summary] 补记笔记创建时间失败', error),
            );
          if (artifacts.some((artifact) => artifact.source.note_created === undefined)) {
            // Now, and again once the metadata cache has read every note (a stamped record is
            // skipped the second time).
            stamp();
            const ref = this.app.metadataCache.on('resolved', () => {
              this.app.metadataCache.offref(ref);
              stamp();
            });
            this.registerEvent(ref);
          }
          try {
            this.memoryIndex.rebuild(artifacts);
          } catch (error) {
            console.warn('[Video Summary] 跨模态记忆索引重建失败', error);
          }
        })
        .catch((error) => {
          this.noteLinks.settle();
          console.warn('[Video Summary] 读取知识记录失败', error);
        });
    });
    this.app.workspace.onLayoutReady(() => {
      void this.ensureVideoLibraryBase(false).catch((error) => {
        console.warn('[Video Summary] 视频库 Base 初始化失败', error);
      });
    });

    // 注册视图类型
    this.registerView(
      VIDEO_SUMMARY_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new VideoSummaryView(leaf, this),
    );

    // 注册命令
    this.addCommands();

    // 注册右键菜单
    this.registerContextMenu();
    this.registerNoteSettingMenus();

    // 注册 obsidian://video-summary 协议：浏览器扩展一键"建笔记 + 触发处理"直连入口
    this.registerObsidianProtocolHandler('video-summary', (params) => {
      void this.handleProtocolRequest(params);
    });
    // The same entry without a link, so Obsidian is not brought forward. Loopback only, no network.
    this.app.workspace.onLayoutReady(() => void this.startExtensionBridge());
    this.applyNotebookStyle();

    // 注册设置页面
    this.settingTab = new VideoSummarySettingTab(this.app, this);
    this.addSettingTab(this.settingTab);

    // 索引增量维护：以前是每次文件变动就整块重建侧栏 DOM，现在只更新受影响的那条记录
    this.registerEvent(
      this.app.metadataCache.on('changed', (file, data, cache) => {
        if (file instanceof TFile && file.extension === 'md') {
          void this.noteIndex.refreshFile(file);
          // A link only in the text is remembered, so the note is known by it (from this session).
          const body = noteSourceFrom(cache?.frontmatter) ? undefined : bodyVideoUrl(data);
          if (body) this.bodyLinks.set(file.path, body);
          else this.bodyLinks.delete(file.path);
        }
      }),
    );
    this.registerEvent(
      this.app.vault.on('delete', (file) => {
        this.noteIndex.handleDelete(file);
        this.historyLookupCache = null;
        if (file instanceof TFile && file.extension === 'md') {
          this.creationCountCache = null;
          this.bodyLinks.delete(file.path);
          this.jobService.forgetCopy(file.path);
          this.queueNoteEvent(() => this.handleVideoNoteDeleted(file.path, file.stat?.ctime));
        }
      }),
    );
    this.registerEvent(
      this.app.vault.on('create', (file) => {
        if (file instanceof TFile && file.extension === 'md') this.creationCountCache = null;
      }),
    );
    this.registerEvent(
      this.app.vault.on('rename', (file, oldPath) => {
        this.noteIndex.handleRename(file, oldPath);
        this.historyLookupCache = null;
        if (file instanceof TFile && file.extension === 'md') {
          if (followRename(this.settings.history || [], oldPath, file.path, file.basename)) {
            this.queueHistorySave();
          }
          relinkVideoJobs(this.jobs, oldPath, file);
          this.jobService.followCopyRename(oldPath, file.path);
          const body = this.bodyLinks.get(oldPath);
          this.bodyLinks.delete(oldPath);
          if (body) this.bodyLinks.set(file.path, body);
          this.queueNoteEvent(() => this.handleVideoNoteRenamed(file, oldPath));
        }
      }),
    );
  }

  onunload() {
    if (this.settingsCheckTimer !== null) window.clearTimeout(this.settingsCheckTimer);
    this.bridge?.stop();
    document.body.removeClass('vs-notebook-style');
    document.body.removeClass('vs-screen-film');
    BackendHealthModal.closeAll();
    this.installer?.dispose();
    this.noteIndex?.flush();
    // 卸载前把待写入的历史落盘
    if (this.historySaveTimer !== null) {
      window.clearTimeout(this.historySaveTimer);
      this.historySaveTimer = null;
      void this.writeHistoryFile();
    }
  }

  /** The video link in a note's properties, when it has one. */
  videoUrlOf(file: TFile): string | undefined {
    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
    for (const field of ['link', 'video_url', 'source_url', 'url']) {
      const value: unknown = frontmatter?.[field];
      if (typeof value === 'string' && VideoUtils.isValidVideoUrl(value.trim()))
        return value.trim();
    }
    return undefined;
  }

  private addCommands() {
    this.addCommand({
      id: 'read-screen',
      name: tr('读画面：把视频画面要点补进当前笔记', 'Read the screen into the current note'),
      checkCallback: (checking: boolean) => {
        const file = this.app.workspace.getActiveFile();
        const url = file ? this.videoUrlOf(file) : undefined;
        if (!file || !url) return false;
        if (!checking) this.visualReader.enqueue(file, url);
        return true;
      },
    });

    // 主要命令：快速总结当前笔记
    this.addCommand({
      id: 'quick',
      name: tr('快速总结当前笔记', 'Quick summary of the current note'),
      checkCallback: this.onMarkdownNote((editor: Editor, view: MarkdownView) => {
        void this.quickProcessCurrentNote(editor, view, 'summary');
      }),
    });

    // 新增命令：将全文作为文稿总结
    this.addCommand({
      id: 'full-text',
      name: tr('将当前笔记全文作为文稿总结', 'Summarise the whole note as a transcript'),
      checkCallback: this.onMarkdownNote((editor: Editor, view: MarkdownView) => {
        void this.processFullTextAsTranscript(editor, view);
      }),
    });

    // 快速提取文稿
    this.addCommand({
      id: 'transcript-quick',
      name: tr('快速提取文稿', 'Quick transcript'),
      checkCallback: this.onMarkdownNote((editor: Editor, view: MarkdownView) => {
        void this.quickProcessCurrentNote(editor, view, 'transcript-only');
      }),
    });

    // 只更新视频信息
    this.addCommand({
      id: 'info-update',
      name: tr('更新视频信息（不改正文）', 'Update video info (body unchanged)'),
      checkCallback: this.onMarkdownNote((editor: Editor, view: MarkdownView) => {
        void this.updateVideoInfoOnly(editor, view, false);
      }),
    });

    // 更新视频信息并重命名
    this.addCommand({
      id: 'info-update-rename',
      name: tr('更新视频信息并重命名', 'Update video info and rename'),
      checkCallback: this.onMarkdownNote((editor: Editor, view: MarkdownView) => {
        void this.updateVideoInfoOnly(editor, view, true);
      }),
    });

    // 把当前笔记里的视频链接收进侧栏添加框，确认后再批量处理
    this.addCommand({
      id: 'collect-note-links',
      name: tr(
        '收集当前笔记里的视频链接到侧栏',
        'Collect the video links in this note into the side panel',
      ),
      checkCallback: (checking: boolean) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        if (!checking) void this.collectVideoLinksFromNote(file);
        return true;
      },
    });

    // 打开视频总结管理视图
    this.addCommand({
      id: 'view',
      name: tr('打开视频总结侧栏', 'Open the Video Summary side panel'),
      callback: () => {
        void this.activateView();
      },
    });

    // The example note, reachable after the empty side panel that offers it is gone
    this.addCommand({
      id: 'open-example-note',
      name: tr('打开示例笔记', 'Open the example note', 'サンプルノートを開く'),
      callback: () => {
        void this.openDemoNote();
      },
    });

    // 批量处理命令
    this.addCommand({
      id: 'batch',
      name: tr('批量处理视频', 'Batch process videos'),
      callback: () => {
        new BatchProcessingModal(this.app, this).open();
      },
    });

    // 重新处理当前笔记
    this.addCommand({
      id: 'reprocess',
      name: tr('重新处理当前笔记', 'Process the current note again'),
      checkCallback: this.onMarkdownNote((editor: Editor, view: MarkdownView) => {
        void this.reprocessCurrentNote(editor, view);
      }),
    });

    // 处理所有待处理视频
    this.addCommand({
      id: 'process-all-pending',
      name: tr('处理所有待处理视频', 'Process all pending videos'),
      callback: () => {
        void this.processAllPendingVideos();
      },
    });

    // 测试当前视频处理后端连接
    this.addCommand({
      id: 'test-connection',
      name: tr('测试当前视频处理后端', 'Test the current video backend'),
      callback: () => {
        void this.testProcessingBackendConnection();
      },
    });

    this.addCommand({
      id: 'memory-search',
      name: tr('搜索跨模态视频记忆', 'Search video memory across media'),
      callback: () => {
        new KnowledgeLabModal(this.app, this, 'memory').open();
      },
    });

    this.addCommand({
      id: 'claim-lab',
      name: tr('生成多视频论点实验室', 'Build a multi-video claim lab'),
      callback: () => {
        new KnowledgeLabModal(this.app, this, 'claim-lab').open();
      },
    });

    this.addCommand({
      id: 'learning-review',
      name: tr('复习当前视频的学习卡', "Review this video's learning cards"),
      checkCallback: this.onMarkdownNote((_editor: Editor, view: MarkdownView) => {
        if (view.file) void this.openLearningReviewForFile(view.file);
      }),
    });

    this.addCommand({
      id: 'reconnect-record',
      name: tr('重新连接这篇笔记的视频记录', 'Reconnect this note to its video record'),
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        const candidates = this.noteRecords.reconnectable(file.path);
        if (!candidates.length) return false;
        if (!checking) void this.reconnectRecord(file, candidates);
        return true;
      },
    });

    this.addCommand({
      id: 'learning-review-due',
      name: tr('复习所有到期的视频学习卡', 'Review all due video learning cards'),
      callback: () => {
        void this.openGlobalLearningReview();
      },
    });

    this.addCommand({
      id: 'reprocess-from-artifact',
      name: tr('用本地可复现工件重新处理', 'Process again from the local reproducible artifact'),
      checkCallback: this.onMarkdownNote((_editor: Editor, view: MarkdownView) => {
        if (view.file) void this.reprocessFromPersistedArtifact(view.file);
      }),
    });

    this.addCommand({
      id: 'generate-base',
      name: tr(
        '生成或安全更新视频库数据视图（.base 文件）',
        'Create or safely update the video library view (.base file)',
      ),
      callback: () => {
        void this.ensureVideoLibraryBase(true);
      },
    });

    // 标记为非视频笔记
    this.addCommand({
      id: 'mark-excluded',
      name: tr('标记为非视频笔记', 'Mark as not a video note'),
      checkCallback: this.onMarkdownNote((editor: Editor, view: MarkdownView) => {
        void this.markAsExcluded(editor, view);
      }),
    });
  }

  /** The settings page, so a note menu can open it at one setting. */
  settingTab: VideoSummarySettingTab | null = null;

  /** Opens this plugin's settings and brings one setting into view. */
  openSettingsAt(name: string) {
    const setting = (
      this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }
    ).setting;
    if (!setting) return;
    setting.open();
    setting.openTabById(this.manifest.id);
    // The page draws on open; wait a frame so the row exists.
    window.setTimeout(() => this.settingTab?.reveal(name), 120);
  }

  private isVideoFile(file: TFile | null | undefined): file is TFile {
    if (!file || file.extension !== 'md') return false;
    return VideoUtils.isVideoNoteFromFrontmatter(
      this.app.metadataCache.getFileCache(file)?.frontmatter,
    );
  }

  /**
   * In a video note, right-clicking a part offers to open the setting behind it: the editor menu in
   * Live Preview and source mode, and a small menu in reading view, which has none of its own. Links
   * and selected text keep their usual behaviour.
   */
  private registerNoteSettingMenus() {
    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor, info) => {
        if (!this.isVideoFile(info.file)) return;
        const target = targetForLine(editor.getValue().split('\n'), editor.getCursor().line);
        menu.addItem((item) =>
          item
            .setTitle(targetMenuTitle(target, tr))
            .setIcon('settings-2')
            .setSection('action')
            .onClick(() => this.openSettingsAt(targetSettingName(target, tr))),
        );
      }),
    );
    this.registerDomEvent(document, 'contextmenu', (event) => {
      if (event.defaultPrevented) return;
      const el = event.target instanceof Element ? event.target : null;
      const reading = el?.closest('.markdown-reading-view');
      if (!el || !reading || el.closest('a')) return;
      if ((window.getSelection()?.toString() ?? '').trim()) return;
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || !view.containerEl.contains(reading) || !this.isVideoFile(view.file)) return;
      const target = el.closest('.metadata-container, .frontmatter-container')
        ? 'properties'
        : el.closest('.callout[data-callout="screen"], .vs-screen-row')
          ? 'screen'
          : el.closest('blockquote')
            ? 'quote'
            : 'style';
      const menu = new Menu();
      menu.addItem((item) =>
        item
          .setTitle(targetMenuTitle(target, tr))
          .setIcon('settings-2')
          .onClick(() => this.openSettingsAt(targetSettingName(target, tr))),
      );
      menu.showAtMouseEvent(event);
      event.preventDefault();
    });
  }

  private registerContextMenu() {
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (file instanceof TFile && file.extension === 'md') {
          menu.addItem((item) => {
            item
              .setTitle(tr('视频总结 - 快速处理', 'Video Summary - quick process'))
              .setIcon('video')
              .onClick(async () => {
                await this.processFile(file);
              });
          });

          menu.addItem((item) => {
            item
              .setTitle(tr('视频总结 - 仅提取文稿', 'Video Summary - transcript only'))
              .setIcon('document')
              .onClick(async () => {
                await this.processFileWithMode(file, 'transcript-only');
              });
          });
        }
      }),
    );
  }

  private async processCurrentNote(editor: Editor, view: MarkdownView) {
    try {
      const file = view.file;
      if (!file) {
        new Notice(tr('无法获取当前文件', 'Cannot get the current file'));
        return;
      }

      const content = await this.app.vault.read(file);

      // 检查是否有任何输入数据
      const url = this.extractVideoUrl(content);
      const providedTranscript = this.extractProvidedTranscript(content);
      const localFileName = this.extractLocalFileName(content);

      if (!url && !providedTranscript && !localFileName) {
        new Notice(
          tr(
            '当前笔记中没有找到视频链接、文稿内容或本地文件名',
            'No video link, transcript or local file name in this note',
          ),
        );
        return;
      }

      new VideoSummaryModal(this.app, this, editor, view).open();
    } catch (error) {
      new Notice(
        tr(
          `处理当前笔记失败: ${this.formatErrorForNotice(error)}`,
          `Could not process the current note: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }

  private async processCurrentNoteWithMode(
    editor: Editor,
    view: MarkdownView,
    mode: ProcessingMode,
  ) {
    try {
      const file = view.file;
      if (!file) {
        new Notice(tr('无法获取当前文件', 'Cannot get the current file'));
        return;
      }

      const content = await this.app.vault.read(file);

      // 检查是否有任何输入数据
      const url = this.extractVideoUrl(content);
      const providedTranscript = this.extractProvidedTranscript(content);
      const localFileName = this.extractLocalFileName(content);

      if (!url && !providedTranscript && !localFileName) {
        new Notice(
          tr(
            '当前笔记中没有找到视频链接、文稿内容或本地文件名',
            'No video link, transcript or local file name in this note',
          ),
        );
        return;
      }

      // 直接处理，不打开模态框
      await this.processFileWithMode(file, mode);
    } catch (error) {
      new Notice(
        tr(
          `处理当前笔记失败: ${this.formatErrorForNotice(error)}`,
          `Could not process the current note: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }

  private async updateVideoInfoOnly(editor: Editor, view: MarkdownView, forceRename: boolean) {
    try {
      const file = view.file;
      if (!file) {
        new Notice(tr('无法获取当前文件', 'Cannot get the current file'));
        return;
      }

      const content = await this.app.vault.read(file);
      const videoInput = this.noteProcessor.buildVideoInput(content);
      const origin = this.noteProcessor.readOrigin(content);

      if (!videoInput.url && !videoInput.localFile) {
        new Notice(
          tr(
            '当前笔记中没有找到视频链接或本地文件名',
            'No video link or local file name in this note',
          ),
        );
        return;
      }

      if (!(await this.ensureBackendReady())) {
        return;
      }

      await this.noteProcessor.setProcessingStatus(file, 'running');
      await this.jobService.updateCourseProgressForFile(file, 'processing', 10);

      const statusNotice = new Notice(tr('正在获取视频信息...', 'Getting video info...'), 0);

      try {
        const result = await this.api.processVideo(
          file.basename,
          videoInput,
          'info-only',
          this.settings.defaultLanguage,
          this.settings.enableCache !== false,
        );
        const artifactContext = {
          title: file.basename,
          notePath: file.path,
          input: videoInput,
          mode: 'info-only' as const,
          platform: result.video_platform,
        };
        await this.noteProcessor.assertOrigin(file, 'info-only', origin);
        await this.jobService.persistExternalResult(artifactContext, result);

        await this.noteProcessor.updateNote(file, result, 'info-only', {
          autoRename: forceRename && 'always',
          conflictStrategy: this.settings.renameConflictStrategy,
          origin,
        });
        await this.jobService.relinkExternalResult(artifactContext, result, file);

        await this.noteProcessor.markProcessingSuccess(
          file,
          this.settings.successStatusValue ?? 'success',
        );
        await this.jobService.updateCourseProgressForFile(
          file,
          'complete',
          100,
          result.artifact?.artifact_id,
        );
        this.addToHistory(file.basename, 'success', 'info-only', { path: file.path });

        statusNotice.setMessage(tr('✅ 视频信息已更新', '✅ Video info updated'));
        window.setTimeout(() => statusNotice.hide(), 2000);
      } catch (error) {
        await this.noteProcessor.setProcessingError(file, error);
        await this.jobService.updateCourseProgressForFile(file, 'error', 0);
        this.addToHistory(file.basename, 'error', 'info-only', { path: file.path });
        statusNotice.setMessage(
          tr(
            `更新失败: ${this.formatErrorForNotice(error)}`,
            `Update failed: ${this.formatErrorForNotice(error)}`,
          ),
        );
        window.setTimeout(() => statusNotice.hide(), 3000);
      }
    } catch (error) {
      new Notice(
        tr(
          `更新视频信息失败: ${this.formatErrorForNotice(error)}`,
          `Could not update the video info: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }

  /**
   * Note commands that also work in reading view. Finished video notes open in reading view
   * (obsidianUIMode: preview), where an editorCallback command is hidden from the palette.
   */
  /** The person picks which unclaimed record of this video the note should read again. */
  private async reconnectRecord(file: TFile, ids: string[]): Promise<void> {
    const records: VideoKnowledgeArtifact[] = [];
    for (const id of ids) {
      try {
        records.push(await this.artifactStore.load(id));
      } catch (error) {
        console.warn('[Video Summary] 读取可重连的记录失败', id, error);
      }
    }
    if (!records.length) return;
    new ReconnectRecordModal(this.app, records, (record) => {
      void (async () => {
        // Checked again: another note may have taken it while the list was open.
        if (!this.noteRecords.reconnectable(file.path).includes(record.artifact_id)) return;
        const saved = await this.artifactStore.save({
          ...record,
          source: {
            ...record.source,
            note_path: file.path,
            note_created: file.stat.ctime,
            note_removed_at: undefined,
          },
        });
        this.memoryIndex.upsert(saved);
        new Notice(tr('已重新连接', 'Reconnected'));
      })().catch(
        (error) =>
          new Notice(
            tr(`没连上：${errorMessage(error)}`, `Could not reconnect: ${errorMessage(error)}`),
          ),
      );
    }).open();
  }

  private onMarkdownNote(
    run: (editor: Editor, view: MarkdownView) => void,
  ): (checking: boolean) => boolean {
    return (checking) => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view?.file) return false;
      if (!checking) run(view.editor, view);
      return true;
    };
  }

  private async reprocessCurrentNote(editor: Editor, view: MarkdownView) {
    try {
      const file = view.file;
      if (!file) {
        new Notice(tr('无法获取当前文件', 'Cannot get the current file'));
        return;
      }

      // 直接重新处理文件
      await this.processFile(file);
    } catch (error) {
      new Notice(
        tr(
          `重新处理失败: ${this.formatErrorForNotice(error)}`,
          `Could not process again: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }

  private async quickProcessCurrentNote(editor: Editor, view: MarkdownView, mode: ProcessingMode) {
    try {
      const file = view.file;
      if (!file) {
        new Notice(tr('无法获取当前文件', 'Cannot get the current file'));
        return;
      }

      const content = await this.app.vault.read(file);
      const origin = this.noteProcessor.readOrigin(content);

      // 提取所有可能的输入数据
      const url = this.extractVideoUrl(content);
      const providedTranscript = this.extractProvidedTranscript(content);
      const localFileName = this.extractLocalFileName(content);

      // 检查是否有任何输入数据
      if (!url && !providedTranscript && !localFileName) {
        new Notice(
          tr(
            '当前笔记中没有找到视频链接、文稿内容或本地文件名',
            'No video link, transcript or local file name in this note',
          ),
        );
        return;
      }

      // 后端自检：不可达时提示/建议切换，不再发起注定失败的请求
      if (!(await this.ensureBackendReady())) {
        return;
      }

      // 获取预设配置
      const requestLanguage =
        mode === 'summary'
          ? this.settings.quickSummaryOptions.language
          : mode === 'transcript-only'
            ? this.settings.quickTranscriptOptions.language
            : this.settings.defaultLanguage;
      const requestTimeoutMinutes =
        mode === 'summary'
          ? this.settings.quickSummaryOptions.timeoutMinutes
          : mode === 'transcript-only'
            ? this.settings.quickTranscriptOptions.timeoutMinutes
            : this.settings.timeoutMinutes;

      // 显示处理状态
      const statusNotice = new Notice(
        tr(
          `正在处理: ${this.getModeDisplayText(mode)}`,
          `Processing: ${this.getModeDisplayText(mode)}`,
        ),
        0,
      );
      await this.noteProcessor.setProcessingStatus(file, 'running');
      await this.jobService.updateCourseProgressForFile(file, 'processing', 10);

      // 检查是否为多文件合并场景 (localFileName 包含逗号)
      let isMerge = false;
      let localFiles: string[] = [];

      if (localFileName && localFileName.includes(',')) {
        localFiles = localFileName
          .split(',')
          .map((f) => f.trim())
          .filter((f) => f);
        if (localFiles.length > 1) {
          isMerge = true;
        }
      }

      try {
        let result: ProcessingResult;
        let artifactInput: VideoInput = {};

        // ===== 多文件合并逻辑 =====
        if (isMerge) {
          const langText =
            requestLanguage === 'zh'
              ? tr('中文', 'Chinese')
              : requestLanguage === 'en'
                ? tr('英文', 'English')
                : tr('日文', 'Japanese');
          statusNotice.setMessage(
            tr(
              `正在合并处理 ${localFiles.length} 个文件...`,
              `Processing ${localFiles.length} files together...`,
            ),
          );

          let combinedTranscript = '';

          // 1. 逐个提取文稿
          for (let i = 0; i < localFiles.length; i++) {
            const localFile = localFiles[i];
            statusNotice.setMessage(
              tr(
                `正在提取第 ${i + 1}/${localFiles.length} 个文件的内容...`,
                `Extracting file ${i + 1}/${localFiles.length}...`,
              ),
            );

            // 使用 processVideoSimple 仅提取文稿
            const extractResult = await this.api.processVideoSimple(
              { localFile: localFile },
              'transcript-only',
              requestLanguage,
              false, // 不使用缓存
              this.settings.quickTranscriptOptions.timeoutMinutes,
            );

            combinedTranscript += mergedTranscriptPart(
              localFile,
              extractResult,
              i,
              localFiles.length,
            );
          }

          if (!combinedTranscript) {
            throw new Error('未能从文件中提取到任何内容');
          }

          // 2. 使用合并后的文稿进行总结
          statusNotice.setMessage(
            tr(
              `正在以${langText}生成合并总结...`,
              `Generating a combined summary in ${langText}...`,
            ),
          );

          // 构建新的输入，使用合并后的文稿
          const mergedInput: VideoInput = {
            transcript: combinedTranscript,
            url: url || undefined,
            localFiles,
            merge: true,
          };
          artifactInput = mergedInput;

          // 调用主处理流程（重试逻辑）
          result = await RetryUtils.withSmartRetry(
            async () => {
              return await this.api.processVideo(
                file.basename,
                mergedInput,
                mode,
                requestLanguage,
                this.settings.enableCache !== false,
                undefined,
                requestTimeoutMinutes,
              );
            },
            1,
            2000,
            (attempt, error) => {
              statusNotice.setMessage(
                tr(`重试中: ${errorMessage(error)}`, `Retrying: ${errorMessage(error)}`),
              );
            },
          );
        } else {
          // ===== 单文件/常规逻辑 =====

          // 构建输入数据
          const input: VideoInput = {};
          if (url) input.url = url;
          if (providedTranscript) input.transcript = providedTranscript;
          if (localFileName) input.localFile = localFileName; // 单文件情况
          artifactInput = input;

          // 使用重试机制调用API处理
          result = await RetryUtils.withSmartRetry(
            async () => {
              return await this.api.processVideo(
                file.basename,
                input,
                mode,
                requestLanguage,
                this.settings.enableCache !== false, // 根据设置决定是否使用缓存
                undefined,
                requestTimeoutMinutes,
              );
            },
            1, // 重试1次
            2000, // 2秒延迟
            (attempt, error) => {
              statusNotice.setMessage(
                tr(
                  `重试中 (${attempt}/2): ${errorMessage(error)}`,
                  `Retrying (${attempt}/2): ${errorMessage(error)}`,
                ),
              );
            },
          );
        }

        // ===== 处理结果 =====
        const outcome = await this.jobService.finishExternalResult(
          file,
          { input: artifactInput, mode, language: requestLanguage, origin },
          result,
        );
        if (outcome === 'review') {
          statusNotice.setMessage(
            tr('结果已就绪，去侧栏确认写入', 'Ready; confirm writing it in the side panel'),
          );
          window.setTimeout(() => statusNotice.hide(), 6000);
          return;
        }

        // 添加到历史记录
        this.addToHistory(file.basename, 'success', mode, { path: file.path });

        statusNotice.setMessage(tr(`✅ 处理完成`, `✅ Done`));
        window.setTimeout(() => statusNotice.hide(), 2000);
      } catch (error) {
        // 更新状态为错误
        await this.noteProcessor.setProcessingError(file, error);
        await this.jobService.updateCourseProgressForFile(file, 'error', 0);

        // 添加到历史记录
        this.addToHistory(file.basename, 'error', mode, { path: file.path });

        statusNotice.setMessage(
          tr(
            `处理失败: ${this.formatErrorForNotice(error)}`,
            `Processing failed: ${this.formatErrorForNotice(error)}`,
          ),
        );
        window.setTimeout(() => statusNotice.hide(), 3000);
      }
    } catch (error) {
      new Notice(
        tr(
          `处理失败: ${this.formatErrorForNotice(error)}`,
          `Processing failed: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }

  private async processFullTextAsTranscript(editor: Editor, view: MarkdownView) {
    try {
      const file = view.file;
      if (!file) {
        new Notice(tr('无法获取当前文件', 'Cannot get the current file'));
        return;
      }

      // 获取全文本
      const fullText = editor.getValue();
      if (!fullText.trim()) {
        new Notice(tr('笔记中没有发现任何文本内容', 'The note has no text'));
        return;
      }

      // 获取设置
      const requestLanguage =
        this.settings.quickSummaryOptions?.language || this.settings.defaultLanguage;
      const mode = 'summary';

      if (!(await this.ensureBackendReady())) {
        return;
      }

      const origin = this.noteProcessor.readOrigin(await this.app.vault.read(file));
      // 设置处理中状态
      await this.noteProcessor.setProcessingStatus(file, 'running');
      await this.jobService.updateCourseProgressForFile(file, 'processing', 10);
      const statusNotice = new Notice(
        tr(`正在将全文发送处理...`, `Sending the whole note for processing...`),
        0,
      );

      try {
        const input: VideoInput = {
          transcript: fullText,
        };

        // 使用重试机制调用API处理全文文本
        const result = await RetryUtils.withSmartRetry(
          async () => {
            return await this.api.processVideo(
              file.basename,
              input,
              mode,
              requestLanguage,
              this.settings.enableCache !== false,
              undefined,
              this.settings.quickSummaryOptions.timeoutMinutes,
            );
          },
          1, // 重试1次
          2000, // 2秒延迟
          (attempt, error) => {
            statusNotice.setMessage(
              tr(
                `重试中 (${attempt}/2): ${errorMessage(error)}`,
                `Retrying (${attempt}/2): ${errorMessage(error)}`,
              ),
            );
          },
        );
        // 强制开启 autoRename 以便此模式下总是应用由 n8n 生成的好的标题
        const outcome = await this.jobService.finishExternalResult(
          file,
          { input, mode, language: requestLanguage, origin, autoRename: true },
          result,
        );
        if (outcome === 'review') {
          statusNotice.setMessage(
            tr('结果已就绪，去侧栏确认写入', 'Ready; confirm writing it in the side panel'),
          );
          window.setTimeout(() => statusNotice.hide(), 6000);
          return;
        }
        this.addToHistory(file.basename, 'success', mode, { path: file.path });

        statusNotice.setMessage(tr(`✅ 全文处理完成`, `✅ Whole note processed`));
        window.setTimeout(() => statusNotice.hide(), 2000);
      } catch (error) {
        await this.noteProcessor.setProcessingError(file, error);
        await this.jobService.updateCourseProgressForFile(file, 'error', 0);
        this.addToHistory(file.basename, 'error', mode, { path: file.path });
        statusNotice.setMessage(
          tr(
            `处理失败: ${this.formatErrorForNotice(error)}`,
            `Processing failed: ${this.formatErrorForNotice(error)}`,
          ),
        );
        window.setTimeout(() => statusNotice.hide(), 5000);
      }
    } catch (error) {
      new Notice(
        tr(
          `处理启动失败: ${this.formatErrorForNotice(error)}`,
          `Could not start: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }

  private async processAllPendingVideos() {
    try {
      const files = this.app.vault.getMarkdownFiles();
      const pendingFiles: TFile[] = [];

      // 扫描所有待处理的视频文件（优先使用 frontmatter）
      for (const file of files) {
        try {
          const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
          if (VideoUtils.isVideoNoteFromFrontmatter(fm)) {
            const status = VideoUtils.getProcessingStatusFromFrontmatter(fm);
            if (status === 'pending' || status === 'error') {
              pendingFiles.push(file);
            }
            continue;
          }
          // 回退读取正文
          const content = await this.app.vault.read(file);
          const isVideo = VideoUtils.isVideoNote(content);
          const status = this.getProcessingStatus(content);
          if (isVideo && (status === 'pending' || status === 'error')) {
            pendingFiles.push(file);
          }
        } catch (error) {
          console.error(`读取文件失败: ${file.basename}`, error);
        }
      }

      if (pendingFiles.length === 0) {
        new Notice(tr('没有找到待处理的视频笔记', 'No pending video notes found'));
        return;
      }

      // 显示确认对话框
      const confirmed = await this.showConfirmDialog(
        tr(`批量处理 ${pendingFiles.length} 个视频`, `Process ${pendingFiles.length} videos`),
        `${tr('是否要批量处理这些视频？\n\n文件列表：', 'Process these videos?\n\nFiles:')}\n${pendingFiles
          .slice(0, 10)
          .map((f) => `• ${f.basename}`)
          .join('\n')}${
          pendingFiles.length > 10
            ? tr(
                `\n... 还有 ${pendingFiles.length - 10} 个文件`,
                `\n... and ${pendingFiles.length - 10} more`,
              )
            : ''
        }`,
      );

      if (!confirmed) {
        return;
      }

      // 批量开始前先确认后端可用
      if (!(await this.ensureBackendReady())) {
        return;
      }

      // 创建进度通知
      const progressNotice = new Notice(
        tr(
          `正在处理 ${pendingFiles.length} 个视频...`,
          `Processing ${pendingFiles.length} videos...`,
        ),
        0,
      );
      let successCount = 0;
      let errorCount = 0;

      // 批量处理文件
      for (let i = 0; i < pendingFiles.length; i++) {
        const file = pendingFiles[i];
        try {
          // 更新进度
          progressNotice.setMessage(
            tr(
              `处理中 (${i + 1}/${pendingFiles.length})`,
              `Processing (${i + 1}/${pendingFiles.length})`,
            ),
          );

          // 处理文件（历史记录由 JobService 统一写，这里不再重复追加）
          await this.processFileWithMode(file, this.settings.defaultMode);
          successCount++;
        } catch (error) {
          errorCount++;
          console.error(`处理文件失败: ${file.basename}`, error);
        }

        // 添加延迟避免API限制
        if (i < pendingFiles.length - 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 1000));
        }
      }

      // 保存历史记录
      await this.saveSettings();

      // 显示最终结果
      progressNotice.setMessage(
        tr(
          `完成！成功: ${successCount}, 失败: ${errorCount}`,
          `Done! Succeeded: ${successCount}, failed: ${errorCount}`,
        ),
      );
      window.setTimeout(() => progressNotice.hide(), 3000);
    } catch (error) {
      new Notice(
        tr(
          `批量处理失败: ${this.formatErrorForNotice(error)}`,
          `Batch processing failed: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }

  /** Asks before something that replaces what the reader wrote. */
  confirm(title: string, message: string): Promise<boolean> {
    return this.showConfirmDialog(title, message);
  }

  private async showConfirmDialog(title: string, message: string): Promise<boolean> {
    return new Promise((resolve) => {
      const modal = new ConfirmModal(this.app, title, message, resolve);
      modal.open();
    });
  }

  addToHistory(
    fileName: string,
    result: 'success' | 'error',
    mode: string,
    meta?: {
      url?: string;
      platform?: string;
      error?: string;
      durationMs?: number;
      path?: string;
    },
  ) {
    if (!this.settings.history) {
      this.settings.history = [];
    }

    // 添加新记录（失败原因一并记下，界面上就能看到为什么挂了）
    this.settings.history.push({
      file: fileName,
      path: meta?.path,
      result: result,
      mode: mode as ProcessingMode,
      time: new Date().toLocaleString('zh-CN'),
      language: this.settings.defaultLanguage,
      url: meta?.url,
      platform: meta?.platform,
      error: meta?.error,
      durationMs: meta?.durationMs,
    });

    // 限容并直接排队落盘（不依赖调用方随后是否 saveSettings）
    this.trimHistory();
    this.queueHistorySave();
    this.historyLookupCache = null;
  }

  async clearProcessingHistory() {
    try {
      this.settings.history = [];
      await this.saveSettings();
      new Notice(tr('处理历史已清理', 'Processing history cleared'));
    } catch (error) {
      new Notice(
        tr(
          `清理历史失败: ${errorMessage(error)}`,
          `Could not clear the history: ${errorMessage(error)}`,
        ),
      );
    }
  }

  /** Records whose note was deleted, or renamed before records kept the path. */
  missingHistory(): ProcessingHistory[] {
    return (this.settings.history || []).filter((record) => !this.resolveHistoryNote(record));
  }

  /** Drops the records no note can be found for; returns how many went. */
  async pruneMissingHistory(): Promise<number> {
    const missing = new Set(this.missingHistory());
    if (missing.size === 0) return 0;
    this.settings.history = (this.settings.history || []).filter((record) => !missing.has(record));
    this.historyLookupCache = null;
    await this.saveSettings();
    return missing.size;
  }

  private async testProcessingBackendConnection() {
    try {
      const result = await this.api.testConnection();
      const label = tr('兼容 n8n 的 webhook', 'n8n-compatible webhook');

      if (result.success) {
        new Notice(
          tr(
            `${label} 连接成功（${result.durationMs ?? 0}ms）`,
            `${label} connected (${result.durationMs ?? 0} ms)`,
          ),
        );
      } else {
        const hint = result.hint
          ? tr(`\n建议: ${result.hint}`, `\nSuggestion: ${result.hint}`)
          : '';
        new Notice(
          tr(
            `${label} 连接失败: ${result.error || '未知错误'}${hint}`,
            `${label} connection failed: ${result.error || 'unknown error'}${hint}`,
          ),
          8000,
        );
      }
    } catch (error) {
      new Notice(
        tr(
          `连接失败: ${this.api.formatUserFacingError(error)}`,
          `Connection failed: ${this.api.formatUserFacingError(error)}`,
        ),
        8000,
      );
    }
  }

  formatErrorForNotice(error: unknown): string {
    return this.api ? this.api.formatUserFacingError(error) : String(error);
  }

  /**
   * 处理前的后端自检（preflight），给不走任务队列的旧命令用。
   * 返回 false 表示应中止本次处理，原因和“启动后端”按钮已经提示过。
   */
  async ensureBackendReady(): Promise<boolean> {
    return this.backend.ensureReady();
  }

  private async processFile(file: TFile) {
    await this.fileProcessor.processFile(file);
  }

  private async collectVideoLinksFromNote(file: TFile): Promise<void> {
    const content = await this.app.vault.cachedRead(file);
    const urls = VideoUtils.extractVideoUrls(content);
    if (urls.length === 0) {
      new Notice(
        tr(
          `“${file.basename}”里没有找到支持的视频链接`,
          `No supported video link in "${file.basename}"`,
        ),
      );
      return;
    }
    const view = await this.activateView();
    view?.prefillInput(urls.join('\n'));
    new Notice(
      tr(
        `已把 ${urls.length} 个视频链接放进侧栏，选好模式后点“开始”`,
        `Put ${urls.length} video links into the side panel; pick a mode and press Start`,
      ),
    );
  }

  /** Opens the side panel on its Jobs tab (from a notice the person clicked). */
  async showJobsPanel(): Promise<void> {
    (await this.activateView())?.showJobs();
  }

  private async activateView(): Promise<VideoSummaryView | null> {
    const { workspace } = this.app;

    let leaf: WorkspaceLeaf;
    const existing = workspace.getLeavesOfType(VIDEO_SUMMARY_VIEW_TYPE)[0];
    if (existing) {
      leaf = existing;
    } else {
      const right = workspace.getRightLeaf(true);
      leaf = right ?? workspace.getLeaf(true);
      await leaf.setViewState({
        type: VIDEO_SUMMARY_VIEW_TYPE,
        active: true,
      });
    }

    void workspace.revealLeaf(leaf);
    return leaf.view instanceof VideoSummaryView ? leaf.view : null;
  }

  private get pluginDir(): string {
    return this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
  }

  /**
   * data.json as an object. A file damaged by a sync conflict is kept next to it as
   * data.corrupt-<time>.json and whatever still parses is used; a missing file falls back to an
   * install under the old plugin id.
   */
  private async readStoredData(): Promise<{
    stored: JsonRecord;
    migrated: boolean;
    fresh: boolean;
  }> {
    const adapter = this.app.vault.adapter;
    const dataPath = `${this.pluginDir}/data.json`;
    let raw: string | null = null;
    let present = false;
    // Until the vault answers whether data.json is there, the install is not taken for a new one.
    let looked = false;
    try {
      present = await adapter.exists(dataPath);
      looked = true;
      raw = present ? await adapter.read(dataPath) : null;
    } catch {
      raw = null;
    }
    if (present && raw === null) {
      // There but unreadable (permissions, a disk error): keep a copy before anything can
      // save over it; without one, this session does not save settings at all.
      const aside = asideName(dataPath, 'unreadable', Date.now());
      let kept = false;
      try {
        await adapter.copy(dataPath, aside);
        kept = true;
      } catch {
        this.settingsWriteBlocked = true;
      }
      new Notice(
        kept
          ? tr(
              `Video Summary：设置文件读不出来，先用默认设置；原文件已另存为 ${aside}。`,
              `Video Summary: the settings file could not be read, so defaults are in use. The original is kept as ${aside}.`,
            )
          : tr(
              'Video Summary：设置文件读不出来，也没能另存一份。这次先用默认设置，并且不保存设置，免得盖掉原文件。',
              'Video Summary: the settings file could not be read or copied. Defaults are in use and settings will not be saved this session, so the original is not overwritten.',
            ),
        15000,
      );
      return { stored: {}, migrated: false, fresh: false };
    }
    if (raw !== null && raw.trim()) {
      const salvage = salvageSettingsJson(raw);
      if (!salvage.corrupt) return { stored: salvage.settings, migrated: false, fresh: false };
      await adapter.write(`${this.pluginDir}/data.corrupt-${Date.now()}.json`, raw);
      new Notice(
        tr(
          `Video Summary：设置文件损坏（同步冲突），已救回 ${salvage.history.length} 条处理记录和 ${salvage.webhookHistory.length} 条结果，原文件另存为 data.corrupt-*.json。`,
          `Video Summary: the settings file was damaged by a sync conflict. Recovered ${salvage.history.length} job records and ${salvage.webhookHistory.length} results; the original is saved as data.corrupt-*.json.`,
        ),
        15000,
      );
      return {
        stored: {
          ...salvage.settings,
          history: salvage.history,
          webhookHistory: salvage.webhookHistory,
        },
        migrated: true,
        fresh: false,
      };
    }
    const legacy = await this.importLegacyInstall();
    let historyFile = true;
    if (looked && !present && legacy === null) {
      try {
        historyFile = await adapter.exists(this.historyFilePath);
      } catch {
        historyFile = true;
      }
    }
    const fresh = isFreshInstall({
      settingsFile: present || !looked,
      historyFile,
      legacyImported: legacy !== null,
    });
    return { stored: legacy ?? {}, migrated: legacy !== null, fresh };
  }

  /** First start under the new id: read the settings, history and data/ of an old install. */
  private async importLegacyInstall(): Promise<JsonRecord | null> {
    const adapter = this.app.vault.adapter;
    const pluginsDir = `${this.app.vault.configDir}/plugins`;
    let folders: string[] = [];
    try {
      folders = (await adapter.list(pluginsDir)).folders;
    } catch {
      return null;
    }
    for (const folder of folders.sort()) {
      if (folder === this.pluginDir) continue;
      let id: unknown;
      try {
        id = asRecord(JSON.parse(await adapter.read(`${folder}/manifest.json`))).id;
      } catch {
        continue;
      }
      if (typeof id !== 'string' || !LEGACY_PLUGIN_IDS.includes(id)) continue;
      if (!(await adapter.exists(`${folder}/data.json`))) continue;

      const salvage = salvageSettingsJson(await adapter.read(`${folder}/data.json`));
      let history = salvage.history;
      let webhookHistory = salvage.webhookHistory;
      if (await adapter.exists(`${folder}/history.json`)) {
        try {
          const file = asRecord(JSON.parse(await adapter.read(`${folder}/history.json`)));
          history = mergeHistory(history, asArray(file.history).filter(isHistoryEntry));
          webhookHistory = mergeWebhookHistory(
            webhookHistory,
            asArray(file.webhookHistory).filter(isWebhookEntry),
          );
        } catch {
          // a broken history.json adds nothing
        }
      }
      await this.copyFolder(`${folder}/data`, `${this.pluginDir}/data`);
      new Notice(
        tr(
          `Video Summary：已从旧版插件目录（${folder}）导入设置、${history.length} 条处理记录和 ${webhookHistory.length} 条结果。确认无误后可停用并删除旧版。`,
          `Video Summary: imported settings, ${history.length} job records and ${webhookHistory.length} results from the old plugin folder (${folder}). Once everything looks right, disable and delete the old version.`,
        ),
        15000,
      );
      return { ...salvage.settings, history, webhookHistory };
    }
    return null;
  }

  /** Copies files that do not exist at the destination yet; never overwrites. */
  private async copyFolder(from: string, to: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(from))) return;
    if (!(await adapter.exists(to))) await adapter.mkdir(to);
    const { files, folders } = await adapter.list(from);
    for (const file of files) {
      const target = `${to}/${file.slice(from.length + 1)}`;
      if (!(await adapter.exists(target))) await adapter.copy(file, target);
    }
    for (const folder of folders) {
      await this.copyFolder(folder, `${to}/${folder.slice(from.length + 1)}`);
    }
  }

  async loadSettings() {
    const { stored, migrated, fresh } = await this.readStoredData();
    // A fresh install writes notes in Obsidian's language; an existing one keeps what it had.
    this.settings = withDefaultSettings(
      stored,
      fresh ? { freshInstallLanguage: getLanguage() } : {},
    );

    let shouldSave = migrated;
    try {
      const safeOutputFolder = normalizeVideoSummaryBaseFolder(this.settings.outputFolder);
      if (safeOutputFolder !== this.settings.outputFolder) {
        this.settings.outputFolder = safeOutputFolder;
        shouldSave = true;
      }
    } catch {
      console.warn('[Video Summary] 已忽略不安全的旧输出文件夹设置');
      this.settings.outputFolder = '';
      shouldSave = true;
    }

    // ===== history 拆分存储（2.2.0）=====
    // history / webhookHistory 持久化在插件目录 history.json；
    // data.json 里若还残留旧数据（首次升级），迁移过去并从 data.json 清除。
    const legacyHistory = asArray(stored.history) as VideoSummarySettings['history'];
    const legacyWebhookHistory = asArray(
      stored.webhookHistory,
    ) as VideoSummarySettings['webhookHistory'];
    const historyFile = await this.readHistoryFile();

    if (historyFile) {
      this.settings.history = (
        Array.isArray(historyFile.history) ? historyFile.history : []
      ) as VideoSummarySettings['history'];
      this.settings.webhookHistory = (
        Array.isArray(historyFile.webhookHistory) ? historyFile.webhookHistory : []
      ) as VideoSummarySettings['webhookHistory'];
      // 旧版本插件又往 data.json 写过：两边合并去重，不丢任何一边
      this.settings.history = mergeHistory(
        this.settings.history as unknown as JsonRecord[],
        legacyHistory as unknown as JsonRecord[],
      ) as unknown as VideoSummarySettings['history'];
      this.settings.webhookHistory = mergeWebhookHistory(
        this.settings.webhookHistory as unknown as JsonRecord[],
        legacyWebhookHistory as unknown as JsonRecord[],
      ) as unknown as VideoSummarySettings['webhookHistory'];
    } else {
      this.settings.history = legacyHistory;
      this.settings.webhookHistory = legacyWebhookHistory;
    }
    // 迁移进来的记录比上限多时，上限跟着放大，不在第一次启动就删掉旧记录
    if (migrated && this.settings.history.length > (this.settings.historyLimit ?? 0)) {
      this.settings.historyLimit = this.settings.history.length;
    }
    this.trimHistory();

    if (legacyHistory.length > 0 || legacyWebhookHistory.length > 0 || !historyFile) {
      // 迁移场景：立即把历史落盘（不走防抖），再触发一次保存清空 data.json 里的旧历史。
      // history.json 没写成时，saveSettings 会把历史留在 data.json 里。
      await this.writeHistoryFile();
      shouldSave = true;
    }
    // ===== history 拆分存储结束 =====

    // 3.0 后端只有一个模型，由 .env 决定；旧版的模型标签列表不再起作用
    const settingsRecord = this.settings as unknown as JsonRecord;
    // 2.14: the summary model becomes a rex-ai-kit slot; the Keychain name chosen before keeps working.
    const slot = migrateAiSlot(
      stored,
      hasSecretStorage(this.app) ? this.app.secretStorage : undefined,
    );
    if (slot) {
      this.settings.ai = slot;
      shouldSave = true;
    } else {
      this.settings.ai = { ...this.settings.ai };
    }
    for (const key of LEGACY_LLM_FIELDS) {
      if (key in settingsRecord) {
        delete settingsRecord[key];
        shouldSave = true;
      }
    }
    if ('customAiModels' in settingsRecord) {
      delete settingsRecord.customAiModels;
      shouldSave = true;
    }
    // 2.11 起只有 n8n 后端；选过 Codex 本地服务的设置回到 n8n
    for (const key of ['activeBackend', 'codexWorkerUrl']) {
      if (key in settingsRecord) {
        delete settingsRecord[key];
        shouldSave = true;
      }
    }
    if (/^(?:Gemini|AI-Studio)\b/.test(this.settings.aiModel || '')) {
      this.settings.aiModel = BACKEND_DEFAULT_MODEL_LABEL;
      shouldSave = true;
    }
    if (this.settings.defaultProcessingDepth === 'deep-visual') {
      this.settings.defaultProcessingDepth = 'evidence';
      shouldSave = true;
    }
    const normalizedConcurrency = Math.max(
      1,
      Math.min(20, Math.floor(Number(this.settings.batchConcurrency) || 1)),
    );
    if (this.settings.batchConcurrency !== normalizedConcurrency) {
      this.settings.batchConcurrency = normalizedConcurrency;
      shouldSave = true;
    }

    if (this.settings.setupGuideDismissed === undefined) {
      this.settings.setupGuideDismissed = DEFAULT_SETTINGS.setupGuideDismissed;
      shouldSave = true;
    }

    const normalizedSuccessStatus = normalizeSuccessStatusValue(this.settings.successStatusValue);
    if (this.settings.successStatusValue !== normalizedSuccessStatus) {
      this.settings.successStatusValue = normalizedSuccessStatus;
      shouldSave = true;
    }

    if (
      !Array.isArray(this.settings.webhookProfiles) ||
      this.settings.webhookProfiles.length === 0
    ) {
      this.settings.webhookProfiles = [
        {
          id: 'default-webhook',
          name: tr('默认 Webhook', 'Default webhook'),
          url: this.settings.n8nWebhookUrl || DEFAULT_SETTINGS.n8nWebhookUrl,
          headerName: DEFAULT_WEBHOOK_AUTH_HEADER,
          secret: '',
        },
      ];
      shouldSave = true;
    }

    this.settings.webhookProfiles.forEach((profile) => {
      if (typeof profile.headerName !== 'string' || !profile.headerName.trim()) {
        profile.headerName = DEFAULT_WEBHOOK_AUTH_HEADER;
        shouldSave = true;
      } else if (profile.headerName !== profile.headerName.trim()) {
        profile.headerName = profile.headerName.trim();
        shouldSave = true;
      }
      if (typeof profile.secret !== 'string') {
        profile.secret = '';
        shouldSave = true;
      }

      const hasDefaultIdentity =
        profile.id === 'default-webhook' ||
        profile.name === 'Cyrus' ||
        profile.name === '默认 Webhook';
      const isLegacyDefault =
        hasDefaultIdentity &&
        (profile.url === LEGACY_N8N_WEBHOOK_URL || profile.url === LEGACY_DEFAULT_N8N_WEBHOOK_URL);
      if (isLegacyDefault) {
        profile.name = profile.name === 'Cyrus' ? 'Local n8n' : profile.name;
        profile.url = DEFAULT_N8N_WEBHOOK_URL;
        shouldSave = true;
      }
    });

    if (!this.settings.activeWebhookId) {
      this.settings.activeWebhookId = this.settings.webhookProfiles[0].id;
      shouldSave = true;
    }

    const activeProfile =
      this.settings.webhookProfiles.find((p) => p.id === this.settings.activeWebhookId) ||
      this.settings.webhookProfiles[0];
    if (this.settings.n8nWebhookUrl !== activeProfile.url) {
      this.settings.n8nWebhookUrl = activeProfile.url;
      shouldSave = true;
    }

    // Saved copies of a shipped default are dropped so they follow new defaults; edits keep their base.
    if (migrateEditablePrompts(this.settings)) shouldSave = true;

    // Last, so the profiles are complete: secrets come from the Keychain, not from data.json.
    if (this.loadWebhookSecrets()) shouldSave = true;

    if (shouldSave) {
      await this.saveSettings();
    }
  }

  private secretsOfWebhooks: WebhookSecrets | undefined;

  private get webhookSecrets(): WebhookSecrets {
    return (this.secretsOfWebhooks ??= new WebhookSecrets(
      hasSecretStorage(this.app) ? this.app.secretStorage : undefined,
      {
        load: (name) => this.app.loadLocalStorage?.(`${name}-note`) as unknown,
        save: (name, note) => this.app.saveLocalStorage?.(`${name}-note`, note),
      },
    ));
  }

  /** true when data.json should be saved again. */
  private loadWebhookSecrets(): boolean {
    const { save, differing } = this.webhookSecrets.load(this.settings.webhookProfiles);
    if (differing.length > 0) this.tellSecretsDiffer(differing);
    return save;
  }

  tellSecretsDiffer(profiles: WebhookProfile[]) {
    const names = profiles.map((profile) => profile.name || profile.url).join(', ');
    new Notice(
      tr(
        `Video Summary：另一台设备保存的鉴权 Secret 和这台钥匙串里的不一样（${names}）。这台继续用自己的；如果服务器换过 Secret，请在设置里重新填。`,
        `Video Summary: another device saved a different auth secret than this device's Keychain has (${names}). This device keeps using its own; if the server has a new secret, enter it in settings.`,
      ),
      15000,
    );
  }

  /** The active webhook needs a secret that only another device's Keychain has. */
  webhookSecretMissing(profile = this.getActiveWebhookProfile()): boolean {
    return this.webhookSecrets.missing(profile);
  }

  /** A webhook was removed in settings: so is its secret. */
  forgetWebhookSecret(profile: WebhookProfile) {
    this.webhookSecrets.forget(profile);
  }

  /**
   * Sync brought in settings saved on another device. Without reading them, the next save from here
   * would write this device's older settings over them. Job history lives in history.json and stays.
   */
  async onExternalSettingsChange(): Promise<void> {
    let stored: unknown;
    try {
      stored = JSON.parse(await this.app.vault.adapter.read(`${this.pluginDir}/data.json`));
    } catch {
      return; // Half written or damaged: the next start sets it aside (readStoredData).
    }
    // Settings from before 2.14 have no model slot: only a start migrates those.
    if (!isRecord(stored) || !isRecord(stored.ai)) return;
    if (this.settingsCheckTimer !== null) window.clearTimeout(this.settingsCheckTimer);
    this.settingsCheckTimer = null;
    const { history, webhookHistory } = this.settings;
    Object.assign(this.settings, withDefaultSettings(stored), { history, webhookHistory });
    // Not saved from here, or two devices would answer each other's changes.
    this.loadWebhookSecrets();
    this.initializeApiInstance();
    this.noteLiteReady();
    this.settingTab?.refreshOpenPage();
  }

  /** Saves after the writing style or quote format changed, and hands the style to new jobs. */
  async editablePromptsChanged(): Promise<void> {
    this.api.setAnalysisDefaults({ noteStyle: editableText(this.settings, 'noteStyle') });
    await this.saveSettings();
  }

  /** data.json could not be read or set aside at load: saving would overwrite it. */
  private settingsWriteBlocked = false;
  /** history.json could not be read or set aside at load: saving would overwrite it. */
  private historyWriteBlocked = false;
  /** history.json does not hold the job history yet: data.json keeps it until it does. */
  private historyOnlyInSettings = false;
  private saveWarned = false;
  private settingsCheckTimer: number | null = null;

  async saveSettings() {
    this.trimHistory();
    this.queueHistorySave();
    if (this.settingsWriteBlocked) return;
    // data.json 只存配置；history / webhookHistory 落在 history.json（见 queueHistorySave）；
    // webhook 的 Secret 落在钥匙串（见 core/WebhookSecrets.ts）
    const webhookProfiles = this.webhookSecrets.forDisk(this.settings.webhookProfiles);
    const payload = this.historyOnlyInSettings
      ? { ...this.settings, webhookProfiles }
      : { ...this.settings, webhookProfiles, history: [], webhookHistory: [] };
    this.noteLiteReady();
    await this.saveData(payload);
    this.checkSettingsSaved(JSON.parse(JSON.stringify(payload)) as unknown);
  }

  /** Tells the status bar and the side panel when the light tier becomes ready or stops. */
  private readonly liteReadySignal = new ChangeSignal();

  onLiteReadyChange(listener: () => void): () => void {
    return this.liteReadySignal.subscribe(listener);
  }

  /**
   * After a change that can make the light tier ready or not (a saved setting, a key found
   * while a job waits for one): repaints what shows it, only when it changed.
   */
  noteLiteReady() {
    // Before the model client exists (settings saved while loading) readiness is not known yet.
    if (!this.ai) return;
    this.liteReadySignal.update(this.liteReady());
  }

  /** Reads data.json back once typing stops and says so if it does not hold what was saved. */
  private checkSettingsSaved(expected: unknown) {
    if (this.settingsCheckTimer !== null) window.clearTimeout(this.settingsCheckTimer);
    this.settingsCheckTimer = window.setTimeout(() => {
      this.settingsCheckTimer = null;
      void (async () => {
        let raw = '';
        try {
          raw = await this.app.vault.adapter.read(`${this.pluginDir}/data.json`);
        } catch {
          raw = '';
        }
        if (!sameJson(raw, expected)) this.warnSaveFailed('data.json');
      })();
    }, 1500);
  }

  private warnSaveFailed(file: string) {
    if (this.saveWarned) return;
    this.saveWarned = true;
    new Notice(
      tr(
        `Video Summary：${file} 保存后读回来不一致，可能是磁盘或同步出了问题。插件会继续重试，请先别删插件文件夹。`,
        `Video Summary: ${file} did not read back as saved, perhaps a disk or sync problem. The plugin keeps retrying; do not delete the plugin folder for now.`,
      ),
      15000,
    );
  }

  // ===== history.json 读写 =====

  private get historyFilePath(): string {
    const dir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    return `${dir}/history.json`;
  }

  private async readHistoryFile(): Promise<{
    history?: unknown[];
    webhookHistory?: unknown[];
  } | null> {
    const adapter = this.app.vault.adapter;
    const read = await readJsonGuarded(adapter, this.historyFilePath);
    if (read.state === 'missing') return null;
    if (read.state === 'ok' && isRecord(read.value)) {
      return {
        history: asArray(read.value.history),
        webhookHistory: asArray(read.value.webhookHistory),
      };
    }
    // Unreadable, or JSON of another shape: start empty, never over the old file.
    let backup = read.state === 'unreadable' ? read.backup : null;
    if (read.state === 'ok') {
      backup = asideName(this.historyFilePath, 'unreadable', Date.now());
      await adapter.rename(this.historyFilePath, backup).catch(() => {
        backup = null;
      });
    }
    if (!backup) this.historyWriteBlocked = true;
    console.error('[VideoSummary] history.json 读不出来', backup ?? '未能另存');
    new Notice(
      backup
        ? tr(
            `Video Summary：处理记录 history.json 读不出来，已另存为 ${backup}，这次从空记录开始。`,
            `Video Summary: the job history (history.json) could not be read. It is kept as ${backup}; this session starts with an empty history.`,
          )
        : tr(
            'Video Summary：处理记录 history.json 读不出来，也没能另存。在它修好之前，插件不会改写这个文件。',
            'Video Summary: the job history (history.json) could not be read or set aside. Until it is fixed, the plugin will not write to it.',
          ),
      15000,
    );
    return null;
  }

  private async writeHistoryFile(): Promise<void> {
    if (this.historyWriteBlocked) {
      this.historyOnlyInSettings = true;
      return;
    }
    try {
      const payload = {
        version: 1,
        updatedAt: new Date().toISOString(),
        history: this.settings.history || [],
        webhookHistory: this.settings.webhookHistory || [],
      };
      await writeJsonChecked(this.app.vault.adapter, this.historyFilePath, JSON.stringify(payload));
      this.historyOnlyInSettings = false;
    } catch (error) {
      console.error('[VideoSummary] 写入 history.json 失败', error);
      this.historyOnlyInSettings = true;
      this.warnSaveFailed('history.json');
    }
  }

  private historyLookupCache: HistoryLookup | null = null;
  private historyPathsFilled = false;

  /**
   * Name, title and link maps built once per change, so the history list finds each row's note
   * without scanning the vault for every row.
   */
  historyLookup(): HistoryLookup {
    if (this.historyLookupCache) return this.historyLookupCache;
    const names = new Map<string, string>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      const key = file.basename.normalize('NFC');
      if (!names.has(key)) names.set(key, file.path);
    }
    const titles = new Map<string, string>();
    const urls = new Map<string, string>();
    for (const entry of this.noteIndex.getAll()) {
      const title = entry.title?.normalize('NFC').trim();
      if (title && !titles.has(title)) titles.set(title, entry.path);
      if (entry.link && !urls.has(entry.link)) urls.set(entry.link, entry.path);
    }
    const vault = this.app.vault;
    this.historyLookupCache = {
      exists: (path) => vault.getAbstractFileByPath(path) instanceof TFile,
      byName: (name) => names.get(name),
      byTitle: (title) => titles.get(title),
      byUrl: (url) => urls.get(url),
    };
    return this.historyLookupCache;
  }

  /** The note a history row stands for, or null when it was deleted or can no longer be told. */
  resolveHistoryNote(record: Pick<ProcessingHistory, 'file' | 'path' | 'url'>): TFile | null {
    const path = resolveHistoryPath(record, this.historyLookup());
    const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
    return file instanceof TFile ? file : null;
  }

  /**
   * Older records kept only the name at the time. Once the index has every video note, the ones
   * that can still be found get their path, so later renames carry them along.
   */
  private fillHistoryPaths() {
    if (this.historyPathsFilled || this.noteIndex.isScanning()) return;
    this.historyPathsFilled = true;
    const lookup = this.historyLookup();
    let changed = false;
    for (const record of this.settings.history || []) {
      if (record.path && lookup.exists(record.path)) continue;
      const path = resolveHistoryPath(record, lookup);
      if (path && path !== record.path) {
        record.path = path;
        changed = true;
      }
    }
    if (changed) this.queueHistorySave();
  }

  /** 延迟合并写入，避免设置页输入等高频 saveSettings 反复写大文件 */
  private queueHistorySave() {
    if (this.historySaveTimer !== null) {
      window.clearTimeout(this.historySaveTimer);
    }
    this.historySaveTimer = window.setTimeout(() => {
      this.historySaveTimer = null;
      void this.writeHistoryFile();
    }, 1200);
  }

  /** 历史限容：history 按设置上限裁掉最旧的；webhookHistory（最新在前）固定上限 50 */
  private trimHistory() {
    const limit = Math.max(50, this.settings.historyLimit ?? DEFAULT_HISTORY_LIMIT);
    const history = this.settings.history;
    if (Array.isArray(history) && history.length > limit) {
      history.splice(0, history.length - limit);
    }
    const webhookHistory = this.settings.webhookHistory;
    if (Array.isArray(webhookHistory) && webhookHistory.length > 50) {
      webhookHistory.splice(50);
    }
  }

  // ===== history.json 读写结束 =====

  private getActiveProcessingEndpoint(): string {
    return this.settings?.n8nWebhookUrl ?? DEFAULT_SETTINGS.n8nWebhookUrl;
  }

  private initializeApiInstance(url?: string) {
    const targetUrl = url ?? this.getActiveProcessingEndpoint();
    const activeWebhookProfile = this.getActiveWebhookProfile();
    this.api = new VideoSummaryAPI(
      targetUrl,
      this.app.vault,
      // 用插件自身的安装目录，而不是写死某个 vault 的配置目录名（如 .obsidian_mac），保证可移植
      `${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/data`,
      this.settings.payloadKeys,
      {
        headerName: activeWebhookProfile?.headerName,
        secret: activeWebhookProfile?.secret,
        missing: this.webhookSecretMissing(),
      },
      this.settings.timeoutMinutes ?? DEFAULT_SETTINGS.timeoutMinutes,
    );
    this.api.setWebhookHistory(this.settings.webhookHistory || []);
    this.api.setAiModel(this.settings.aiModel);
    this.api.onWebhookHistoryChange(
      fire(async (history) => {
        this.settings.webhookHistory = history;
        await this.saveSettings();
      }),
    );
    // A step that failed beside a usable result: tell the user, keep the job going.
    this.api.onNotice((message) => new Notice(message, 10000));
    this.api.setDebug(this.settings.enableDebugMode);
    this.api.setExpandShortLinks(this.settings.expandShortLinks !== false);
    this.api.setAnalysisDefaults({
      processingDepth: this.settings.defaultProcessingDepth,
      contentType: this.settings.defaultContentType,
      autoRoute: this.settings.autoRouteContent,
      attentionAssessment: this.settings.attentionAssessmentEnabled,
      generateLearning: this.settings.generateLearningArtifacts,
      noteStyle: editableText(this.settings, 'noteStyle'),
    });

    if (this.settings.enableCache !== false) {
      this.api.setCacheConfig(1000, this.settings.cacheExpiryDays);
      this.api.setCacheEnabled(true);
    } else {
      this.api.setCacheEnabled(false);
    }
    this.backend?.endpointChanged();
  }

  /** Points the active backend profile at this address and token, creating the profile when there is none. */
  async applyConnection(code: ConnectionCode, own = false) {
    const settings = this.settings;
    let profile = this.getActiveWebhookProfile();
    // A backend the plugin installs gets a profile of its own; other backends a person set up stay as they are.
    if (own && profile && profile.url.trim() && profile.url.trim() !== code.url) {
      profile = settings.webhookProfiles.find((item) => item.id === 'managed-backend');
      if (!profile) {
        profile = {
          id: 'managed-backend',
          name: tr('本机后端', 'This computer'),
          url: '',
          headerName: '',
          secret: '',
        };
        settings.webhookProfiles.push(profile);
      }
      settings.activeWebhookId = profile.id;
    }
    if (!profile) {
      profile = {
        id: 'default-webhook',
        name: tr('本机后端', 'This computer'),
        url: '',
        headerName: '',
        secret: '',
      };
      settings.webhookProfiles.push(profile);
      settings.activeWebhookId = profile.id;
    }
    profile.url = code.url;
    profile.headerName = code.headerName;
    profile.secret = code.secret;
    delete profile.secretServer;
    settings.n8nWebhookUrl = code.url;
    this.reinitializeApi();
    await this.saveSettings();
  }

  /** The webhook address jobs are sent to. */
  activeEndpoint(): string {
    return this.getActiveProcessingEndpoint();
  }

  /** 状态栏：一个点加一个词，点开是体检面板 */
  private addBackendStatusBar() {
    const item = this.addStatusBarItem();
    item.addClass('vs-statusbar', 'mod-clickable');
    item.setAttr('role', 'button');
    item.setAttr('tabindex', '0');
    const dot = item.createSpan({ cls: 'vs-backend-dot' });
    const word = item.createSpan();
    const paint = () => {
      const snapshot = this.backend.monitor.snapshot();
      dot.className = `vs-backend-dot ${statusClass(snapshot, this.liteReady())}`;
      const label = tr(
        `视频后端${statusWord(snapshot, this.liteReady())}`,
        `Video backend ${statusWord(snapshot, this.liteReady())}`,
        `動画のバックエンド：${statusWord(snapshot, this.liteReady())}`,
      );
      word.setText(
        tr(
          `视频 ${statusWord(snapshot, this.liteReady())}`,
          `Video ${statusWord(snapshot, this.liteReady())}`,
          `動画：${statusWord(snapshot, this.liteReady())}`,
        ),
      );
      item.setAttr('aria-label', label);
    };
    paint();
    this.register(this.backend.monitor.subscribe(paint));
    this.register(this.onLiteReadyChange(paint));
    const open = () => new BackendHealthModal(this.app, this).open();
    this.registerDomEvent(item, 'click', open);
    this.registerDomEvent(item, 'keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
      }
    });
  }

  reinitializeApi(url?: string) {
    this.initializeApiInstance(url);
  }

  /** A new address for a webhook. Its secret goes along only while the server stays the same. */
  async changeWebhookAddress(profile: WebhookProfile, address: string): Promise<void> {
    const url = address.trim();
    if (url === profile.url) return;
    if (url && !isWebAddress(url)) {
      new Notice(
        tr(
          '地址不完整，没有保存，仍用原来的地址。请填以 http:// 或 https:// 开头的完整地址。',
          'The address is not complete, so it was not saved and the earlier one stays. Enter a full address starting with http:// or https://.',
        ),
        10000,
      );
      return;
    }
    // Nothing is sent to an empty address: the secret waits there for the server it belongs to.
    const secretServer = profile.url || profile.secretServer || '';
    if (url) delete profile.secretServer;
    else profile.secretServer = profile.url;
    profile.url = url;
    // From http to https is the same server, but its secret may have been left at the https address.
    const upgraded = /^http:/i.test(secretServer) && /^https:/i.test(url);
    if (url && (!sameServer(secretServer, url) || (upgraded && !profile.secret))) {
      const had = !!profile.secret;
      this.webhookSecrets.serverChanged(profile);
      // Back at a server this device already has the secret of.
      profile.secret = this.webhookSecrets.lookUp(profile);
      if (had && !profile.secret) {
        new Notice(
          tr(
            '地址换成了另一台服务器，原来的鉴权 Secret 已清空，没有发过去。请填新服务器的 Secret。',
            'The address is another server now, so its auth secret was cleared and not sent there. Enter the secret of the new server.',
          ),
          10000,
        );
      }
    }
    if (profile.id === this.settings.activeWebhookId) {
      await this.setActiveWebhook(profile.id, { silent: true });
    } else {
      await this.saveSettings();
    }
  }

  async setActiveWebhook(
    profileId: string,
    options: { silent?: boolean } = {},
  ): Promise<WebhookProfile | null> {
    const profile = this.settings.webhookProfiles.find((p) => p.id === profileId);
    if (!profile) {
      new Notice(tr('未找到对应的 webhook 配置', 'Webhook configuration not found'));
      return null;
    }

    this.settings.activeWebhookId = profileId;
    this.settings.n8nWebhookUrl = profile.url;
    this.initializeApiInstance(profile.url);
    await this.saveSettings();

    if (!options.silent) {
      new Notice(
        tr(`已切换到 ${profile.name || profile.url}`, `Switched to ${profile.name || profile.url}`),
      );
    }

    return profile;
  }

  /** True once a connection code is in place; the side panel uses it for its first-run state. */
  isBackendConfigured(): boolean {
    const profile = this.getActiveWebhookProfile();
    return !!profile?.url?.trim() && !!profile.secret?.trim();
  }

  /**
   * true once this vault points at some backend: a connection code is in place, or the address
   * was changed from the default (a self-hosted backend without a token).
   */
  /** The light tier can make notes now: it is on and a summary model and key are set. */
  liteReady(): boolean {
    if (this.settings.liteTierEnabled === false) return false;
    return modelChosen(this.settings.ai) && !!this.ai?.hasKey(this.settings.ai);
  }

  hasBackend(): boolean {
    const profile = this.getActiveWebhookProfile();
    const url = profile?.url?.trim() || '';
    return (
      !!url &&
      (!!profile?.secret?.trim() ||
        this.webhookSecretMissing(profile) ||
        url !== DEFAULT_N8N_WEBHOOK_URL)
    );
  }

  /** Open (or create) the demo note: a real processed result, made without any backend. */
  async openDemoNote() {
    // An example moved into a folder is still the example: it is found by its name, and only a
    // video demo note counts.
    const byName = (name: string) =>
      this.app.vault
        .getMarkdownFiles()
        .find(
          (candidate) =>
            candidate.name === name &&
            this.app.metadataCache.getFileCache(candidate)?.frontmatter?.video_summary_demo ===
              true,
        ) ?? this.app.vault.getAbstractFileByPath(name);
    const path = demoNotePath((name) => byName(name) instanceof TFile);
    let file = byName(path);
    if (!(file instanceof TFile)) {
      const created = await this.app.vault.create(path, demoNoteContent());
      const cssClass = this.settings.noteCssClass ?? '';
      if (cssClass) {
        await this.app.fileManager.processFrontMatter(created, (fm: JsonRecord) =>
          withCssClass(fm, cssClass),
        );
      }
      file = created;
    }
    if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file);
  }

  openSettingsPage() {
    const settingApi = (
      this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }
    ).setting;
    settingApi?.open();
    settingApi?.openTabById(this.manifest.id);
  }

  getActiveWebhookProfile(): WebhookProfile | undefined {
    return this.settings.webhookProfiles.find((p) => p.id === this.settings.activeWebhookId);
  }

  private extractVideoUrl(content: string): string | null {
    return VideoUtils.extractVideoUrl(content);
  }

  private hasVideoContent(content: string): boolean {
    return VideoUtils.hasVideoMetadata(content);
  }

  private getProcessingStatus(content: string): string | null {
    return VideoUtils.getProcessingStatus(content);
  }

  private isValidVideoUrl(url: string): boolean {
    return VideoUtils.isValidVideoUrl(url);
  }

  private extractProvidedTranscript(content: string): string | null {
    // Also the one already in the note's text.
    return this.noteProcessor.extractProvidedTranscript(content);
  }

  private extractLocalFileName(content: string): string | null {
    return VideoUtils.extractLocalFileName(content);
  }

  /**
   * 命令面板 / 右键菜单的处理入口。
   * 自 2.3.0 起统一走任务队列，这样命令触发的处理也能在侧栏看到进度、取消和失败原因，
   * 状态写回、历史记录、错误处理都由 JobService 统一负责（不再各写一份）。
   */
  private async processFileWithMode(file: TFile, mode: ProcessingMode, fromCapture = false) {
    const job = await this.jobService.submitFile(file, {
      fromCapture,
      mode,
      language: this.settings.defaultLanguage,
      useCache: this.settings.enableCache !== false,
      previewBeforeWrite: this.settings.previewBeforeWrite === true,
      processingDepth: this.settings.defaultProcessingDepth,
      contentType: this.settings.defaultContentType,
      autoRoute: this.settings.autoRouteContent,
      attentionAssessment: this.settings.attentionAssessmentEnabled,
      generateLearning: this.settings.generateLearningArtifacts,
    });
    if (!job) return;

    const finished = await this.jobs.waitFor(job.id);
    if (!finished) return;

    if (finished.state === 'error') {
      new Notice(
        tr(
          `处理失败: ${finished.error || '未知错误'}`,
          `Processing failed: ${finished.error || 'unknown error'}`,
        ),
        8000,
      );
      throw new Error(finished.error || '处理失败');
    }
    if (finished.state === 'cancelled') {
      new Notice(tr('处理已取消', 'Processing cancelled'));
      return;
    }
    if (finished.state === 'review') {
      new Notice(
        tr(
          `${this.getModeDisplayText(mode)}已就绪，去侧栏确认写入`,
          `${this.getModeDisplayText(mode)} ready; confirm writing it in the side panel`,
        ),
        6000,
      );
      return;
    }
    new Notice(tr(`${this.getModeDisplayText(mode)}完成`, `${this.getModeDisplayText(mode)} done`));
  }

  /**
   * 刷新视频总结视图
   */
  private getModeDisplayText(mode: ProcessingMode): string {
    switch (mode) {
      case 'summary':
        return tr('视频总结', 'Video summary');
      case 'transcript-only':
        return tr('文稿提取', 'Transcript');
      default:
        return tr('视频信息', 'Video info');
    }
  }

  /**
   * 自动重命名文件
   */
  private async autoRenameFile(file: TFile, videoTitle: string, body: string): Promise<void> {
    try {
      // 确定要使用的标题
      let titleToUse = '';

      // 规则1：如果YAML中有video_title字段且不为空，使用video_title
      if (videoTitle && videoTitle.trim()) {
        titleToUse = videoTitle.trim();
      } else {
        // 规则2：其他情况使用正文标题
        const bodyTitle = this.extractBodyTitle(body);
        if (bodyTitle && bodyTitle.trim()) {
          titleToUse = bodyTitle.trim();
        } else {
          // 如果都没有，不重命名
          return;
        }
      }

      // 清理文件名中的非法字符
      const cleanTitle = fileTitle(titleToUse);
      if (!cleanTitle) {
        return; // 如果清理后为空，不重命名
      }

      // 构建新文件名（保持原有路径）
      const newFileName = `${cleanTitle}.md`;

      // 如果文件在子文件夹中，保持原有路径
      if (file.parent && file.parent.path !== '') {
        const newPath = `${file.parent.path}/${newFileName}`;

        // 检查新路径是否已存在
        const existingFile = this.app.vault.getAbstractFileByPath(newPath);
        if (existingFile && existingFile !== file) {
          return;
        }

        // 重命名文件（保持路径）
        await this.app.fileManager.renameFile(file, newPath);
      } else {
        // 文件在根目录
        const existingFile = this.app.vault.getAbstractFileByPath(newFileName);
        if (existingFile && existingFile !== file) {
          return;
        }

        // 重命名文件
        await this.app.fileManager.renameFile(file, newFileName);
      }
    } catch (error) {
      console.error(`重命名文件失败: ${errorMessage(error)}`);
    }
  }

  /**
   * 从正文中提取标题
   */
  private extractBodyTitle(body: string): string | null {
    // 移除frontmatter部分
    const bodyOnly = body.replace(/^---\n[\s\S]*?\n---\n/, '');

    // 查找第一个标题（# 开头）
    const titleMatch = bodyOnly.match(/^#\s+(.+)$/m);
    if (titleMatch) {
      return titleMatch[1].trim();
    }

    // 查找第一个二级标题（## 开头）
    const h2Match = bodyOnly.match(/^##\s+(.+)$/m);
    if (h2Match) {
      return h2Match[1].trim();
    }

    // 查找第一个三级标题（### 开头）
    const h3Match = bodyOnly.match(/^###\s+(.+)$/m);
    if (h3Match) {
      return h3Match[1].trim();
    }

    // 如果没有找到标题，返回null
    return null;
  }

  private async markAsExcluded(editor: Editor, view: MarkdownView) {
    try {
      const file = view.file;
      if (!file) {
        new Notice(tr('无法获取当前文件', 'Cannot get the current file'));
        return;
      }

      // 设置状态为排除
      await this.noteProcessor.setProcessingStatus(file, 'excluded');
      new Notice(tr('已标记为非视频笔记', 'Marked as not a video note'));
    } catch (error) {
      new Notice(
        tr(
          `标记为非视频笔记失败: ${errorMessage(error)}`,
          `Could not mark it: ${errorMessage(error)}`,
        ),
      );
    }
  }

  async openLearningReviewForFile(file: TFile): Promise<void> {
    try {
      const artifactId = await this.artifactIdForFile(file);
      if (!artifactId) {
        new Notice(
          tr(
            '当前笔记还没有持久化视频工件，请先处理一次。',
            'This note has no saved video artifact yet; process it once first.',
          ),
          6000,
        );
        return;
      }
      const artifact = await this.artifactStore.load(artifactId);
      const learningCount =
        (artifact.learning?.flashcards?.length || 0) + (artifact.learning?.questions?.length || 0);
      if (learningCount === 0) {
        new Notice(
          tr(
            '这份工件没有学习卡；重新处理时开启“生成学习练习”。',
            'This artifact has no learning cards; turn on "Generate learning exercises" and process it again.',
          ),
          6000,
        );
        return;
      }
      new LearningReviewModal(this.app, {
        store: this.learningStore,
        artifact,
        noteFor: (id) => this.noteRecords.noteFor(id),
        onOpenEvidence: async (_source, target) => {
          if (target.start === null) {
            new Notice(tr('这条证据没有可靠时间点', 'This evidence has no reliable timestamp'));
            return;
          }
          const view = await this.activateView();
          const notePath = this.noteRecords.noteFor(artifact.artifact_id) ?? file.path;
          view?.openArtifact(notePath, artifact.artifact_id, target.start);
        },
      }).open();
    } catch (error) {
      new Notice(
        tr(
          `打开学习复习失败：${this.formatErrorForNotice(error)}`,
          `Could not open the review: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }

  private async openGlobalLearningReview(): Promise<void> {
    try {
      const now = new Date();
      const candidates: Array<{
        artifact: VideoKnowledgeArtifact;
        dueCount: number;
        firstDue: string;
      }> = [];
      for (const artifact of await this.artifactStore.list()) {
        const items = learningItemsFromArtifact(artifact);
        if (items.length === 0) continue;
        const progress = await this.learningStore.getArtifactProgress(artifact.artifact_id);
        const due = selectReviewItems(items, progress, 'due', now);
        if (due.length === 0) continue;
        const dueTimes = due
          .map((item) => progress?.items[`${item.item_kind}:${item.item_id}`]?.due_at)
          .filter((value): value is string => Boolean(value));
        candidates.push({
          artifact,
          dueCount: due.length,
          firstDue: dueTimes.sort()[0] || '',
        });
      }
      candidates.sort(
        (left, right) =>
          left.firstDue.localeCompare(right.firstDue) ||
          right.dueCount - left.dueCount ||
          String(left.artifact.title || '').localeCompare(String(right.artifact.title || '')),
      );
      if (candidates.length === 0) {
        new Notice(tr('当前没有到期的视频学习卡。', 'No video learning cards are due.'));
        return;
      }

      const total = candidates.reduce((sum, item) => sum + item.dueCount, 0);
      new Notice(
        tr(
          `共有 ${candidates.length} 个视频、${total} 张学习卡到期。`,
          `${candidates.length} videos, ${total} cards due.`,
        ),
        5000,
      );
      const openAt = (index: number) => {
        const candidate = candidates[index];
        if (!candidate) {
          new Notice(tr('本轮到期复习已完成。', 'All due reviews done.'));
          return;
        }
        new LearningReviewModal(this.app, {
          store: this.learningStore,
          artifact: candidate.artifact,
          mode: 'due',
          noteFor: (id) => this.noteRecords.noteFor(id),
          onOpenEvidence: async (artifact, target) => {
            if (target.start === null) {
              new Notice(tr('这条证据没有可靠时间点', 'This evidence has no reliable timestamp'));
              return;
            }
            const notePath = this.noteRecords.noteFor(artifact.artifact_id);
            const noteFile = notePath ? this.app.vault.getAbstractFileByPath(notePath) : null;
            if (notePath && noteFile instanceof TFile) {
              const view = await this.activateView();
              view?.openArtifact(notePath, artifact.artifact_id, target.start);
              return;
            }
            const externalUrl = safeExternalHttpUrl(target.timestamp_url);
            if (externalUrl) {
              window.open(externalUrl, '_blank', 'noopener,noreferrer');
              return;
            }
            new Notice(
              tr(
                '工件原笔记已不存在，无法定位播放器。',
                "The artifact's original note is gone; cannot find the player.",
              ),
            );
          },
          ...(index + 1 < candidates.length
            ? {
                continueLabel: tr(
                  `继续下一个视频（还剩 ${candidates.length - index - 1} 个）`,
                  `Continue with the next video (${candidates.length - index - 1} left)`,
                ),
                onContinue: () => openAt(index + 1),
              }
            : {}),
        }).open();
      };
      openAt(0);
    } catch (error) {
      new Notice(
        tr(
          `打开到期复习失败：${this.formatErrorForNotice(error)}`,
          `Could not open the due review: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }

  private async reprocessFromPersistedArtifact(file: TFile): Promise<void> {
    try {
      // Reading the saved inputs only; the result is saved to the record this note owns, or a
      // new one for a plain copy (NoteRecords.claim).
      await this.noteLinks.ready;
      const artifactId = this.noteRecords.inputRecordFor(file.path);
      if (!artifactId) {
        new Notice(tr('当前笔记没有可复现工件。', 'This note has no reproducible artifact.'), 6000);
        return;
      }
      const manifest = await this.reproducibilityStore.load(artifactId);
      const restored = await restoreReprocessPayload(manifest);
      const depth =
        restored.processing.depth === 'deep-visual' ? 'evidence' : restored.processing.depth;
      const job = await this.jobService.submitPreparedFile(
        file,
        {
          sourceUrl: restored.source.url,
          localFile: restored.source.local_file,
          transcript: restored.transcript,
          artifactId: restored.artifact_id,
          processingDepth: depth,
          skipSourceFetch: true,
          persistedSegments: restored.video_segments,
          persistedEvidenceClaims: restored.evidence_claims,
          persistedVisualEvidence: restored.visual_evidence,
          persistedRun: {
            backend: restored.processing.backend,
            model: restored.processing.model,
            prompt: restored.processing.prompt,
            version: restored.processing.version,
          },
        },
        {
          mode: 'summary',
          language: this.settings.defaultLanguage,
          useCache: false,
          previewBeforeWrite: this.settings.previewBeforeWrite === true,
          processingDepth: depth,
          contentType: this.settings.defaultContentType,
          autoRoute: this.settings.autoRouteContent,
          attentionAssessment: this.settings.attentionAssessmentEnabled,
          generateLearning: this.settings.generateLearningArtifacts,
        },
      );
      if (!job) return;
      new Notice(
        tr(
          '已提交无源重处理：本地文稿会重新总结，校验过的旧证据作为缺失回退；不会下载来源，结果使用当前后端配置。',
          'Sent for source-free reprocessing: the local transcript is summarised again and checked old evidence is kept as a fallback; nothing is downloaded and the current backend settings are used.',
        ),
        9000,
      );
      const finished = await this.jobs.waitFor(job.id);
      if (finished?.state === 'error') {
        throw new Error(finished.error || '可复现重处理失败');
      }
    } catch (error) {
      new Notice(
        tr(
          `可复现重处理失败：${this.formatErrorForNotice(error)}`,
          `Reproducible reprocessing failed: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }

  private async playTimestampLink(event: MouseEvent): Promise<void> {
    if (this.settings.playTimestampsInObsidian === false) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const leaf = this.app.workspace
      .getLeavesOfType('markdown')
      .find((candidate) => candidate.view.containerEl.contains(target));
    const view = leaf?.view instanceof MarkdownView ? leaf.view : null;
    const file = view?.file ?? null;
    if (!view || !file) return;
    // Reading view renders a link as <a>; Live Preview draws it as styled text in the editor, so
    // the link is read from the Markdown under the pointer.
    const anchor = target.closest('a');
    const href =
      anchor?.getAttribute('href') ||
      (target.closest('.cm-editor') ? linkUnderPointer(view, event) : '') ||
      '';
    if (!/^https?:/.test(href)) return;
    const link: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.link;
    const seconds = timestampForNote(href, typeof link === 'string' ? link : undefined);
    if (seconds === null) return;
    // Stop the browser now; the record lookup below is async.
    event.preventDefault();
    event.stopPropagation();
    const artifactId = await this.artifactIdForFile(file);
    // No stored record, or one whose file is gone: the browser plays it, as before.
    const stored = artifactId
      ? await this.artifactStore.load(artifactId).then(
          () => true,
          () => false,
        )
      : false;
    if (!artifactId || !stored) {
      window.open(href);
      return;
    }
    const panel = await this.activateView();
    panel?.openArtifact(file.path, artifactId, seconds);
  }

  private async artifactIdForFile(file: TFile): Promise<string | undefined> {
    await this.noteLinks.ready;
    return this.noteRecords.recordIdFor(file.path);
  }

  private async ensureVideoLibraryBase(notify: boolean): Promise<void> {
    const folder = normalizeVideoSummaryBaseFolder(this.settings.outputFolder);
    await this.ensureVaultFolder(folder);
    const path = folder ? `${folder}/Video Summary Library.base` : 'Video Summary Library.base';
    const existing = this.app.vault.getAbstractFileByPath(path);
    const existingContent =
      existing instanceof TFile ? await this.app.vault.read(existing) : undefined;
    // The managed Base is stored beside generated notes, but its library query
    // must also include offline captures in the separate `Video Inbox` folder.
    // Metadata (`video_summary` + `source_type`) is the safe global boundary.
    const result = upsertVideoSummaryBase(existingContent);
    if (result.status === 'created') {
      await this.app.vault.create(path, result.content);
    } else if (result.status === 'updated' && existing instanceof TFile) {
      await this.app.vault.modify(existing, result.content);
    }
    if (notify) {
      const message =
        result.status === 'preserved'
          ? tr(
              `已保留用户修改的 Base：${path}。如需新版，请先另存或手动删除该文件。`,
              `Kept your edited Base: ${path}. Save it under another name or delete it to get the new version.`,
            )
          : `${result.reason} ${path}`;
      new Notice(message, 7000);
    }
  }

  private async putCaptureIfAbsent(
    sourceHash: string,
    draft: CaptureNoteDraft,
  ): Promise<CaptureInboxRepositoryResult> {
    const active = this.captureLocks.get(sourceHash);
    if (active) return active;
    const operation = (async () => {
      const identity = draft.source.identity;
      const remember = (file: TFile) =>
        this.capturedNotes.set(sourceHash, {
          path: file.path,
          identity,
          created: file.stat?.ctime,
        });
      const remembered = await this.capturedNotes.get(sourceHash);
      if (remembered) {
        const file = this.app.vault.getAbstractFileByPath(remembered.path);
        if (
          file instanceof TFile &&
          stillCaptured(remembered, await this.readStatedIdentities(file), file.stat?.ctime)
        ) {
          return {
            created: false,
            entry: { path: file.path, source_hash: sourceHash, source_identity: identity },
          };
        }
        await this.capturedNotes.forget(sourceHash);
      }

      const existing = await this.findCapturedEntry(sourceHash, identity);
      if (existing) {
        const file = this.app.vault.getAbstractFileByPath(existing.path);
        if (file instanceof TFile) await remember(file);
        return { created: false, entry: existing };
      }

      const folder = draft.path.split('/').slice(0, -1).join('/');
      await this.ensureVaultFolder(folder);
      let path = draft.path;
      let suffix = 2;
      while (this.app.vault.getAbstractFileByPath(path)) {
        path = draft.path.replace(/\.md$/i, ` (${suffix}).md`);
        suffix += 1;
      }
      const file = await this.app.vault.create(path, draft.content);
      const entry: CaptureInboxEntry = {
        path: file.path,
        source_hash: sourceHash,
        source_identity: identity,
        status: String(draft.properties.video_summary_status || ''),
      };
      await remember(file);
      return { created: true, entry };
    })();
    this.captureLocks.set(sourceHash, operation);
    try {
      return await operation;
    } finally {
      if (this.captureLocks.get(sourceHash) === operation) this.captureLocks.delete(sourceHash);
    }
  }

  /**
   * The video a note gives, read from the file itself (the metadata cache may not have read it
   * yet at start-up), the way processing reads it.
   */
  private async readNoteSourceIdentity(file: TFile): Promise<string> {
    const content = await this.app.vault.cachedRead(file);
    const source = noteSourceFrom(parsedProperties(content), bodyVideoUrl(content));
    return source ? canonicalSourceIdentity(source) : '';
  }

  private async readStatedIdentities(file: TFile): Promise<Set<string>> {
    const content = await this.app.vault.cachedRead(file);
    return statedIdentities(captureProperties(content), bodyVideoUrl(content));
  }

  /** Whether a note is about the source with this identity (a note giving no video is). */
  private async noteIsAbout(file: TFile, sourceIdentity: string): Promise<boolean> {
    if (!sourceIdentity) return true;
    const stated = await this.readStatedIdentities(file);
    return stated.size === 0 || stated.has(sourceIdentity);
  }

  /**
   * The note a video is already in, when the plugin's own data does not say: a note from an older
   * version by its video_source_hash, then the owner of a stored record, then a video note by its
   * link (new notes on another device, or after the plugin's data was lost).
   */
  private async findCapturedEntry(
    sourceHash: string,
    sourceIdentity: string,
  ): Promise<CaptureInboxEntry | undefined> {
    const linked: TFile[] = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
      let properties: Record<string, unknown> | undefined = frontmatter;
      let bodyUrl: string | undefined;
      let storedHash = String(frontmatter?.video_source_hash || '').trim();
      let storedIdentity = String(frontmatter?.video_source_identity || '').trim();
      let storedStatus = String(frontmatter?.video_summary_status || '').trim();
      if (!storedHash) {
        // MetadataCache can be empty during a cold Obsidian startup. Fall back
        // to the persisted note so a second capture cannot create `(2).md`.
        const content = await this.app.vault.cachedRead(file);
        storedHash = frontmatterScalarValue(content, 'video_source_hash');
        storedIdentity ||= frontmatterScalarValue(content, 'video_source_identity');
        storedStatus ||= frontmatterScalarValue(content, 'video_summary_status');
        properties = /^video_summary:/m.test(content) ? captureProperties(content) : undefined;
        bodyUrl = properties && bodyVideoUrl(content);
      }
      // A copied note keeps the capture properties; it counts only while it is still about this
      // source (its link may have been changed to another video).
      if (storedHash !== sourceHash || !(await this.noteIsAbout(file, sourceIdentity))) {
        if (
          isCaptureTarget(properties) &&
          statedIdentities(properties, bodyUrl).has(sourceIdentity)
        )
          linked.push(file);
        continue;
      }
      return {
        path: file.path,
        source_hash: sourceHash,
        source_identity: storedIdentity || sourceIdentity,
        status: storedStatus,
      };
    }
    // A note that owns one of this video's records (NoteRecords decides which note owns what).
    await this.noteLinks.ready;
    const ownerPath = (await this.artifactStore.list())
      .filter((item) => item.source.source_hash === sourceHash)
      .map((item) => this.noteRecords.noteFor(item.artifact_id))
      .find((path): path is string => !!path);
    if (ownerPath) {
      return {
        path: ownerPath,
        source_hash: sourceHash,
        source_identity: sourceIdentity,
        status: 'success',
      };
    }
    // Several notes of one video (a re-run copy): the first one made.
    const first = linked.sort(
      (a, b) => (a.stat?.ctime ?? 0) - (b.stat?.ctime ?? 0) || a.path.localeCompare(b.path),
    )[0];
    return first
      ? { path: first.path, source_hash: sourceHash, source_identity: sourceIdentity }
      : undefined;
  }

  /** Records saved before creation times were kept: stamp them with their note's, when certain. */
  private async stampRecordCreation(artifacts: VideoKnowledgeArtifact[]): Promise<void> {
    for (const artifact of artifacts) {
      const created = this.noteRecords.creationToStamp(artifact.artifact_id);
      if (created === undefined) continue;
      await this.artifactStore.save({
        ...artifact,
        source: { ...artifact.source, note_created: created },
      });
    }
  }

  /**
   * Reads again the record files that could not be read at start-up, before a save decides
   * anything; throws while one still cannot be read (it may be the note's own record).
   */
  async recoverUnreadRecords(): Promise<void> {
    for (const id of [...this.unreadRecords]) {
      try {
        const record = await this.artifactStore.load(id);
        this.noteLinks.adopt(record);
        this.memoryIndex.upsert(record);
      } catch (error) {
        if (!(error instanceof ArtifactNotFoundError)) throw error;
      }
      this.unreadRecords.delete(id);
    }
  }

  /** Run after every earlier rename or delete of a note has been handled. */
  private queueNoteEvent(handle: () => Promise<void>): void {
    this.noteEventQueue = this.noteEventQueue
      .then(handle)
      .catch((error) => console.warn('[Video Summary] 重命名或删除后的关联更新失败', error));
  }

  private async handleVideoNoteRenamed(file: TFile, oldPath: string): Promise<void> {
    if (oldPath === file.path) return;
    await this.capturedNotes.follow(oldPath, file.path);
    await this.relinkPersistedNotePath(oldPath, file.path, file.stat?.ctime);
  }

  private async handleVideoNoteDeleted(path: string, created?: number): Promise<void> {
    await this.capturedNotes.follow(path);
    await this.relinkPersistedNotePath(path, undefined, created);
  }

  /**
   * Keep durable sidecars, reviewed relations, course navigation, and the live
   * memory index aligned with ordinary Obsidian rename/delete events.
   */
  private async relinkPersistedNotePath(
    oldPath: string,
    newPath?: string,
    created?: number,
  ): Promise<void> {
    // Oldest first: each save makes the record the newest, so the note's newest record stays its
    // link after the move.
    const artifacts = (await this.artifactStore.list()).reverse();
    // Decided for every record before any moves, so each decision sees the same state.
    const moving = new Set(
      artifacts
        .filter((artifact) => this.noteRecords.followsFile(artifact, oldPath, created, newPath))
        .map((artifact) => artifact.artifact_id),
    );
    for (const artifact of artifacts) {
      let current = artifact;
      const movedSource = moving.has(artifact.artifact_id);
      if (movedSource) {
        current = await this.artifactStore.save({
          ...artifact,
          source: {
            ...artifact.source,
            note_path: newPath,
            note_created: newPath
              ? this.noteRecords.creationOnMove(artifact, created)
              : artifact.source.note_created,
            // A deleted note leaves its record behind: marked, so no other note takes it over.
            note_removed_at: newPath ? undefined : new Date().toISOString(),
          },
        });
        try {
          const manifest = await this.reproducibilityStore.load(current.artifact_id);
          await this.reproducibilityStore.save({
            ...manifest,
            source: { ...manifest.source, note_path: newPath },
          });
        } catch (error) {
          if ((error as Error)?.name !== 'ReproducibilityManifestNotFoundError') {
            console.warn('[Video Summary] 可复现清单路径更新失败', error);
          }
        }
      }

      // A confirmed relation follows the note it points to: the file it was confirmed for (by
      // creation time), or, for relations from before times were kept, the renamed file. A delete
      // whose file cannot be told to be the target keeps the relation for a later reconnect.
      const touches = (relation: VideoKnowledgeArtifact['related_notes'][number]) =>
        relation.note_path === oldPath &&
        (relation.note_created === undefined
          ? newPath !== undefined
          : relation.note_created === created);
      const hasRelatedPath = current.related_notes.some(touches);
      if (hasRelatedPath) {
        current = await this.artifactStore.updateRelatedNotes(current.artifact_id, (relations) =>
          newPath
            ? relations.map((relation) =>
                touches(relation) ? { ...relation, note_path: newPath } : relation,
              )
            : relations.filter((relation) => !touches(relation)),
        );
      }
      if (movedSource || hasRelatedPath) this.memoryIndex.upsert(current);
    }

    for (const course of await this.courseStore.list()) {
      const touchesLesson = course.items.some((item) => item.progress.note_path === oldPath);
      const touchesIndex = course.index_note_path === oldPath;
      if (!touchesLesson && !touchesIndex) continue;
      const saved = await this.courseStore.update(course.course_id, (draft) => {
        if (draft.index_note_path === oldPath) {
          draft.index_note_path = newPath;
        }
        draft.items.forEach((item) => {
          if (item.progress.note_path !== oldPath) return;
          if (newPath) item.progress.note_path = newPath;
          else delete item.progress.note_path;
          item.progress.updated_at = new Date().toISOString();
        });
      });
      if (saved?.index_note_path) {
        await syncCourseIndexAtomic(this.app.vault, this.courseStore, saved.course_id, false);
      }
    }
  }

  private async ensureVaultFolder(folder: string): Promise<void> {
    const parts = folder.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  /**
   * Global capture entry. Default is offline `capture-only`; processing must be
   * requested explicitly with process=1 (see protocolCaptureAction).
   */
  /** The notebook look for video notes is one class on body; every rule in styles.css waits for it. */
  applyNotebookStyle(): void {
    document.body.toggleClass('vs-notebook-style', this.settings.notebookStyle === true);
  }

  /** Folded screen blocks are drawn as film frames when this class is on body. */
  applyScreenBlockStyle(): void {
    document.body.toggleClass(
      'vs-screen-film',
      screenBlockMode(this.settings.screenBlocks) === 'film',
    );
  }

  /** Start, restart or stop the extension's local endpoint to match the settings. */
  async startExtensionBridge(): Promise<void> {
    if (!Platform.isDesktopApp) return;
    if (this.settings.extensionBridgeEnabled !== true) {
      this.bridge?.stop();
      return;
    }
    if (!this.settings.extensionBridgeToken) {
      this.settings.extensionBridgeToken = newBridgeToken();
      await this.saveSettings();
    }
    this.bridge ??= new ExtensionBridge({
      version: this.manifest.version,
      onCapture: (params) => void this.handleProtocolRequest(params, { background: true }),
    });
    this.bridge.start(this.settings.extensionBridgePort, this.settings.extensionBridgeToken);
  }

  /** The transcript is in the note; the summary waits until a model is chosen. */
  private noticeModelNeeded() {
    const fragment = createFragment();
    const box = fragment.createDiv({ cls: 'vs-backend-notice' });
    box.createDiv({
      cls: 'vs-backend-notice-title',
      text: tr(
        '文稿已存好。要总结，先选一个模型',
        'Transcript saved. Choose a model to get a summary',
        '文字起こしを保存しました。要約するにはモデルを選んでください',
      ),
    });
    const button = box.createEl('button', {
      text: tr('选择模型', 'Choose a model', 'モデルを選ぶ'),
      attr: { type: 'button' },
    });
    button.addEventListener('click', () => this.openSettingsAt(STRINGS[aiLang()].provider));
    new Notice(fragment, 12_000);
  }

  private async handleProtocolRequest(
    params: Record<string, string>,
    options: { background?: boolean } = {},
  ) {
    try {
      const rawUrl = (params.url || params.link || '').trim();
      const localFile = (params.local_file || params.localFile || '').trim();
      if (!rawUrl && !localFile) {
        new Notice(
          tr(
            '协议调用 video-summary 缺少 URL 或 local_file 参数',
            'The video-summary link is missing a URL or local_file',
          ),
          6000,
        );
        return;
      }
      const action = protocolCaptureAction(params);
      const result = await this.captureInbox.capture({
        url: rawUrl || undefined,
        local_file: localFile || undefined,
        title: (params.title || '').trim() || undefined,
        action,
        // The extension's own folder first, else the output folder set here: "Video Inbox" only
        // when neither is set.
        output_folder:
          (params.folder || '').trim() ||
          normalizeVideoSummaryBaseFolder(this.settings.outputFolder) ||
          undefined,
      });
      const file = this.app.vault.getAbstractFileByPath(result.entry.path);
      if (!(file instanceof TFile)) {
        throw new Error(`捕获仓储返回的笔记不存在：${result.entry.path}`);
      }
      // The browser extension sends the captions it read from the YouTube page the person
      // is watching. Kept on the note, so the light tier can write it without a backend.
      const transcript = (params.transcript || '').trim();
      // The video a no-backend card was waiting on has come in from its page.
      if (transcript && rawUrl) this.jobService.sentFromPage(rawUrl);
      // Only into a note whose own link is this video: a note found by a copied capture property
      // but linking elsewhere, or not yet readable, keeps its transcript.
      const captured = canonicalSourceIdentity({ url: rawUrl });
      if (
        transcript &&
        rawUrl &&
        captured &&
        (await this.readNoteSourceIdentity(file)) === captured
      ) {
        const details = pageVideoDetails(params);
        // Full-size Bilibili frames come only over the background channel (too large for a link).
        const hasFrames = !!frontmatterScalarValue(
          await this.app.vault.read(file),
          'video_frame_files',
        );
        if (options.background && params.frame_images && !hasFrames) {
          try {
            const saved = await saveFrameImages(
              this.app,
              rawUrl,
              file.path,
              parseFrameImages(params.frame_images),
            );
            if (saved) details.video_frame_files = saved;
          } catch (error) {
            console.warn('[Video Summary] B 站高清截帧保存失败', error);
          }
        }
        // The note's own transcript may have been corrected by hand: it stays, wherever it is kept.
        const hasTranscript = !!this.noteProcessor.extractProvidedTranscript(
          await this.app.vault.read(file),
        );
        let added = false;
        await this.app.fileManager.processFrontMatter(
          file,
          (frontmatter: Record<string, unknown>) => {
            if (!hasTranscript && !frontmatter.provided_transcript) {
              frontmatter.provided_transcript = transcript;
              added = true;
            }
            // The uploader, duration and cover the backend would read with yt-dlp, from the page.
            for (const [key, value] of Object.entries(details)) {
              if (!frontmatter[key]) frontmatter[key] = value;
            }
          },
        );
        if (added) this.jobService.transcriptWritten(file, { provided: transcript });
        if (!result.should_process) {
          await this.jobService.showTranscript(file, this.settings.previewBeforeWrite === true);
        }
      }
      // Sent in the background: the note waits in the vault instead of opening a tab.
      if (!options.background) await this.app.workspace.getLeaf(true).openFile(file);
      if (!result.should_process) {
        new Notice(
          result.status === 'created'
            ? tr('已离线加入视频收件箱', 'Added to the video inbox offline')
            : tr('该来源已存在，已打开原笔记', 'Already captured; opened the existing note'),
        );
        return;
      }
      if (rawUrl && !isSupportedProtocolVideoUrl(rawUrl)) {
        new Notice(
          tr(
            '已捕获到收件箱；当前自动处理只支持 YouTube、哔哩哔哩、抖音、抖音国际版和小红书链接，通用 URL 未发送到后端。',
            'Captured to the inbox. Automatic processing supports YouTube, Bilibili, Douyin, TikTok and Xiaohongshu links only, so this URL was not sent.',
          ),
          8000,
        );
        return;
      }
      if (localFile) {
        if (!isSupportedLocalMediaPath(localFile)) {
          new Notice(
            tr(
              '已捕获到收件箱；该本地路径不是受支持的音视频文件，未读取或发送。',
              'Captured to the inbox. This local path is not a supported media file and was not read or sent.',
            ),
            8000,
          );
          return;
        }
        new Notice(
          tr(
            '已捕获到收件箱；后端读不到电脑上的绝对路径。请先把文件复制到后端文件夹的 uploads 里，再用文件名提交。',
            "Captured to the inbox. The backend cannot read absolute paths on your computer: copy the file into the backend's uploads folder and submit its name.",
          ),
          9000,
        );
        return;
        const confirmed = await this.showConfirmDialog(
          tr('允许处理本地媒体？', 'Allow processing a local file?'),
          tr(
            `外部协议请求读取并发送这个本地文件到当前后端：\n${localFile}\n\n仅在你认识该来源时确认。`,
            `An external link asks to read this local file and send it to the current backend:\n${localFile}\n\nConfirm only if you recognise where it came from.`,
          ),
        );
        if (!confirmed) {
          new Notice(
            tr(
              '已保留在视频收件箱；本地文件未读取或发送。',
              'Kept in the video inbox; the local file was not read or sent.',
            ),
            6000,
          );
          return;
        }
      }
      const requestedMode = (params.mode || '').trim() as ProcessingMode;
      const mode: ProcessingMode = ['summary', 'transcript-only', 'info-only'].includes(
        requestedMode,
      )
        ? requestedMode
        : this.settings.defaultMode;
      // Not "processing" when it cannot start: the run below says what is missing instead.
      if (await this.jobService.needsModel(file, mode)) {
        this.noticeModelNeeded();
      } else if (!(await this.jobService.needsMissingBackend(file, mode))) {
        new Notice(
          result.status === 'created'
            ? tr('已捕获，开始处理', 'Captured; processing')
            : tr('该来源已存在，开始重新处理', 'Already captured; processing again'),
        );
      }
      const activeProcessing = this.captureProcessingLocks.get(result.entry.source_hash);
      if (activeProcessing) {
        new Notice(
          tr('该来源已经在处理，本次没有重复提交。', 'Already processing; not sent twice.'),
          5000,
        );
        return;
      }
      const processing = this.processFileWithMode(file, mode, true).then(() => undefined);
      this.captureProcessingLocks.set(result.entry.source_hash, processing);
      try {
        await processing;
      } finally {
        if (this.captureProcessingLocks.get(result.entry.source_hash) === processing) {
          this.captureProcessingLocks.delete(result.entry.source_hash);
        }
      }
    } catch (error) {
      new Notice(
        tr(
          `video-summary 协议处理失败: ${this.formatErrorForNotice(error)}`,
          `video-summary link failed: ${this.formatErrorForNotice(error)}`,
        ),
        8000,
      );
    }
  }
}

function normalizeSuccessStatusValue(value: unknown): string {
  return normalizeSuccessStatusText(value, DEFAULT_SETTINGS.successStatusValue);
}

/** A settings row's name as shown, without the status label after it. */
function rowName(row: HTMLElement): string {
  const nameEl = row.querySelector('.setting-item-name');
  const first = nameEl?.firstChild;
  return (
    (first?.nodeType === Node.TEXT_NODE ? first.textContent : nameEl?.textContent)?.trim() ?? ''
  );
}

class VideoSummarySettingTab extends PluginSettingTab {
  plugin: VideoSummaryPlugin;

  constructor(app: App, plugin: VideoSummaryPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  /** Where the page was last drawn: containerEl before Obsidian 1.13, the definition row from 1.13. */
  private host: HTMLElement | null = null;

  /**
   * Obsidian 1.13+ draws the tab from these definitions and indexes them for settings search.
   * The page keeps its own layout: one row that draws the whole page, with every setting name as
   * a search alias.
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: tr('视频总结设置', 'Video Summary settings'),
        desc: tr(
          '连接、输出、处理和高级选项',
          'Connection, output, processing and advanced options',
        ),
        aliases: SETTINGS_SEARCH_TERMS,
        render: (setting) => {
          const host = setting.settingEl;
          host.className = 'vs-settings-host';
          this.renderPage(host);
        },
      },
    ];
  }

  display(): void {
    this.renderPage(this.containerEl);
  }

  /** A row of buttons outside any group, ending on the same right line as the controls. */
  private buttonRow(parent: HTMLElement, build: (button: ButtonComponent) => unknown) {
    build(new ButtonComponent(parent.createDiv({ cls: 'ap-button-row' })));
  }

  /** Shows settings that changed outside this page, when it is open. */
  refreshOpenPage() {
    if (this.host?.isConnected) this.redraw();
  }

  private redraw() {
    if (this.host) this.renderPage(this.host);
  }

  /** Stops keeping the group corners current once the page is closed. */
  private stopGroupMarks: (() => void) | null = null;

  /** Stops asking the backend about a QR login once the page is closed or redrawn. */
  private stopLoginPolling: (() => void) | null = null;

  /** Stops the Backend group following the backend's state once the page is closed. */
  private stopBackendSection: (() => void) | null = null;

  /** Stops the Model group following the backend's state once the page is closed. */
  private stopModelSection: (() => void) | null = null;

  /** Stops the sample note following setting changes once the page is closed or redrawn. */
  private stopPreviewFollow: (() => void) | null = null;

  hide(): void {
    // A field that saves when it is left (a webhook address) is left now.
    const focused = this.containerEl.ownerDocument.activeElement;
    if (focused?.instanceOf(HTMLElement) && this.containerEl.contains(focused)) focused.blur();
    this.stopPreviewFollow?.();
    this.stopPreviewFollow = null;
    this.stopModelSection?.();
    this.stopModelSection = null;
    this.stopBackendSection?.();
    this.stopBackendSection = null;
    this.stopGroupMarks?.();
    this.stopGroupMarks = null;
    this.stopLoginPolling?.();
    this.stopLoginPolling = null;
  }

  private backendSettingsHost() {
    return {
      app: this.app,
      plugin: this.plugin,
      renderSteps: (container: HTMLElement, steps: SetupStep[]) =>
        this.renderSetupSteps(container, steps),
      renderBilibili: (container: HTMLElement) =>
        this.createBilibiliLoginStep(container, tr('哔哩哔哩登录', 'Bilibili login')),
    };
  }

  private renderPage(containerEl: HTMLElement): void {
    this.host = containerEl;
    containerEl.empty();
    containerEl.addClass('vs-settings', 'ap', 'ap-settings');

    this.renderSettingsHeader(containerEl);

    // 连接：一行现状；模型和后端的设置收在它下面，没连好时自动展开
    this.renderConnection(containerEl);

    // 示例笔记：点哪一块，就跳到下面管它的那一项
    this.group(containerEl, tr('笔记长什么样', 'How notes look'));
    const redrawPreview = renderNotePreview(containerEl, this.plugin.settings, (name) =>
      this.reveal(name),
    );
    // 改了设置，示例笔记跟着变（停手 200 毫秒后重画一次）
    this.stopPreviewFollow?.();
    let previewTimer = 0;
    const followChanges = () => {
      window.clearTimeout(previewTimer);
      previewTimer = window.setTimeout(redrawPreview, 200);
    };
    containerEl.addEventListener('change', followChanges);
    containerEl.addEventListener('input', followChanges);
    this.stopPreviewFollow = () => {
      window.clearTimeout(previewTimer);
      containerEl.removeEventListener('change', followChanges);
      containerEl.removeEventListener('input', followChanges);
    };

    // 各段照旧画出所有设置，再按“写什么 / 放哪怎么看 / Ithaca / 高级”挪进分组；没列到的都进高级，一项不丢
    const stage = createDiv();
    this.createOutputSection(stage);
    this.createFileProcessingSection(stage);
    this.createBasicSection(stage);
    this.createQuickProcessingSection(stage);
    if (Platform.isDesktopApp) this.createExtensionBridgeSection(stage);
    const rows = new Map<string, HTMLElement>();
    stage
      .querySelectorAll<HTMLElement>('.setting-item:not(.setting-item-heading)')
      .forEach((row) => {
        const name = rowName(row);
        if (name && !rows.has(name)) rows.set(name, row);
      });
    const place = settingPlacements(tr);
    const fill = (parent: HTMLElement, names: string[]) => {
      const section = parent.createDiv({ cls: 'vs-settings-section' });
      for (const name of names) {
        const row = rows.get(name);
        if (row) section.appendChild(row);
      }
    };
    this.group(containerEl, tr('笔记写什么', 'What notes say'));
    fill(containerEl, place.write);
    this.group(containerEl, tr('放在哪、怎么看', 'Where notes go and how they open'));
    fill(containerEl, place.place);
    const ithaca = containerEl.createEl('details', {
      cls: 'vs-settings-advanced vs-settings-ithaca',
    });
    ithaca.createEl('summary', {
      text: tr(
        'Ithaca 主题：手账外观、主题标记、数字用衬线、笔记样式类',
        'Ithaca theme: notebook look, theme marks, serif numbers, note CSS class',
      ),
    });
    fill(ithaca, place.ithaca);

    const advanced = containerEl.createEl('details', { cls: 'vs-settings-advanced' });
    advanced.createEl('summary', {
      text: tr(
        '高级：超时、并发、缓存、浏览器扩展、其他后端、连接码、cookies、请求字段名、调试日志',
        'Advanced: timeouts, parallelism, cache, browser extension, other backends, connection code, cookies, request field names, debug log',
      ),
    });
    // 段里剩下的设置（连同段标题）和段外的东西原样搬进高级；挪空了的段丢掉
    for (const child of Array.from(stage.children)) {
      const emptied =
        child.hasClass('vs-settings-section') &&
        Array.from(child.children).every((c) => c.hasClass('vs-settings-section-title'));
      if (!emptied) advanced.appendChild(child);
    }
    this.createApiSection(advanced);
    if (this.plugin.installer.supported()) this.createSetupGuideSection(advanced);
    this.createCookiesSection(advanced);
    this.createPlatformMatrixSection(advanced);
    this.createPayloadKeysSection(advanced);
    this.createAdvancedSection(advanced);

    this.renderFeedback(containerEl);

    this.stopGroupMarks?.();
    this.stopGroupMarks = watchSettingGroups(containerEl);
  }

  /** 页底：报告问题和功能建议，打开仓库的 issue 表单，只带三个版本号 */
  private renderFeedback(containerEl: HTMLElement) {
    const row = containerEl.createDiv({ cls: 'vs-settings-feedback' });
    const env = {
      pluginVersion: this.plugin.manifest.version,
      obsidianVersion: apiVersion,
      os: platformName(Platform),
    };
    const link = (text: string, kind: FeedbackKind) => {
      const button = row.createEl('button', {
        text,
        cls: 'vs-feedback-link',
        attr: { type: 'button' },
      });
      button.addEventListener('click', () => {
        window.open(feedbackUrl('Rexxall/obsidian-video-summary', kind, env));
      });
    };
    link(tr('报告问题', 'Report a problem'), 'bug');
    link(tr('功能建议', 'Suggest a feature'), 'feature');
  }

  /** 一段的标题 */
  private group(containerEl: HTMLElement, title: string) {
    const head = new Setting(containerEl).setName(title).setHeading();
    head.settingEl.addClass('vs-settings-group');
  }

  /** Whether the model and backend settings are open under the connection line. */
  private connectionOpen: boolean | null = null;

  /**
   * One line of where the connection stands, with the model and backend settings folded under it.
   * They start open while nothing works yet, and stay as the reader left them after that.
   */
  private renderConnection(containerEl: HTMLElement) {
    const { backend } = this.plugin;
    const section = containerEl.createDiv({ cls: `vs-settings-section ${CONNECTION_LINE_CLASS}` });
    const line = new Setting(section).setName(tr('连接', 'Connection'));
    const body = containerEl.createDiv({ cls: CONNECTION_BODY_CLASS });
    const ready = () => backend.monitor.snapshot().status === 'online' || this.plugin.liteReady();
    if (this.connectionOpen === null) this.connectionOpen = !ready();
    const paint = () => {
      const snapshot = backend.monitor.snapshot();
      // The settings page is English in a Japanese Obsidian: its status word is too.
      const word = tr(
        `后端${statusWord(snapshot, this.plugin.liteReady(), 'settings')}`,
        `Backend ${statusWord(snapshot, this.plugin.liteReady(), 'settings')}`,
      );
      const lite = this.plugin.settings.liteTierEnabled
        ? tr('轻量档开', 'light tier on')
        : tr('轻量档关', 'light tier off');
      // The status word already says the light tier is ready: do not say it twice.
      line.setDesc(/light tier|轻量档/.test(word) ? word : `${word} · ${lite}`);
    };
    paint();
    const off = backend.monitor.subscribe(() => {
      if (!line.settingEl.isConnected) {
        off();
        return;
      }
      paint();
    });
    let toggle: ButtonComponent | null = null;
    const show = () => {
      body.toggle(!!this.connectionOpen);
      toggle?.setButtonText(this.connectionOpen ? tr('收起', 'Hide') : tr('管理', 'Manage'));
    };
    line.addButton((button) => {
      toggle = button;
      button.onClick(() => {
        this.connectionOpen = !this.connectionOpen;
        show();
      });
    });
    show();
    this.openConnection = () => {
      if (this.connectionOpen) return;
      this.connectionOpen = true;
      show();
    };

    // 模型（两档共用，只填一把密钥就能用轻量档）在前，后端在后
    this.group(body, tr('模型', 'Model'));
    this.stopModelSection?.();
    this.stopModelSection = renderModelSettings(body, this.backendSettingsHost());
    this.group(body, tr('后端', 'Backend'));
    this.stopBackendSection?.();
    this.stopBackendSection = renderBackendSettings(body, this.backendSettingsHost());
    // 这台设备不能由插件安装后端时（Windows），连接码这条老路也放在这里
    if (!this.plugin.installer.supported()) this.createSetupGuideSection(body);
  }

  /**
   * Brings one setting into view and marks it for a moment: opens the fold it sits in, and for the
   * writing style opens its editor too. Used by the sample note and the menus in video notes.
   */
  reveal(name: string) {
    const host = this.host;
    if (!host) return;
    if (name === tr('写作风格', 'Writing style') && !this.styleOpen) {
      this.styleOpen = true;
      this.redraw();
    }
    const row = Array.from(host.querySelectorAll<HTMLElement>('.setting-item')).find(
      (el) => rowName(el) === name,
    );
    if (!row) return;
    openFoldsAround(row, host, () => this.openConnection());
    // An instant jump: smooth scrolling does not run in a settings window without focus; the flash shows where it landed.
    row.scrollIntoView({ block: 'center' });
    row.removeClass('vs-setting-flash');
    void row.offsetWidth;
    row.addClass('vs-setting-flash');
    window.setTimeout(() => row.removeClass('vs-setting-flash'), 1800);
  }

  /** Whether the writing style's text is open for editing. */
  private styleOpen = false;

  /** Unfolds the model and backend settings under the connection line (set when it is drawn). */
  private openConnection: () => void = () => undefined;

  /** 页头：标题 + 版本副行 + 后端状态（点一下测试连接） */
  private renderSettingsHeader(containerEl: HTMLElement) {
    const header = containerEl.createDiv({ cls: 'vs-settings-header' });

    const text = header.createDiv({ cls: 'vs-settings-heading' });
    text.createDiv({ text: tr('视频总结', 'Video summary'), cls: 'vs-settings-title' });
    text.createDiv({ text: `v${this.plugin.manifest.version}`, cls: 'vs-settings-sub' });

    // 和状态栏同一颗点、同一个词；点开是体检面板
    const pill = header.createEl('button', {
      cls: 'vs-settings-pill',
      attr: { type: 'button', 'aria-label': tr('打开后端体检', 'Open the backend check-up') },
    });
    const dot = pill.createSpan({ cls: 'vs-backend-dot' });
    const label = pill.createSpan();
    const { backend } = this.plugin;
    const paint = () => {
      const snapshot = backend.monitor.snapshot();
      dot.className = `vs-backend-dot ${statusClass(snapshot, this.plugin.liteReady())}`;
      const reason =
        snapshot.status === 'offline' && snapshot.diagnosis?.fault !== 'not-configured'
          ? faultReason(snapshot.diagnosis, backend.endpoint(), 'settings')
          : snapshot.status === 'starting'
            ? snapshot.settingsStep || snapshot.step || ''
            : '';
      // The settings page is English in a Japanese Obsidian: its status word is too.
      const word = tr(
        `后端${statusWord(snapshot, this.plugin.liteReady(), 'settings')}`,
        `Backend ${statusWord(snapshot, this.plugin.liteReady(), 'settings')}`,
      );
      label.setText(reason ? `${word} · ${reason}` : word);
    };
    paint();
    const off = backend.monitor.subscribe(() => {
      if (!pill.isConnected) {
        off();
        return;
      }
      paint();
    });
    pill.addEventListener('click', () => new BackendHealthModal(this.app, this.plugin).open());
  }

  /** 段内小节：一行小标题，不画卡片框 */
  private sectionCard(
    containerEl: HTMLElement,
    _icon: string,
    title: string,
    extraCls = '',
  ): { section: HTMLElement; titleRow: HTMLElement } {
    const section = containerEl.createDiv({
      cls: `vs-settings-section ${extraCls}`.trim(),
    });
    const titleRow = section.createDiv({ cls: 'vs-settings-section-title' });
    titleRow.createSpan({ text: title });
    return { section, titleRow };
  }

  /** 首次配置：粘贴连接码 → 检查 → 试运行。每一步出错都写明怎么修。 */
  private createSetupGuideSection(containerEl: HTMLElement) {
    const { section, titleRow } = this.sectionCard(
      containerEl,
      'shield-check',
      tr('首次配置', 'First-run setup'),
      'setup-guide-section',
    );
    titleRow.addClass('setup-guide-title-row');

    if (this.plugin.settings.setupGuideDismissed) {
      new Setting(section)
        .setName(tr('首次配置已完成', 'First-run setup done'))
        .setDesc(
          tr(
            '换了后端、连接出错或想重新检查时，再打开它。',
            'Open it again after changing the backend, when the connection fails, or to check again.',
          ),
        )
        .addButton((button) =>
          button.setButtonText(tr('重新打开', 'Open again')).onClick(async () => {
            this.plugin.settings.setupGuideDismissed = false;
            await this.plugin.saveSettings();
            this.redraw();
          }),
        );
      return;
    }

    const intro = section.createEl('p', { cls: 'setting-item-description' });
    intro.appendText(tr('还没有后端？看', 'No backend yet? See the '));
    intro.createEl('a', { text: tr('安装教程', 'install guide'), href: SETUP_GUIDE_URL });
    intro.appendText(tr('。', '.'));

    const results = section.createDiv({ cls: 'setup-check-list' });
    const runCheck = async (deep: boolean) => {
      results.empty();
      results.createDiv({
        text: deep
          ? tr(
              '完整检查中，会调用一次模型和语音转写，约 10–30 秒…',
              'Full check in progress; it calls the model and speech-to-text once, about 10–30 seconds…',
            )
          : tr('检查中…', 'Checking…'),
        cls: 'setup-check-progress',
      });
      const outcome = await this.plugin.api.checkBackend(deep);
      const steps = interpretSetupCheck({ ...outcome, deep });
      this.renderSetupSteps(results, steps);
      const model = reportedChatModel(outcome.report);
      if (model && model !== this.plugin.settings.aiModel) {
        this.plugin.settings.aiModel = model;
        this.plugin.api.setAiModel(model);
        await this.plugin.saveSettings();
      }
    };

    let codeInput: HTMLInputElement | null = null;
    const applyCode = async (raw: string) => {
      const code = parseConnectionCode(raw, DEFAULT_N8N_WEBHOOK_URL);
      if (!code) {
        new Notice(
          tr(
            '这不是连接码。请粘贴启动脚本最后显示的那一整行。',
            'That is not a connection code. Paste the whole last line the start script printed.',
          ),
          8000,
        );
        return;
      }
      await this.applyConnectionCode(code);
      if (codeInput) codeInput.value = '';
      new Notice(tr('连接码已保存，正在检查…', 'Connection code saved; checking…'));
      await runCheck(false);
    };

    new Setting(section)
      .setName(tr('① 连接码', '① Connection code'))
      .setDesc(
        tr(
          '启动脚本的最后一行，已复制到剪贴板。连接码相当于口令，不要发给别人。',
          'The last line of the start script, already on your clipboard. It works like a password; keep it to yourself.',
        ),
      )
      .addText((text) => {
        codeInput = text.inputEl;
        text.inputEl.type = 'password';
        text.setPlaceholder(
          tr('粘贴启动脚本给的连接码', 'Paste the connection code from the start script'),
        );
        text.inputEl.addEventListener('keydown', (event) => {
          if (event.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter') fire(() => applyCode(text.getValue()))();
        });
      })
      .addButton((button) =>
        button
          .setButtonText(tr('从剪贴板粘贴', 'Paste from clipboard'))
          .setCta()
          .onClick(async () => {
            let clip = '';
            try {
              clip = await navigator.clipboard.readText();
            } catch {
              new Notice(
                tr(
                  '读不到剪贴板，请手动粘贴到输入框后按回车。',
                  'Cannot read the clipboard; paste into the box and press Enter.',
                ),
              );
              return;
            }
            await applyCode(clip);
          }),
      );

    new Setting(section)
      .setName(tr('② 检查', '② Check'))
      .setDesc(
        tr(
          '快速检查只看后端和连接码；完整检查还会确认模型和语音转写的密钥真的能用。',
          'The quick check covers the backend and the connection code; the full check also confirms the model and speech-to-text keys work.',
        ),
      )
      .addButton((button) =>
        button.setButtonText(tr('快速检查', 'Quick check')).onClick(async () => {
          button.setDisabled(true);
          await runCheck(false);
          button.setDisabled(false);
        }),
      )
      .addButton((button) =>
        button
          .setButtonText(tr('完整检查', 'Full check'))
          .setCta()
          .onClick(async () => {
            button.setDisabled(true);
            await runCheck(true);
            button.setDisabled(false);
          }),
      );
    section.appendChild(results);

    const trialResult = section.createDiv({ cls: 'setup-diagnostic-result' });
    new Setting(section)
      .setName(tr('③ 试运行', '③ Trial run'))
      .setDesc(
        tr(
          '用一段内置的短文稿生成一次总结，确认整条流程能跑通。会消耗极少量模型额度。',
          'Summarises a short built-in text to confirm the whole chain works. Uses a tiny amount of model credit.',
        ),
      )
      .addButton((button) =>
        button.setButtonText(tr('试运行', 'Trial run')).onClick(async () => {
          button.setDisabled(true);
          trialResult.empty();
          trialResult.removeClass('is-success', 'is-error');
          trialResult.createEl('p', { text: tr('正在生成总结…', 'Generating a summary…') });
          const result = await this.plugin.api.trialRun(
            setupTrialTranscript(),
            this.plugin.settings.defaultLanguage,
          );
          trialResult.empty();
          trialResult.addClass(result.ok ? 'is-success' : 'is-error');
          trialResult.createEl('strong', {
            text: result.ok
              ? tr(
                  `跑通了，用时 ${(result.durationMs / 1000).toFixed(1)} 秒`,
                  `It works, ${(result.durationMs / 1000).toFixed(1)} s`,
                )
              : tr('没有跑通', 'It did not work'),
          });
          trialResult.createEl('p', { text: result.message });
          button.setDisabled(false);
        }),
      );
    section.appendChild(trialResult);

    this.createBilibiliLoginStep(section);

    const cookies = section.createEl('details', { cls: 'setup-cookie-paste' });
    cookies.createEl('summary', {
      text: tr('不方便扫码？粘贴 cookies.txt', 'Cannot scan? Paste a cookies.txt'),
    });
    cookies.createEl('p', {
      text: tr(
        '也可以用视频总结浏览器扩展的“同步 B 站登录”，或用任意“导出 cookies.txt”扩展在 bilibili.com 导出，把全文粘贴到这里。内容只发给你自己的后端。',
        'You can also use the Video Summary browser extension\'s "Sync Bilibili login", or export bilibili.com with any "export cookies.txt" extension and paste the whole file here. It goes only to your own backend.',
      ),
      cls: 'setting-item-description',
    });
    const cookieText = cookies.createEl('textarea', {
      cls: 'setup-cookie-text',
      attr: {
        rows: '4',
        placeholder: tr('粘贴 cookies.txt 的全文', 'Paste the whole cookies.txt'),
        spellcheck: 'false',
      },
    });
    const cookieStatus = cookies.createEl('p', { cls: 'setting-item-description' });
    this.buttonRow(cookies, (button) =>
      button.setButtonText(tr('保存到后端', 'Save to backend')).onClick(async () => {
        button.setDisabled(true);
        const result = await this.plugin.api.uploadCookies('bilibili', cookieText.value);
        cookieStatus.setText(result.message);
        if (result.ok) cookieText.value = '';
        button.setDisabled(false);
      }),
    );

    this.buttonRow(section, (button) =>
      button.setButtonText(tr('完成，收起', 'Done, collapse')).onClick(async () => {
        this.plugin.settings.setupGuideDismissed = true;
        await this.plugin.saveSettings();
        this.redraw();
      }),
    );
  }

  /** ④ 扫码登录 B 站：登录 cookie 直接交给自己的后端，插件不保存。 */
  private createBilibiliLoginStep(section: HTMLElement, title?: string) {
    const panel = section.createDiv({ cls: 'setup-qr' });
    const status = section.createEl('p', { cls: 'setting-item-description' });
    let polling = 0;
    this.stopLoginPolling?.();
    const stop = () => {
      if (polling) window.clearInterval(polling);
      polling = 0;
    };
    this.stopLoginPolling = stop;

    new Setting(section)
      .setName(title ?? tr('④ 哔哩哔哩登录（可选）', '④ Bilibili login (optional)'))
      .setDesc(
        tr(
          '用哔哩哔哩手机客户端扫码登录后，能拿到它的字幕和 AI 字幕，不用再转写。登录信息只交给你自己的后端，插件不保存。',
          'Scan with the Bilibili phone app to log in; the backend can then use Bilibili subtitles and AI subtitles instead of transcribing. The login goes only to your own backend; the plugin does not keep it.',
        ),
      )
      .addButton((button) =>
        button.setButtonText(tr('扫码登录', 'Scan to log in')).onClick(async () => {
          stop();
          panel.empty();
          status.setText(tr('正在向哔哩哔哩要二维码…', 'Asking Bilibili for a QR code…'));
          let ticket: QrLoginTicket;
          try {
            ticket = await startQrLogin();
          } catch (error) {
            status.setText(
              tr(
                `拿不到二维码：${this.plugin.formatErrorForNotice(error)}`,
                `Could not get a QR code: ${this.plugin.formatErrorForNotice(error)}`,
              ),
            );
            return;
          }
          drawQrCode(panel, ticket.url);
          status.setText(
            tr(
              '用哔哩哔哩手机客户端扫一扫，并在手机上确认登录。',
              'Scan with the Bilibili phone app and confirm the login on your phone.',
            ),
          );
          const started = Date.now();
          let busy = false;
          polling = window.setInterval(() => {
            if (busy) return;
            if (Date.now() - started > 180_000) {
              stop();
              panel.empty();
              status.setText(
                tr(
                  '二维码过期了，再点一次“扫码登录”。',
                  'The QR code expired; press "Scan to log in" again.',
                ),
              );
              return;
            }
            busy = true;
            fire(async () => {
              try {
                await tick();
              } finally {
                busy = false;
              }
            })();
          }, 2000);
          const tick = async () => {
            const result = await pollQrLogin(ticket.key);
            if (result.state === 'scanned')
              status.setText(tr('已扫码，请在手机上点确认。', 'Scanned; confirm on your phone.'));
            if (result.state === 'expired' || result.state === 'error') {
              stop();
              panel.empty();
              status.setText(
                result.state === 'expired'
                  ? tr(
                      '二维码过期了，再点一次“扫码登录”。',
                      'The QR code expired; press "Scan to log in" again.',
                    )
                  : tr(`登录没有完成：${result.message}`, `Login not completed: ${result.message}`),
              );
            }
            if (result.state === 'done') {
              stop();
              panel.empty();
              status.setText(tr('已登录，正在交给后端…', 'Logged in; handing it to the backend…'));
              const saved = await this.plugin.api.uploadCookies('bilibili', result.cookies);
              status.setText(
                saved.ok
                  ? tr(
                      `B 站登录已交给后端。${saved.message}`,
                      `Bilibili login handed to the backend. ${saved.message}`,
                    )
                  : saved.message,
              );
            }
          };
          this.plugin.register(stop);
        }),
      );
    section.appendChild(panel);
    section.appendChild(status);
  }

  private renderSetupSteps(container: HTMLElement, steps: SetupStep[]) {
    container.empty();
    const icons: Record<SetupStep['state'], string> = {
      ready: '✓',
      warning: '!',
      missing: '✗',
      pending: '·',
    };
    for (const item of steps) {
      const row = container.createDiv({ cls: `setup-check-item is-${item.state}` });
      row.createSpan({ text: icons[item.state], cls: 'setup-check-icon' });
      const body = row.createDiv({ cls: 'setup-check-text' });
      body.createEl('strong', { text: item.label });
      body.createSpan({ text: item.detail });
      if (item.fix && item.state !== 'ready') {
        body.createSpan({
          text: tr(`怎么办：${item.fix}`, `What to do: ${item.fix}`),
          cls: 'setup-check-fix',
        });
      }
    }
  }

  private async applyConnectionCode(code: ConnectionCode) {
    await this.plugin.applyConnection(code);
  }

  private renderConnectionResult(containerEl: HTMLElement, result: ConnectionTestResult) {
    containerEl.empty();
    containerEl.removeClass('is-success');
    containerEl.removeClass('is-error');
    containerEl.addClass(result.success ? 'is-success' : 'is-error');

    containerEl.createEl('strong', {
      text: result.success
        ? tr('连接诊断通过', 'Connection check passed')
        : tr('连接诊断失败', 'Connection check failed'),
    });

    const details = [
      result.durationMs !== undefined
        ? tr(`耗时 ${result.durationMs}ms`, `Took ${result.durationMs}ms`)
        : '',
      result.status ? `HTTP ${result.status}` : '',
      result.error || '',
    ]
      .filter(Boolean)
      .join(' | ');

    if (details) {
      containerEl.createEl('p', { text: details });
    }

    if (result.hint) {
      containerEl.createEl('p', { text: tr(`建议: ${result.hint}`, `Suggestion: ${result.hint}`) });
    }

    if (result.workflow) {
      const workflow = result.workflow;
      const workflowLines = [
        workflow.name ? tr(`名称: ${workflow.name}`, `Name: ${workflow.name}`) : '',
        workflow.version ? tr(`版本: ${workflow.version}`, `Version: ${workflow.version}`) : '',
        workflow.variant ? tr(`类型: ${workflow.variant}`, `Variant: ${workflow.variant}`) : '',
        workflow.webhookPath ? `Path: ${workflow.webhookPath}` : '',
        workflow.models?.length
          ? tr(
              `模型标签: ${workflow.models.join(', ')}`,
              `Model tags: ${workflow.models.join(', ')}`,
            )
          : '',
        workflow.requiredTools?.length
          ? tr(
              `依赖工具: ${workflow.requiredTools.join(', ')}`,
              `Required tools: ${workflow.requiredTools.join(', ')}`,
            )
          : '',
      ].filter(Boolean);
      if (workflowLines.length > 0) {
        containerEl.createEl('pre', { text: workflowLines.join('\n') });
      }
    }

    if (result.warnings && result.warnings.length > 0) {
      const warningList = containerEl.createEl('ul', { cls: 'setup-warning-list' });
      result.warnings.forEach((warning) => warningList.createEl('li', { text: warning }));
    }

    if (result.bodySnippet) {
      containerEl.createEl('pre', { text: result.bodySnippet });
    }
  }

  private createPlatformMatrixSection(containerEl: HTMLElement) {
    const { section } = this.sectionCard(
      containerEl,
      'layout-grid',
      tr('各平台说明', 'Platforms'),
      'platform-matrix-section',
    );
    const list = section.createDiv({ cls: 'platform-matrix-list' });
    platformCapabilities().forEach((item) => {
      const row = list.createDiv({ cls: `platform-matrix-row is-${item.status}` });
      row.createEl('strong', { text: item.platform });
      row.createSpan({ text: item.requirements, cls: 'platform-matrix-need' });
      row.createSpan({
        text: this.getPlatformStatusLabel(item.status),
        cls: 'platform-status-label',
      });
    });
  }

  private getPlatformStatusLabel(status: PlatformCapability['status']) {
    switch (status) {
      case 'recommended':
        return tr('推荐', 'Recommended');
      case 'supported':
        return tr('可用', 'Works');
      case 'limited':
        return tr('受限', 'Limited');
      default:
        return tr('本地', 'Local');
    }
  }

  /**
   * Cookies 管理：定位后端文件夹的 cookies 目录，一键打开 + 检测各平台 cookies 文件状态。
   * 解决 Bilibili HTTP 412 / 抖音小红书下载失败时"cookies 到底放没放、过没过期"的排查痛点。
   */
  private createExtensionBridgeSection(containerEl: HTMLElement) {
    const plugin = this.plugin;
    const restart = async () => {
      await plugin.saveSettings();
      await plugin.startExtensionBridge();
      // Listening starts a moment later; redraw once it has.
      window.setTimeout(() => this.display(), 200);
    };
    const state = plugin.bridge?.state ?? 'off';
    const stateText =
      state === 'listening'
        ? tr(
            `正在接收 · 端口 ${plugin.settings.extensionBridgePort}`,
            `Receiving · port ${plugin.settings.extensionBridgePort}`,
          )
        : state === 'port-in-use'
          ? tr('端口被占用，换一个端口再试', 'The port is in use; choose another one')
          : state === 'unavailable'
            ? tr('这台设备不能接收', 'Not available on this device')
            : tr('已关闭', 'Off');

    new Setting(containerEl)
      .setName(tr('后台接收，不切到 Obsidian', 'Receive in the background'))
      .setDesc(stateText)
      .addToggle((toggle) =>
        toggle.setValue(plugin.settings.extensionBridgeEnabled === true).onChange(async (value) => {
          plugin.settings.extensionBridgeEnabled = value;
          await restart();
        }),
      );

    if (plugin.settings.extensionBridgeEnabled !== true) return;
    const code = bridgePairingCode(
      plugin.settings.extensionBridgePort,
      plugin.settings.extensionBridgeToken,
    );
    const codeSetting = new Setting(containerEl)
      .setName(tr('配对码', 'Pairing code'))
      .setDesc(
        tr(
          '粘贴到扩展的“设置 → Obsidian 配对码”。',
          'Paste it into the extension under Settings → Obsidian pairing code.',
        ),
      );
    // Shown shortened: the secret stays off screen and out of screenshots; Copy takes the whole code.
    const shown = `${code.slice(0, 16)}…${code.slice(-4)}`;
    codeSetting.controlEl.createEl('code', { text: shown, cls: 'vs-bridge-code' });
    codeSetting
      .addButton((button) =>
        button.setButtonText(tr('复制', 'Copy')).onClick(async () => {
          await navigator.clipboard.writeText(code);
          new Notice(tr('已复制配对码', 'Pairing code copied'));
        }),
      )
      .addExtraButton((button) =>
        button
          .setIcon('refresh-cw')
          .setTooltip(
            tr('换一个配对码；旧的立即失效', 'New pairing code; the old one stops working'),
          )
          .onClick(async () => {
            plugin.settings.extensionBridgeToken = newBridgeToken();
            await restart();
          }),
      );

    new Setting(containerEl).setName(tr('端口', 'Port')).addText((text) => {
      text.inputEl.type = 'number';
      text.setValue(String(plugin.settings.extensionBridgePort));
      text.inputEl.addEventListener('change', async () => {
        const port = Number(text.getValue());
        if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
        plugin.settings.extensionBridgePort = port;
        await restart();
      });
    });
  }

  private createCookiesSection(containerEl: HTMLElement) {
    const { section } = this.sectionCard(containerEl, 'cookie', tr('Cookies 管理', 'Cookies'));
    section.createEl('p', {
      text: tr(
        '受限平台（哔哩哔哩、抖音、抖音国际版、小红书）经常需要浏览器导出的 cookies。目录是后端文件夹里的 cookies；文件名如 bilibili_cookies.txt。',
        'Restricted platforms (Bilibili, Douyin, TikTok, Xiaohongshu) often need cookies exported from your browser. They go in the cookies folder inside the backend folder, named like bilibili_cookies.txt.',
      ),
      cls: 'setting-item-description',
    });

    const resultBox = section.createDiv({ cls: 'setup-diagnostic-result' });

    new Setting(section)
      .setName(tr('后端文件夹', 'Backend folder'))
      .setDesc(
        tr(
          '有 compose.yaml 的那个文件夹。“启动后端”找不到现成的容器时，在这里运行 docker compose up。',
          'The folder with compose.yaml. When Start backend finds no existing container, it runs docker compose up here.',
        ),
      )
      .addText((text) =>
        text
          .setPlaceholder('/path/to/video-summary-backend')
          .setValue(this.plugin.settings.backendDirPath || '')
          .onChange(async (value) => {
            this.plugin.settings.backendDirPath = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(section)
      .setName(tr('后端镜像', 'Backend image'))
      .setDesc(
        tr(
          '留空用官方镜像。下载不动时可以填镜像站上的同一个镜像，下次安装或更新时生效。',
          'Leave empty for the official image. When the download does not work, enter the same image on a mirror; it applies at the next install or update.',
        ),
      )
      .addText((text) =>
        text
          .setPlaceholder(`ghcr.io/rexxall/video-summary-backend:${this.plugin.manifest.version}`)
          .setValue(this.plugin.settings.backendImage || '')
          .onChange(async (value) => {
            this.plugin.settings.backendImage = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(section)
      .setName(tr('Cookies 目录', 'Cookies folder'))
      .addText((text) =>
        text
          .setPlaceholder('/path/to/video-summary-backend/cookies')
          .setValue(this.plugin.settings.cookiesDirPath || '')
          .onChange(async (value) => {
            this.plugin.settings.cookiesDirPath = value.trim();
            await this.plugin.saveSettings();
          }),
      )
      .addButton((button) =>
        button.setButtonText(tr('打开目录', 'Open folder')).onClick(() => {
          const dir = (this.plugin.settings.cookiesDirPath || '').trim();
          if (!dir) {
            new Notice(tr('请先填写 cookies 目录路径', 'Fill in the cookies folder first'));
            return;
          }
          try {
            if (!openPathInSystem(dir)) {
              new Notice(
                tr(
                  '当前环境不支持打开系统目录（仅桌面端可用）',
                  'Opening system folders is not available here (desktop only)',
                ),
              );
            }
          } catch (error) {
            new Notice(
              tr(
                `打开目录失败: ${(error as Error).message}`,
                `Could not open the folder: ${(error as Error).message}`,
              ),
            );
          }
        }),
      )
      .addButton((button) =>
        button
          .setButtonText(tr('检测 cookies', 'Check cookies'))
          .setCta()
          .onClick(() => {
            this.renderCookiesCheckResult(resultBox);
          }),
      );
  }

  /** 扫描 cookies 目录，列出 *_cookies.txt 的存在性与新鲜度 */
  private renderCookiesCheckResult(containerEl: HTMLElement) {
    containerEl.empty();
    containerEl.removeClass('is-success');
    containerEl.removeClass('is-error');

    const dir = (this.plugin.settings.cookiesDirPath || '').trim();
    if (!dir) {
      containerEl.addClass('is-error');
      containerEl.createEl('p', {
        text: tr('请先填写 cookies 目录路径。', 'Fill in the cookies folder first.'),
      });
      return;
    }

    let fs: DesktopFs | undefined;
    let pathModule: DesktopPath | undefined;
    try {
      fs = desktopRequire('fs') as DesktopFs | undefined;
      pathModule = desktopRequire('path') as DesktopPath | undefined;
    } catch {
      // fallthrough
    }
    if (!fs || !pathModule) {
      containerEl.addClass('is-error');
      containerEl.createEl('p', {
        text: tr(
          '当前环境不支持文件系统访问（仅桌面端可用）。',
          'File system access is not available here (desktop only).',
        ),
      });
      return;
    }

    try {
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        containerEl.addClass('is-error');
        containerEl.createEl('strong', { text: tr('目录不存在', 'Folder not found') });
        containerEl.createEl('p', { text: tr(`找不到目录: ${dir}`, `Folder not found: ${dir}`) });
        return;
      }

      const STALE_DAYS = 30;
      const files: string[] = fs
        .readdirSync(dir)
        .filter((name: string) => /_cookies\.txt$/i.test(name) || /^cookies\.txt$/i.test(name));

      if (files.length === 0) {
        containerEl.addClass('is-error');
        containerEl.createEl('strong', {
          text: tr('没有找到任何 cookies 文件', 'No cookies files found'),
        });
        containerEl.createEl('p', {
          text: tr(
            `目录里没有 *_cookies.txt。Bilibili 需要 bilibili_cookies.txt；用浏览器扩展（如 Get cookies.txt LOCALLY）导出后放进来即可。`,
            `No *_cookies.txt in the folder. Bilibili needs bilibili_cookies.txt; export it with a browser extension (such as Get cookies.txt LOCALLY) and put it here.`,
          ),
        });
        return;
      }

      containerEl.addClass('is-success');
      containerEl.createEl('strong', {
        text: tr(`找到 ${files.length} 个 cookies 文件`, `Found ${files.length} cookies files`),
      });

      const now = Date.now();
      const list = containerEl.createEl('ul', { cls: 'setup-warning-list' });
      let hasStale = false;
      files.forEach((name: string) => {
        try {
          const stat = fs.statSync(pathModule.join(dir, name));
          const ageDays = Math.floor((now - stat.mtimeMs) / (24 * 60 * 60 * 1000));
          const sizeKb = Math.max(1, Math.round(stat.size / 1024));
          const stale = ageDays > STALE_DAYS;
          if (stale) hasStale = true;
          list.createEl('li', {
            text: tr(
              `${stale ? '⚠️ ' : ''}${name} — ${sizeKb}KB，更新于 ${ageDays} 天前${stale ? `（超过 ${STALE_DAYS} 天，可能已失效）` : ''}`,
              `${stale ? '⚠️ ' : ''}${name} — ${sizeKb} KB, updated ${ageDays} days ago${stale ? ` (over ${STALE_DAYS} days, may have expired)` : ''}`,
            ),
          });
        } catch {
          list.createEl('li', {
            text: tr(`${name} — 无法读取文件信息`, `${name} — cannot read file info`),
          });
        }
      });

      if (!files.some((name: string) => /^bilibili_/i.test(name))) {
        containerEl.createEl('p', {
          text: tr(
            '提示：未发现 bilibili_cookies.txt，哔哩哔哩返回 HTTP 412 时需要它。',
            'Tip: no bilibili_cookies.txt; Bilibili needs it when it returns HTTP 412.',
          ),
        });
      }
      if (hasStale) {
        containerEl.createEl('p', {
          text: tr(
            '有文件较旧。平台 cookies 通常几周内失效，下载失败时优先重新导出。',
            'Some files are old. Platform cookies usually expire within weeks; export again if downloads fail.',
          ),
        });
      }
    } catch (error) {
      containerEl.addClass('is-error');
      containerEl.createEl('p', {
        text: tr(
          `检测失败: ${(error as Error).message}`,
          `Check failed: ${(error as Error).message}`,
        ),
      });
    }
  }

  private createApiSection(containerEl: HTMLElement) {
    const { section } = this.sectionCard(containerEl, 'link', tr('处理服务', 'Backend'));

    const webhookSetting = new Setting(section).setName(
      tr('默认 webhook（n8n 或兼容服务）', 'Default webhook (n8n or compatible)'),
    );

    let webhookDropdown: DropdownComponent | null = null;

    webhookSetting.addDropdown((dropdown) => {
      webhookDropdown = dropdown;
      dropdown.onChange(async (value) => {
        await this.plugin.setActiveWebhook(value);
        refreshDropdownOptions();
      });
    });

    const refreshDropdownOptions = () => {
      if (!webhookDropdown) return;
      webhookDropdown.selectEl.empty();
      this.plugin.settings.webhookProfiles.forEach((profile) => {
        const option = createEl('option');
        option.value = profile.id;
        option.textContent = profile.name || profile.url || tr('未命名 Webhook', 'Unnamed webhook');
        webhookDropdown!.selectEl.appendChild(option);
      });
      if (this.plugin.settings.activeWebhookId) {
        try {
          webhookDropdown.setValue(this.plugin.settings.activeWebhookId);
        } catch {
          // ignore invalid value errors
        }
      }
    };

    refreshDropdownOptions();

    const workflowDiagnosticResult = section.createDiv({ cls: 'setup-diagnostic-result' });

    webhookSetting.addButton((button) =>
      button.setButtonText(tr('测试当前后端', 'Test the current backend')).onClick(async () => {
        button.setDisabled(true);
        button.setButtonText(tr('测试中...', 'Testing...'));
        try {
          const res = await this.plugin.api.testConnection();
          const label = tr('兼容 n8n 的 webhook', 'n8n-compatible webhook');
          if (res.success) {
            new Notice(
              tr(
                `${label} 连接成功（${res.durationMs}ms）`,
                `${label} connected (${res.durationMs} ms)`,
              ),
              3000,
            );
          } else {
            const hint = res.hint ? tr(`\n建议: ${res.hint}`, `\nSuggestion: ${res.hint}`) : '';
            new Notice(
              tr(
                `${label} 连接失败: ${res.error || '未知错误'}${hint}`,
                `${label} connection failed: ${res.error || 'unknown error'}${hint}`,
              ),
              8000,
            );
          }
          this.renderConnectionResult(workflowDiagnosticResult, res);
        } catch (error) {
          this.renderConnectionResult(workflowDiagnosticResult, {
            success: false,
            error: this.plugin.formatErrorForNotice(error),
          });
        } finally {
          button.setDisabled(false);
          button.setButtonText(tr('测试当前后端', 'Test the current backend'));
        }
      }),
    );

    const profilesContainer = section.createDiv({ cls: 'webhook-profiles-container' });

    const renderProfiles = () => {
      profilesContainer.empty();

      if (this.plugin.settings.webhookProfiles.length === 0) {
        profilesContainer.createEl('p', {
          text: tr('尚未配置任何 webhook。', 'No webhook configured yet.'),
          cls: 'setting-item-description',
        });
        return;
      }

      this.plugin.settings.webhookProfiles.forEach((profile) => {
        const row = profilesContainer.createDiv({ cls: 'webhook-profile-row' });

        const nameInput = row.createEl('input', {
          type: 'text',
          value: profile.name || '',
          cls: 'webhook-name-input',
          attr: { placeholder: tr('Webhook 名称', 'Webhook name') },
        });
        nameInput.oninput = async () => {
          profile.name = nameInput.value;
          await this.plugin.saveSettings();
          refreshDropdownOptions();
        };

        const urlInput = row.createEl('input', {
          type: 'text',
          value: profile.url || '',
          cls: 'webhook-url-input',
          attr: { placeholder: tr('Webhook 地址', 'Webhook address') },
        });
        // On change, not on every letter: a half-typed address is some other server.
        urlInput.onchange = async () => {
          await this.plugin.changeWebhookAddress(profile, urlInput.value);
          secretInput.value = profile.secret;
          refreshDropdownOptions();
        };

        const headerInput = row.createEl('input', {
          type: 'text',
          value: profile.headerName || DEFAULT_WEBHOOK_AUTH_HEADER,
          cls: 'webhook-auth-header-input',
          attr: {
            placeholder: DEFAULT_WEBHOOK_AUTH_HEADER,
            'aria-label': tr('Webhook 鉴权请求头名称', 'Webhook auth header name'),
            title: tr(
              '附带工作流必填：须与 n8n Header Auth 的 Header 名称一致',
              'Required by the bundled workflow: must match the n8n Header Auth header name',
            ),
          },
        });
        headerInput.oninput = async () => {
          profile.headerName = headerInput.value.trim() || DEFAULT_WEBHOOK_AUTH_HEADER;
          if (profile.id === this.plugin.settings.activeWebhookId) {
            this.plugin.reinitializeApi(profile.url);
          }
          await this.plugin.saveSettings();
        };

        const secretInput = row.createEl('input', {
          type: 'password',
          value: profile.secret || '',
          cls: 'webhook-auth-secret-input',
          attr: {
            placeholder: this.plugin.webhookSecretMissing(profile)
              ? tr('这台设备还没有 Secret，请填一次', 'Not on this device yet: enter it once')
              : tr(
                  '鉴权 Secret（附带工作流必填）',
                  'Auth secret (required by the bundled workflow)',
                ),
            'aria-label': tr('Webhook 鉴权密钥', 'Webhook auth secret'),
            title: tr(
              '附带工作流必填；只有另行部署的兼容旧端点才可留空（留空时不发送鉴权 Header）',
              'Required by the bundled workflow; only an older compatible endpoint you deployed yourself may leave it empty (then no auth header is sent)',
            ),
            autocomplete: 'off',
            spellcheck: 'false',
          },
        });
        secretInput.oninput = async () => {
          profile.secret = secretInput.value;
          delete profile.secretServer;
          if (profile.id === this.plugin.settings.activeWebhookId) {
            this.plugin.reinitializeApi(profile.url);
          }
          await this.plugin.saveSettings();
        };

        const actions = row.createDiv({ cls: 'webhook-profile-actions' });

        const isActive = profile.id === this.plugin.settings.activeWebhookId;
        const defaultBtn = actions.createEl('button', {
          text: isActive ? tr('默认', 'Default') : tr('设为默认', 'Make default'),
          cls: 'action-btn secondary webhook-default-btn',
        });
        defaultBtn.onclick = async () => {
          await this.plugin.setActiveWebhook(profile.id);
          refreshDropdownOptions();
          renderProfiles();
        };

        const deleteBtn = actions.createEl('button', {
          text: tr('删除', 'Delete'),
          cls: 'btn-text-only webhook-delete-btn',
        });
        deleteBtn.onclick = async () => {
          if (this.plugin.settings.webhookProfiles.length <= 1) {
            new Notice(tr('至少需要保留一个 webhook', 'Keep at least one webhook'));
            return;
          }

          this.plugin.settings.webhookProfiles = this.plugin.settings.webhookProfiles.filter(
            (p) => p.id !== profile.id,
          );
          this.plugin.forgetWebhookSecret(profile);

          if (this.plugin.settings.activeWebhookId === profile.id) {
            const fallback = this.plugin.settings.webhookProfiles[0];
            await this.plugin.setActiveWebhook(fallback.id, { silent: true });
          } else {
            await this.plugin.saveSettings();
          }

          refreshDropdownOptions();
          renderProfiles();
        };
      });
    };

    renderProfiles();

    this.buttonRow(section, (button) =>
      button
        .setButtonText(tr('添加 webhook', 'Add webhook'))
        .setCta()
        .onClick(async () => {
          const newProfile: WebhookProfile = {
            id: `webhook-${Date.now()}`,
            name: `Webhook ${this.plugin.settings.webhookProfiles.length + 1}`,
            url: '',
            headerName: DEFAULT_WEBHOOK_AUTH_HEADER,
            secret: '',
          };
          this.plugin.settings.webhookProfiles.push(newProfile);
          await this.plugin.saveSettings();
          refreshDropdownOptions();
          renderProfiles();
        }),
    );
  }

  private createBasicSection(containerEl: HTMLElement) {
    const { section } = this.sectionCard(
      containerEl,
      'sliders-horizontal',
      tr('默认处理方式', 'Default processing'),
    );

    new Setting(section)
      .setName(tr('默认理解深度', 'Default depth'))
      .setDesc(
        tr(
          '极速只读字幕；证据模式保留时间轴，笔记里的要点能跳回原话。',
          'Quick reads subtitles only; evidence keeps the timeline so key points link back to the quote.',
        ),
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption('quick', tr('极速', 'Quick'))
          .addOption('evidence', tr('证据', 'Evidence'))
          .setValue(this.plugin.settings.defaultProcessingDepth)
          .onChange(async (value) => {
            const depth = value as ProcessingDepth;
            this.plugin.settings.defaultProcessingDepth = depth;
            this.plugin.api.setAnalysisDefaults({ processingDepth: depth });
            await this.plugin.saveSettings();
          }),
      );

    // Shown only where agy or Codex and a backend on this computer can run it, or once it is on. Built
    // in place and hidden, so the row stays inside its group while the check runs.
    const visualSetting = new Setting(section)
      .setName(tr('读画面', 'Read the screen'))
      .addDropdown((dropdown) =>
        dropdown
          .addOption('off', tr('关', 'Off'))
          .addOption('lessons', tr('教程和课程', 'Tutorials and courses'))
          .addOption('always', tr('每个视频', 'Every video'))
          .setValue(this.plugin.settings.visualReader)
          .onChange(async (value) => {
            this.plugin.settings.visualReader = value as VisualReaderMode;
            await this.plugin.saveSettings();
            showVisualState();
          }),
      );
    const visualEngineSetting = new Setting(section)
      .setName(tr('用什么看画面', 'Read the screen with'))
      .addDropdown((dropdown) =>
        dropdown
          .addOption('agy', tr('agy（Gemini）', 'agy (Gemini)'))
          .addOption('codex', tr('Codex（Astra）', 'Codex (Astra)'))
          .addOption('agy-codex', tr('agy，失败时改用 Codex', 'agy, then Codex if it fails'))
          .setValue(visualEngine(this.plugin.settings.visualEngine))
          .onChange(async (value) => {
            this.plugin.settings.visualEngine = visualEngine(value);
            await this.plugin.saveSettings();
            showVisualState();
          }),
      );
    const screenLabels = {
      row: tr('收成一行，点开再看', 'One line; opens on a click'),
      film: tr('胶片格，点开再看', 'Film frames; open on a click'),
      open: tr('直接展开', 'Open'),
    };
    const screenBlocksSetting = new Setting(section)
      .setName(tr('笔记里的画面', 'Frames in the note'))
      .addDropdown((dropdown) => {
        for (const mode of SCREEN_BLOCK_MODES) dropdown.addOption(mode, screenLabels[mode]);
        dropdown
          .setValue(screenBlockMode(this.plugin.settings.screenBlocks))
          .onChange(async (value) => {
            this.plugin.settings.screenBlocks = screenBlockMode(value);
            this.plugin.applyScreenBlockStyle();
            await this.plugin.saveSettings();
            // Cards already on screen were folded or opened when drawn; draw them again in the new layout.
            for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
              if (leaf.view instanceof MarkdownView) leaf.view.previewMode.rerender(true);
            }
          });
      });
    screenBlocksSetting.settingEl.hide();
    visualSetting.settingEl.hide();
    visualEngineSetting.settingEl.hide();
    const engineNotes = {
      agy: tr(
        '画面发给 Google Gemini，用你自己的 Gemini 额度，9 分钟的视频不到 1 分钟看完。',
        'The picture goes to Google Gemini on your own quota; a 9-minute video is watched in under a minute.',
      ),
      codex: tr(
        '画面发给 OpenAI，用你自己的 Codex 额度。看得更细，界面上的数字和设置挑得更多；9 分钟的视频要看约 3 分钟。',
        'The picture goes to OpenAI on your own Codex quota. It notices more, such as numbers and settings on screen; a 9-minute video takes about 3 minutes to watch.',
      ),
      'agy-codex': tr(
        '先用 agy；它看不了时，再把画面发给 OpenAI，用你自己的 Codex 额度。',
        'agy goes first; when it fails, the picture goes to OpenAI on your own Codex quota.',
      ),
    };
    const showVisualState = () => {
      const { visualReader: mode } = this.plugin.settings;
      const engine = visualEngine(this.plugin.settings.visualEngine);
      // While it is off, either program is reason enough to offer it.
      void this.plugin.visualReader.missing(mode === 'off').then((missing) => {
        const state = visualSettingState(mode, missing);
        if (state === 'hide') return;
        visualSetting.setDesc(
          state === 'warn'
            ? tr(
                `这台电脑现在读不了画面：${missing ?? ''}。开着的话，每个视频会先试一次再只用文稿写。`,
                `This computer can't read the screen now: ${missing ?? ''}. While it is on, each video tries once, then is written from the speech only.`,
              )
            : tr(
                '先看一遍 720p 画面，再把讲的话和画面一起写成笔记；代码、界面、幻灯片上的字连同截图放在对应的那段旁边。',
                'The 720p picture is watched first, and the note is written from the speech and the screen together; code, screens and slide text sit next to the part they belong to, with frames.',
              ),
        );
        visualEngineSetting.setDesc(engineNotes[engine]);
        visualSetting.settingEl.show();
        visualEngineSetting.settingEl.show();
        screenBlocksSetting.settingEl.show();
      });
    };
    showVisualState();

    new Setting(section)
      .setName(tr('默认内容类型', 'Default content type'))
      .addDropdown((dropdown) =>
        dropdown
          .addOption('auto', tr('自动识别', 'Automatic'))
          .addOption('course', tr('课程', 'Course'))
          .addOption('interview', tr('访谈', 'Interview'))
          .addOption('tutorial', tr('教程', 'Tutorial'))
          .addOption('news', tr('新闻', 'News'))
          .addOption('meeting', tr('会议', 'Meeting'))
          .addOption('review', tr('评测', 'Review'))
          .addOption('general', tr('通用', 'General'))
          .setValue(this.plugin.settings.defaultContentType)
          .onChange(async (value) => {
            const contentType = value as RequestedContentType;
            this.plugin.settings.defaultContentType = contentType;
            this.plugin.settings.autoRouteContent = contentType === 'auto';
            this.plugin.api.setAnalysisDefaults({
              contentType,
              autoRoute: this.plugin.settings.autoRouteContent,
            });
            await this.plugin.saveSettings();
          }),
      );

    new Setting(section)
      .setName(tr('观看价值判断', 'Worth watching?'))
      .setDesc(
        tr(
          '输出值得观看、建议略读或可以跳过，并给出高价值片段。',
          'Say whether a video is worth watching, worth skimming or skippable, with its best segments.',
        ),
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.attentionAssessmentEnabled).onChange(async (value) => {
          this.plugin.settings.attentionAssessmentEnabled = value;
          this.plugin.api.setAnalysisDefaults({ attentionAssessment: value });
          await this.plugin.saveSettings();
        }),
      );

    new Setting(section)
      .setName(tr('生成学习练习', 'Generate learning exercises'))
      .setDesc(
        tr(
          '随结果生成闪卡、自测题和费曼解释题；默认关闭以节省处理成本。',
          'Add flashcards, quiz questions and Feynman prompts to the result; off by default to save cost.',
        ),
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.generateLearningArtifacts).onChange(async (value) => {
          this.plugin.settings.generateLearningArtifacts = value;
          this.plugin.api.setAnalysisDefaults({ generateLearning: value });
          selfTest.settingEl.toggle(value);
          await this.plugin.saveSettings();
        }),
      );

    // Only under learning on; off by default, so a note keeps the cards it had before.
    const selfTest = new Setting(section)
      .setName(tr('同时出三道简答题', 'Also three short-answer questions'))
      .setDesc(
        tr(
          '轻量档：每道题指向回答它的那一句，复习时先看答案再自己判对错。',
          'Light tier: each points to the line that answers it; in review you see the answer, then mark yourself.',
        ),
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.learningSelfTestQuestions).onChange(async (value) => {
          this.plugin.settings.learningSelfTestQuestions = value;
          await this.plugin.saveSettings();
        }),
      );
    selfTest.settingEl.addClass('vs-setting-sub');
    selfTest.settingEl.toggle(this.plugin.settings.generateLearningArtifacts);

    new Setting(section)
      .setName(tr('处理模型', 'Model'))
      .setDesc(
        tr(
          `由后端 .env 里的 VS_CHAT_MODEL 决定，所有总结步骤共用一个模型。上次检查：${this.plugin.settings.aiModel || '还没检查'}。换模型：插件装的后端在本页顶部的“模型”里改；其他后端改 .env，再运行一次启动脚本。`,
          `Set by VS_CHAT_MODEL in the backend's .env; every summary step uses this one model. Last check: ${!this.plugin.settings.aiModel ? 'not checked yet' : this.plugin.settings.aiModel === BACKEND_DEFAULT_MODEL_LABEL ? 'the backend default model' : this.plugin.settings.aiModel}. To change it: for a backend this plugin installed, use Model at the top of this page; otherwise edit .env and run the start script again.`,
        ),
      );

    // 超时时间设置
    new Setting(section).setName(tr('请求超时时间', 'Request timeout')).addSlider((slider) =>
      slider
        .setLimits(1, 30, 1)
        .setValue(this.plugin.settings.timeoutMinutes)
        .setDynamicTooltip()
        .onChange(async (value) => {
          this.plugin.settings.timeoutMinutes = value;
          this.plugin.reinitializeApi();
          await this.plugin.saveSettings();
        }),
    );
  }

  private createOutputSection(containerEl: HTMLElement) {
    const { section } = this.sectionCard(containerEl, 'folder', tr('笔记', 'Notes'));

    // 默认语言设置
    new Setting(section).setName(tr('默认语言', 'Default language')).addDropdown((dropdown) =>
      dropdown
        .addOption('zh', '中文')
        .addOption('en', tr('英文', 'English'))
        .addOption('ja', tr('日文', 'Japanese'))
        .setValue(this.plugin.settings.defaultLanguage)
        .onChange(async (value) => {
          this.plugin.settings.defaultLanguage = value as 'zh' | 'en' | 'ja';
          await this.plugin.saveSettings();
        }),
    );

    // 自动保存设置
    new Setting(section).setName(tr('自动保存', 'Save automatically')).addToggle((toggle) =>
      toggle.setValue(this.plugin.settings.autoSave).onChange(async (value) => {
        this.plugin.settings.autoSave = value;
        await this.plugin.saveSettings();
      }),
    );

    // 输出文件夹设置
    new Setting(section)
      .setName(tr('输出文件夹', 'Output folder'))
      .setDesc(
        tr(
          '新建视频笔记在库内的相对路径；不允许 .、.. 或绝对路径。',
          'Folder for new video notes, relative to the vault; ., .. and absolute paths are not allowed.',
        ),
      )
      .addText((text) =>
        text
          .setPlaceholder(tr('例如: Videos/2024', 'For example Videos/2024'))
          .setValue(this.plugin.settings.outputFolder)
          .onChange(async (value) => {
            try {
              const normalized = normalizeVideoSummaryBaseFolder(value.trim());
              this.plugin.settings.outputFolder = normalized;
              await this.plugin.saveSettings();
            } catch {
              text.setValue(this.plugin.settings.outputFolder);
              new Notice(
                tr(
                  '输出文件夹必须是库内的安全相对路径，不能包含 . 或 ..。',
                  'The output folder must be a safe path inside the vault, without . or ..',
                ),
                6000,
              );
            }
          }),
      );

    new Setting(section)
      .setName(tr('视频笔记用阅读视图打开', 'Open video notes in reading view'))
      .setDesc(
        tr(
          '处理好的视频笔记打开时直接显示排好的样子；要改字时再切到编辑。',
          'A finished video note opens as it reads; switch to editing when you want to change it.',
        ),
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.readingViewForVideoNotes !== false)
          .onChange(async (value) => {
            this.plugin.settings.readingViewForVideoNotes = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(section)
      .setName(tr('时间戳在 Obsidian 里播放', 'Play timestamps in Obsidian'))
      .setDesc(
        tr(
          '点视频笔记里的时间，在旁边的陪读播放器里跳到那一秒；按住 Cmd/Ctrl 点仍用浏览器打开。',
          'Clicking a time in a video note plays that second in the read-along beside it; Cmd/Ctrl-click still opens the browser.',
        ),
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.playTimestampsInObsidian !== false)
          .onChange(async (value) => {
            this.plugin.settings.playTimestampsInObsidian = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(section)
      .setName(tr('数字用衬线', 'Serif numbers'))
      .setDesc(
        tr(
          '侧栏笔记库的总数用 Didot 斜体，和其他插件的签名数字一致。',
          'The library count in the side panel in Didot italic, like the other plugins.',
        ),
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.serifNumbers !== false).onChange(async (value) => {
          this.plugin.settings.serifNumbers = value;
          await this.plugin.saveSettings();
          this.plugin.app.workspace
            .getLeavesOfType('video-summary-view')
            .forEach((leaf) => (leaf.view as { applySignature?: () => void }).applySignature?.());
        }),
      );

    new Setting(section)
      .setName(tr('笔记样式类', 'Note CSS class'))
      .setDesc(
        tr(
          '写进每篇视频笔记的 cssclasses，让库里的 CSS 片段给它换样子；插件本身不带这个样式。留空就不加。',
          "Added to each video note's cssclasses so a CSS snippet in your vault can style it; the plugin ships no style for it. Leave empty to add none.",
        ),
      )
      .addText((text) =>
        text
          .setPlaceholder(tr('例如 video-note', 'For example video-note'))
          .setValue(this.plugin.settings.noteCssClass ?? '')
          .onChange(async (value) => {
            this.plugin.settings.noteCssClass = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(section)
      .setClass('vs-setting-stacked')
      .setName(tr('默认属性', 'Default properties'))
      .setDesc(
        tr(
          '处理成功时补进笔记，一行一个“名称: 值”。笔记里已有的值不覆盖；tags 和 aliases 会合并，多个值用逗号隔开。值里可以用 {{title}} {{tldr}} {{summary}}。',
          'Added to a note when it is processed, one "name: value" per line. Values the note already has are kept; tags and aliases are merged, with several values separated by commas. Values can use {{title}} {{tldr}} {{summary}}.',
        ),
      )
      .addTextArea((area) => {
        area
          .setPlaceholder('learning_status: raw\ntags: type/video')
          .setValue(this.plugin.settings.defaultNoteProperties ?? '')
          .onChange(async (value) => {
            this.plugin.settings.defaultNoteProperties = value;
            await this.plugin.saveSettings();
          });
        area.inputEl.rows = 3;
        area.inputEl.addClass('vs-properties-input');
      });

    new Setting(section)
      .setName(tr('文章的标签', 'Article tags'))
      .setDesc(
        tr(
          '粘贴的文章或文稿（没有视频链接）用这里的标签，代替默认属性里的 tags。多个用逗号隔开，留空就不加。',
          'Pasted articles and transcripts (no video link) get these tags instead of the tags in the default properties. Separate several with commas; leave empty for none.',
        ),
      )
      .addText((text) =>
        text
          .setPlaceholder('type/article')
          .setValue(this.plugin.settings.articleTags ?? '')
          .onChange(async (value) => {
            this.plugin.settings.articleTags = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    const styleSetting = new Setting(section)
      .setClass('vs-setting-stacked')
      .setName(tr('写作风格', 'Writing style'))
      .setDesc(
        tr(
          '告诉模型你想要的笔记写法：用哪些 callout、要不要页边批注、引语怎么放。优先于默认写法，轻量档和后端都用。留空就用默认写法。',
          'How you want notes written: which callouts, margin notes, how quotes look. It is followed over the default way, by the light tier and the backend alike. Leave empty for the default.',
        ),
      );
    const styleState = editableState(this.plugin.settings, 'noteStyle');
    this.markEditable(styleSetting, styleState.status, tr('预设', 'preset'));
    // 收起时只写一行现状，提示词全文点“编辑”才展开
    if (!this.styleOpen) {
      const preset = this.plugin.settings.noteStylePreset === 'ithaca';
      const firstLine = styleState.text.split('\n').find((l) => l.trim()) ?? '';
      styleSetting.setDesc(
        preset
          ? styleState.status === 'default'
            ? tr('Ithaca 手账预设', 'Ithaca notebook preset')
            : styleState.status === 'updated'
              ? tr(
                  'Ithaca 手账预设，你改过，预设也有新版',
                  'Ithaca notebook preset, edited; the preset has a newer version',
                )
              : tr('Ithaca 手账预设，你改过', 'Ithaca notebook preset, edited')
          : styleState.status === 'own'
            ? firstLine.length > 48
              ? `${firstLine.slice(0, 48)}…`
              : firstLine
            : tr('没填，按默认写法', 'Empty: notes follow the default way'),
      );
    }
    // Folded, the buttons sit on the name's line; open, the box takes the full width below.
    styleSetting.settingEl.toggleClass('is-collapsed', !this.styleOpen);
    styleSetting.settingEl.toggleClass('vs-setting-stacked', this.styleOpen);
    styleSetting.addTextArea((area) => {
      area
        .setPlaceholder(
          tr(
            '例如：例子放进 > [!example]，引语放进 > [!quote]。',
            'For example: examples in > [!example], quotes in > [!quote].',
          ),
        )
        .setValue(styleState.text)
        .onChange(async (value) => {
          saveEditable(this.plugin.settings, 'noteStyle', value);
          await this.plugin.editablePromptsChanged();
        });
      area.inputEl.rows = 5;
      area.inputEl.addClass('vs-properties-input');
      // The status line follows the text once typing stops, without taking the cursor away mid-word.
      area.inputEl.addEventListener('blur', () => {
        if (editableState(this.plugin.settings, 'noteStyle').status !== styleState.status)
          this.redraw();
      });
    });
    this.addEditableButtons(
      styleSetting,
      'noteStyle',
      tr('写作风格', 'Writing style'),
      styleState.status,
      tr('预设', 'preset'),
    );
    if (this.plugin.settings.noteStylePreset !== 'ithaca') {
      styleSetting.addButton((button) =>
        button
          .setButtonText(tr('用 Ithaca 整本手账', 'Use Ithaca notebook'))
          .setTooltip(
            tr(
              '填入给 Ithaca 主题写的风格：黑纸结论、胶带例子、页边批注、原话小票、相片。会替换框里现有的内容；以后插件更新这套风格时，没改过的部分跟着更新。',
              'Fill in the style written for the Ithaca theme: black-paper conclusion, taped examples, margin notes, quote receipts, photos. Replaces what is in the box; when a later version improves the style, you get it unless you edited it.',
            ),
          )
          .onClick(async () => {
            if (styleState.status === 'own') {
              const ok = await this.plugin.confirm(
                tr('换成 Ithaca 整本手账？', 'Use Ithaca notebook?'),
                tr(
                  '框里现在的写作风格会被替换。',
                  'The writing style in the box will be replaced.',
                ),
              );
              if (!ok) return;
            }
            useIthacaPreset(this.plugin.settings);
            this.plugin.settings.notebookStyle = true;
            this.plugin.applyNotebookStyle();
            await this.plugin.editablePromptsChanged();
            this.redraw();
          }),
      );
    }

    // Edit / Done goes last, after Compare, Reset and the preset button.
    styleSetting.addButton((button) =>
      button.setButtonText(this.styleOpen ? tr('收起', 'Done') : tr('编辑', 'Edit')).onClick(() => {
        this.styleOpen = !this.styleOpen;
        this.redraw();
      }),
    );

    new Setting(section)
      .setName(tr('Ithaca 手账外观', 'Ithaca notebook look'))
      .setDesc(
        tr(
          '视频笔记用胶片页眉、相片墙、邮戳、便利贴和红色时间戳；只改视频笔记。配 Ithaca 主题时字体和纸色最完整。',
          'Video notes get a film header, a photo wall, postmarks, pinned notes and red timestamps; other notes are untouched. With the Ithaca theme the fonts and paper are complete.',
        ),
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.notebookStyle === true).onChange(async (value) => {
          this.plugin.settings.notebookStyle = value;
          this.plugin.applyNotebookStyle();
          await this.plugin.saveSettings();
        }),
      );

    new Setting(section)
      .setName(tr('只保留指向已有笔记的双链', 'Keep only links to existing notes'))
      .setDesc(
        tr(
          '笔记里的 [[双链]] 指向库里没有的笔记时，改成纯文字。',
          'A [[link]] in the note that points to a note your vault does not have becomes plain text.',
        ),
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.unlinkMissingNotes ?? false)
          .onChange(async (value) => {
            this.plugin.settings.unlinkMissingNotes = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(section)
      .setName(tr('主题标记', 'Theme marks'))
      .setDesc(
        tr(
          '给认识这些类的主题用：一句话结论放成副题（ih-sub），圈出第一个 ==重点==（ih-circ），status 为 ✅ 的笔记盖印章（ih-stamp-done）。页面上已有的副题、圈和印章保留不动。插件本身不带这些样式。',
          'For themes that style these classes: the one-line takeaway as a subtitle (ih-sub), a circle around the first ==highlight== (ih-circ), and a stamp on notes whose status is ✅ (ih-stamp-done). A subtitle, circle or stamp already on the page is kept. The plugin ships no style for them.',
        ),
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.themeMarks ?? false).onChange(async (value) => {
          this.plugin.settings.themeMarks = value;
          await this.plugin.saveSettings();
        }),
      );

    const quoteState = editableState(this.plugin.settings, 'readerQuoteTemplate');
    const quoteSetting = new Setting(section)
      .setName(tr('文稿引用格式', 'Transcript quote format'))
      .setDesc(
        tr(
          '在阅读器里右键一段文稿“复制引用”“插入到笔记”或把它拖进笔记时使用。可用 {{text}} {{time}} {{link}} {{url}} {{speaker}} {{title}} {{note}}，\\n 表示换行。',
          'Used when you right-click a transcript line in Reader to copy a quote or insert it into a note, or drag it into a note. Available: {{text}} {{time}} {{link}} {{url}} {{speaker}} {{title}} {{note}}; \\n is a line break.',
        ),
      )
      .addText((text) => {
        text
          .setPlaceholder(DEFAULT_QUOTE_TEMPLATE)
          .setValue(quoteState.text)
          .onChange(async (value) => {
            saveEditable(this.plugin.settings, 'readerQuoteTemplate', value.trim());
            await this.plugin.editablePromptsChanged();
          });
        // Same as the writing style: the status label and buttons follow once the field loses focus.
        text.inputEl.addEventListener('blur', () => {
          if (
            editableState(this.plugin.settings, 'readerQuoteTemplate').status !== quoteState.status
          )
            this.redraw();
        });
      });
    this.markEditable(quoteSetting, quoteState.status, tr('默认', 'default'));
    this.addEditableButtons(
      quoteSetting,
      'readerQuoteTemplate',
      tr('文稿引用格式', 'Transcript quote format'),
      quoteState.status,
      tr('默认', 'default'),
    );
  }

  /** Marks a text that ships with a default: edited, or edited and the default changed since. */
  private markEditable(setting: Setting, status: EditableStatus, word: string) {
    if (status === 'default' || status === 'own') return;
    const updated = status === 'updated';
    setting.nameEl.createSpan({
      cls: `vs-prompt-status${updated ? ' is-updated' : ''}`,
      text: updated ? tr(`${word}已更新`, `New ${word}`) : tr('已修改', 'Edited'),
    });
  }

  /** Compare and reset for a text the reader edited from a default (`word`: preset or default). */
  private addEditableButtons(
    setting: Setting,
    key: EditableKey,
    name: string,
    status: EditableStatus,
    word: string,
  ) {
    if (status === 'default' || status === 'own') return;
    setting.addButton((button) => {
      button
        .setButtonText(
          status === 'updated' ? tr('对比', 'Compare') : tr(`对比${word}`, `Compare with ${word}`),
        )
        .onClick(() =>
          new PromptCompareModal(this.app, this.plugin, key, name, () => this.redraw()).open(),
        );
      if (status === 'updated') button.setCta();
    });
    setting.addExtraButton((button) =>
      button
        .setIcon('rotate-ccw')
        .setTooltip(tr(`恢复${word}`, `Reset to ${word}`))
        .onClick(async () => {
          const ok = await this.plugin.confirm(
            tr(`把「${name}」换回当前${word}？`, `Reset "${name}" to the current ${word}?`),
            tr('你改过的文本会被替换。', 'Your text will be replaced.'),
          );
          if (!ok) return;
          resetEditable(this.plugin.settings, key);
          await this.plugin.editablePromptsChanged();
          this.redraw();
        }),
    );
  }

  private createQuickProcessingSection(containerEl: HTMLElement) {
    const { section } = this.sectionCard(
      containerEl,
      'zap',
      tr('命令面板里的一键处理', 'One-step commands'),
    );

    // 一键总结配置
    const summarySubsection = section.createDiv({ cls: 'vs-subsection' });
    summarySubsection.createDiv({
      text: tr('一键总结配置', 'Quick summary settings'),
      cls: 'vs-subsection-title',
    });

    new Setting(summarySubsection)
      .setName(tr('总结语言', 'Summary language'))
      .addDropdown((dropdown) =>
        dropdown
          .addOption('zh', '中文')
          .addOption('en', tr('英文', 'English'))
          .addOption('ja', tr('日文', 'Japanese'))
          .setValue(this.plugin.settings.quickSummaryOptions.language)
          .onChange(async (value) => {
            this.plugin.settings.quickSummaryOptions.language = value as 'zh' | 'en' | 'ja';
            await this.plugin.saveSettings();
          }),
      );

    new Setting(summarySubsection)
      .setName(tr('总结超时时间', 'Summary timeout'))
      .addSlider((slider) =>
        slider
          .setLimits(1, 30, 1)
          .setValue(this.plugin.settings.quickSummaryOptions.timeoutMinutes)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.quickSummaryOptions.timeoutMinutes = value;
            await this.plugin.saveSettings();
          }),
      );

    // 一键提取文稿配置
    const transcriptSubsection = section.createDiv({ cls: 'vs-subsection' });
    transcriptSubsection.createDiv({
      text: tr('一键提取文稿配置', 'Quick transcript settings'),
      cls: 'vs-subsection-title',
    });

    new Setting(transcriptSubsection)
      .setName(tr('文稿语言', 'Transcript language'))
      .addDropdown((dropdown) =>
        dropdown
          .addOption('zh', '中文')
          .addOption('en', tr('英文', 'English'))
          .addOption('ja', tr('日文', 'Japanese'))
          .setValue(this.plugin.settings.quickTranscriptOptions.language)
          .onChange(async (value) => {
            this.plugin.settings.quickTranscriptOptions.language = value as 'zh' | 'en' | 'ja';
            await this.plugin.saveSettings();
          }),
      );

    new Setting(transcriptSubsection)
      .setName(tr('文稿超时时间', 'Transcript timeout'))
      .addSlider((slider) =>
        slider
          .setLimits(1, 30, 1)
          .setValue(this.plugin.settings.quickTranscriptOptions.timeoutMinutes)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.quickTranscriptOptions.timeoutMinutes = value;
            await this.plugin.saveSettings();
          }),
      );
  }

  private createFileProcessingSection(containerEl: HTMLElement) {
    const { section } = this.sectionCard(containerEl, 'files', tr('文件与命名', 'Files and names'));

    // 自动重命名开关
    new Setting(section)
      .setName(tr('处理后自动重命名', 'Rename after processing'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoRenameEnabled).onChange(async (value) => {
          this.plugin.settings.autoRenameEnabled = value;
          await this.plugin.saveSettings();
        }),
      );

    // 重命名冲突策略
    new Setting(section).setName(tr('重命名冲突策略', 'Name clash')).addDropdown((drop) =>
      drop
        .addOption('append-number', tr('追加编号', 'Add a number'))
        .addOption('append-date', tr('追加日期', 'Add the date'))
        .addOption('skip', tr('跳过', 'Skip'))
        .setValue(this.plugin.settings.renameConflictStrategy)
        .onChange(async (v) => {
          this.plugin.settings.renameConflictStrategy =
            v as VideoSummarySettings['renameConflictStrategy'];
          await this.plugin.saveSettings();
        }),
    );

    // 批量处理设置
    new Setting(section).setName(tr('批量处理并发数', 'Batch parallelism')).addSlider((slider) =>
      slider
        .setLimits(1, 10, 1)
        .setValue(this.plugin.settings.batchConcurrency)
        .setDynamicTooltip()
        .onChange(async (value) => {
          this.plugin.settings.batchConcurrency = value;
          await this.plugin.saveSettings();
        }),
    );

    // 成功状态值
    new Setting(section)
      .setName(tr('成功状态值', 'Success status'))
      .setDesc(
        tr(
          '处理成功后写进 status。插件自己的状态另记在 video_summary_status，所以这里可以填你库里“待整理”的标记，例如 ❌。',
          'Written to status after a note is processed. The plugin keeps its own state in video_summary_status, so this can be your vault\'s "to review" mark, such as ❌.',
        ),
      )
      .addText((text) =>
        text
          .setPlaceholder(tr('例如 success', 'For example success'))
          .setValue(this.plugin.settings.successStatusValue ?? 'success')
          .onChange(async (value) => {
            const normalized = normalizeSuccessStatusValue(value);
            if (normalized !== value.trim()) {
              new Notice(
                tr(
                  '成功状态不能用待处理、处理中、失败或排除的标记，已恢复为 success',
                  'The success status cannot be a pending, processing, failed or excluded value; reset to success',
                ),
              );
            }
            this.plugin.settings.successStatusValue = normalized;
            await this.plugin.saveSettings();
          }),
      );
  }

  private createPayloadKeysSection(containerEl: HTMLElement) {
    const { section } = this.sectionCard(
      containerEl,
      'radio',
      tr('请求字段名', 'Request field names'),
    );
    section.createEl('p', {
      text: tr(
        '只有改过 n8n 工作流的字段名时才需要改。',
        'Change these only if your n8n workflow uses different field names.',
      ),
      cls: 'setting-item-description',
    });

    const keys = this.plugin.settings.payloadKeys;

    const createKeySetting = (name: string, key: keyof typeof keys) => {
      new Setting(section).setName(name).addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.payloadKeys[key])
          .setValue(keys[key])
          .onChange(async (value) => {
            keys[key] = value.trim() || DEFAULT_SETTINGS.payloadKeys[key];
            this.plugin.api.setPayloadKeys(keys);
            await this.plugin.saveSettings();
          }),
      );
    };

    createKeySetting(tr('处理模式键', 'Mode key'), 'mode');
    createKeySetting(tr('语言键', 'Language key'), 'language');
    createKeySetting(tr('模型键', 'Model key'), 'ai');
    createKeySetting(tr('仅信息标志键', 'Info-only flag key'), 'info_only');
    createKeySetting(tr('视频链接键', 'Video link key'), 'link');
    createKeySetting(tr('手动文稿键', 'Manual transcript key'), 'provided_transcript');
    createKeySetting(tr('本地文件键', 'Local file key'), 'local_file');
  }

  private createAdvancedSection(containerEl: HTMLElement) {
    const { section } = this.sectionCard(
      containerEl,
      'wrench',
      tr('缓存与调试', 'Cache and debugging'),
    );

    // 调试模式
    new Setting(section).setName(tr('调试模式', 'Debug mode')).addToggle((toggle) =>
      toggle.setValue(this.plugin.settings.enableDebugMode).onChange(async (value) => {
        this.plugin.settings.enableDebugMode = value;
        this.plugin.api.setDebug(!!value);
        await this.plugin.saveSettings();
      }),
    );

    // 处理前后端自检
    new Setting(section)
      .setName(tr('处理前后端自检', 'Check the backend before processing'))
      .setDesc(
        tr(
          '后端不可达时先提示，另一个后端可用时建议切换。',
          'Warns when the backend is unreachable and suggests the other one if it works.',
        ),
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.preflightCheckEnabled !== false)
          .onChange(async (value) => {
            this.plugin.settings.preflightCheckEnabled = value;
            await this.plugin.saveSettings();
            // With the check off nothing holds jobs back: a queue held by it goes now.
            // Not while the backend restarts with new settings: that hold ends when it is back.
            const restarting =
              this.plugin.installer?.restarting ||
              this.plugin.backend.monitor.snapshot().status === 'starting';
            if (!value && !restarting) this.plugin.jobs.setHeld(false);
          }),
      );

    // 短链自动展开
    new Setting(section)
      .setName(tr('短链自动展开', 'Expand short links'))
      .setDesc(
        tr(
          '把 b23.tv、v.douyin.com、xhslink.com 等短链换成最终链接再发送，减少下载失败。',
          'Sends the final link instead of b23.tv, v.douyin.com, xhslink.com and other short links, so fewer downloads fail.',
        ),
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.expandShortLinks !== false).onChange(async (value) => {
          this.plugin.settings.expandShortLinks = value;
          this.plugin.api.setExpandShortLinks(value);
          await this.plugin.saveSettings();
        }),
      );

    // 历史记录上限
    const historyLimitSetting = new Setting(section)
      .setName(tr('处理历史上限', 'History limit'))
      .setDesc(
        tr(
          `${this.plugin.settings.historyLimit ?? 300} 条`,
          `${this.plugin.settings.historyLimit ?? 300} entries`,
        ),
      )
      .addSlider((slider) =>
        slider
          .setLimits(100, 1000, 50)
          .setValue(this.plugin.settings.historyLimit ?? 300)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.historyLimit = value;
            await this.plugin.saveSettings();
            historyLimitSetting.setDesc(tr(`${value} 条`, `${value} entries`));
          }),
      );

    // 缓存配置
    const cacheSubsection = section.createDiv({ cls: 'vs-subsection' });
    cacheSubsection.createDiv({ text: tr('缓存配置', 'Cache'), cls: 'vs-subsection-title' });

    // 缓存状态概览
    const cacheStatusSetting = new Setting(cacheSubsection)
      .setName(tr('缓存状态', 'Cache status'))
      .addButton((button) =>
        button
          .setButtonText(tr('📊 查看状态', '📊 Show status'))
          .setClass('cache-status-btn')
          .onClick(async () => {
            try {
              const stats = this.plugin.api.getCacheStats();
              await this.showCachePreviewModal(stats);
            } catch (error) {
              console.error('获取缓存统计失败:', error);
              new Notice(
                tr(
                  `❌ 获取缓存统计失败: ${errorMessage(error)}`,
                  `❌ Could not read cache statistics: ${errorMessage(error)}`,
                ),
                5000,
              );
            }
          }),
      );
    cacheStatusSetting.controlEl.addClass('cache-setting-item');

    // 启用缓存
    const enableCacheSetting = new Setting(cacheSubsection)
      .setName(tr('启用缓存', 'Use the cache'))
      .setDesc(
        tr(
          '缓存已处理的视频结果，避免重复调用API（节省费用）',
          'Keep processed results to avoid calling the API again (saves money)',
        ),
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.enableCache ?? true).onChange(async (value) => {
          this.plugin.settings.enableCache = value;
          this.plugin.api.setCacheEnabled(value);
          await this.plugin.saveSettings();
          new Notice(
            value ? tr('✅ 缓存已启用', '✅ Cache on') : tr('❌ 缓存已禁用', '❌ Cache off'),
            2000,
          );
        }),
      );
    enableCacheSetting.controlEl.addClass('cache-setting-item');

    // 缓存过期时间
    const expirySetting = new Setting(cacheSubsection)
      .setName(tr('缓存过期时间', 'Cache expiry'))
      .setDesc(
        tr(
          `${this.plugin.settings.cacheExpiryDays ?? 30} 天`,
          `${this.plugin.settings.cacheExpiryDays ?? 30} days`,
        ),
      )
      .addSlider((slider) =>
        slider
          .setLimits(1, 365, 1)
          .setValue(this.plugin.settings.cacheExpiryDays ?? 30)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.cacheExpiryDays = value;
            this.plugin.api.setCacheConfig(1000, value);
            await this.plugin.saveSettings();
            // 更新描述
            expirySetting.setDesc(tr(`${value} 天`, `${value} days`));
          }),
      );
    expirySetting.controlEl.addClass('cache-setting-item');
    expirySetting.controlEl.addClass('cache-expiry-slider');

    // 分隔线
    cacheSubsection.createEl('hr', { cls: 'cache-divider' });

    // 缓存管理操作
    cacheSubsection.createDiv({
      text: tr('缓存管理', 'Cache management'),
      cls: 'vs-subsection-title',
    });

    // 快速操作按钮组
    const quickActionsContainer = cacheSubsection.createDiv({ cls: 'cache-quick-actions' });

    // 清理过期
    const cleanupBtn = quickActionsContainer.createEl('button', {
      text: tr('清理过期', 'Remove expired'),
      cls: 'cache-quick-btn',
    });
    cleanupBtn.onclick = async () => {
      try {
        this.plugin.api.cleanupCache();
        const stats = this.plugin.api.getCacheStats();
        new Notice(
          tr(
            `🧹 已清理过期缓存，当前缓存 ${stats.size} 项`,
            `🧹 Removed expired entries; ${stats.size} left`,
          ),
          3000,
        );
      } catch (error) {
        console.error('清理过期缓存失败:', error);
        new Notice(
          tr(
            `❌ 清理过期缓存失败: ${errorMessage(error)}`,
            `❌ Could not remove expired entries: ${errorMessage(error)}`,
          ),
          5000,
        );
      }
    };

    // 清空所有
    const clearBtn = quickActionsContainer.createEl('button', {
      text: tr('清空所有', 'Clear all'),
      cls: 'cache-quick-btn cache-danger-btn',
    });
    clearBtn.onclick = async () => {
      // 显示确认对话框
      const confirmed = await new Promise<boolean>((resolve) => {
        const confirmModal = new ConfirmModal(
          this.app,
          tr('确认清空所有缓存', 'Clear all cache?'),
          tr(
            '此操作将删除所有缓存项，无法恢复。确定要继续吗？',
            'This deletes every cached item and cannot be undone. Continue?',
          ),
          resolve,
        );
        confirmModal.open();
      });

      if (confirmed) {
        try {
          const left = await this.plugin.api.clearCache();
          if (left > 0) {
            throw new Error(
              tr(`还有 ${left} 条的文件删不掉`, `${left} entries could not be deleted`),
            );
          }
          new Notice(tr('🗑️ 已清空所有缓存', '🗑️ Cache cleared'), 3000);
        } catch (error) {
          console.error('清空缓存失败:', error);
          new Notice(
            tr(
              `❌ 清空缓存失败: ${errorMessage(error)}`,
              `❌ Could not clear the cache: ${errorMessage(error)}`,
            ),
            5000,
          );
        }
      }
    };

    // 缓存信息提示
    const cacheInfoContainer = cacheSubsection.createDiv({ cls: 'cache-info-container' });
    const cacheInfoTip = cacheInfoContainer.createDiv({ cls: 'cache-info-tip' });
    cacheInfoTip.createEl('strong', { text: tr('💡 缓存提示：', '💡 About the cache:') });
    const cacheInfoList = cacheInfoTip.createEl('ul');
    const cachePathItem = cacheInfoList.createEl('li');
    cachePathItem.appendText(tr('缓存文件存储在：', 'Cache files are stored in:'));
    cachePathItem.createEl('code', {
      text: tr('<插件目录>/data/cache/', '<plugin folder>/data/cache/'),
    });
    cacheInfoList.createEl('li', {
      text: tr('缓存会自动清理过期项', 'Expired entries are removed automatically'),
    });
    cacheInfoList.createEl('li', {
      text: tr(
        '禁用缓存后，所有缓存操作将被忽略',
        'With the cache off, all cache actions are ignored',
      ),
    });
    cacheInfoList.createEl('li', {
      text: tr(
        '建议定期清理过期缓存以节省空间',
        'Remove expired entries now and then to save space',
      ),
    });
  }

  /**
   * 显示缓存预览模态框
   */
  private async showCachePreviewModal(stats: {
    size: number;
    maxSize: number;
    expiredCount: number;
    totalSize: number;
  }) {
    // 创建模态框
    const modal = new Modal(this.app);
    modal.modalEl.addClass('ap', 'ap-modal');
    modal.titleEl.setText(tr('📊 缓存预览', '📊 Cache preview'));

    const { contentEl } = modal;

    // 创建刷新函数，用于更新当前模态框内容
    const refreshModalContent = async () => {
      try {
        const newStats = this.plugin.api.getCacheStats();
        contentEl.empty();
        await renderModalContent(contentEl, newStats);
      } catch (error) {
        console.error('❌ 刷新模态框内容失败:', error);
        new Notice(
          tr(`❌ 刷新失败: ${errorMessage(error)}`, `❌ Could not refresh: ${errorMessage(error)}`),
          5000,
        );
      }
    };

    // 渲染模态框内容的函数
    const renderModalContent = async (container: HTMLElement, currentStats: typeof stats) => {
      // 统计信息
      const statsSection = container.createDiv({ cls: 'cache-preview-stats' });
      const addStatCard = (title: string, value: string, valueClass = '') => {
        const card = statsSection.createDiv({ cls: 'stat-card' });
        card.createDiv({ cls: 'stat-title', text: title });
        card.createDiv({
          cls: `stat-value${valueClass ? ` ${valueClass}` : ''}`,
          text: value,
        });
      };
      addStatCard(tr('总缓存项', 'Cached items'), String(currentStats.size));
      addStatCard(tr('最大容量', 'Capacity'), String(currentStats.maxSize));
      addStatCard(
        tr('过期项', 'Expired'),
        String(currentStats.expiredCount),
        currentStats.expiredCount > 0 ? 'expired' : '',
      );
      addStatCard(tr('总大小', 'Total size'), this.formatBytes(currentStats.totalSize));
      // 缓存内容预览
      if (currentStats.size > 0) {
        const previewSection = container.createDiv({ cls: 'cache-preview-content' });
        new Setting(previewSection).setName(tr('缓存内容预览', 'Cache contents')).setHeading();

        // 获取缓存内容
        await this.showCacheContentPreview(previewSection);
      } else {
        const emptySection = container.createDiv({ cls: 'cache-empty-section' });
        const emptyMessage = emptySection.createDiv({ cls: 'cache-empty-message' });
        emptyMessage.createEl('p', { text: tr('📭 暂无缓存内容', '📭 The cache is empty') });
        emptyMessage.createEl('p', {
          cls: 'cache-empty-tip',
          text: tr('处理过的视频会自动存进缓存', 'Processed videos are added automatically'),
        });
      }

      // 操作按钮
      const actionsSection = container.createDiv({ cls: 'cache-preview-actions' });

      // 刷新按钮
      actionsSection.createEl('button', {
        text: tr('刷新', 'Refresh'),
        cls: 'cache-action-btn',
      }).onclick = refreshModalContent;

      // 关闭按钮
      actionsSection.createEl('button', {
        text: tr('关闭', 'Close'),
        cls: 'cache-action-btn',
      }).onclick = () => {
        modal.close();
      };
    };

    // 初始渲染
    await renderModalContent(contentEl, stats);

    modal.open();
  }

  /**
   * 显示缓存内容预览
   */
  private async showCacheContentPreview(container: HTMLElement) {
    try {
      // 获取所有缓存项
      const items = await this.plugin.api.getAllCacheItems();

      if (items.length === 0) {
        container.createEl('p', {
          text: tr('暂无缓存内容', 'The cache is empty'),
          cls: 'cache-empty-message',
        });
        return;
      }

      // 创建缓存项列表
      const itemsList = container.createDiv({ cls: 'cache-items-list' });

      // 显示前20项
      const displayItems = items.slice(0, 20);

      for (const item of displayItems) {
        const itemEl = itemsList.createDiv({ cls: 'cache-item' });

        // 缓存项信息
        const infoEl = itemEl.createDiv({ cls: 'cache-item-info' });

        // URL
        const urlEl = infoEl.createDiv({ cls: 'cache-item-url' });
        urlEl.createEl('strong', { text: 'URL:' });
        urlEl.appendText(' ');
        const displayUrl = this.truncateUrl(item.url);
        const linkableUrl = safeExternalHttpUrl(item.url);
        if (linkableUrl) {
          urlEl.createEl('a', {
            text: displayUrl,
            attr: {
              href: linkableUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
            },
          });
        } else {
          urlEl.createSpan({ text: displayUrl });
        }

        // 元数据
        const metaEl = infoEl.createDiv({ cls: 'cache-item-meta' });
        metaEl.createSpan({
          cls: 'cache-item-mode',
          text: this.getModeLabel(item.mode),
        });
        metaEl.createSpan({
          cls: 'cache-item-language',
          text: this.getLanguageLabel(item.language),
        });
        metaEl.createSpan({
          cls: 'cache-item-time',
          text: this.formatTime(item.timestamp),
        });
        metaEl.createSpan({
          cls: `cache-item-status ${item.isExpired ? 'expired' : 'valid'}`,
          text: item.isExpired ? tr('已过期', 'Expired') : tr('有效', 'Valid'),
        });

        // 删除按钮
        const deleteBtn = itemEl.createEl('button', {
          text: '🗑️',
          cls: 'cache-item-delete-btn',
        });
        deleteBtn.onclick = async () => {
          try {
            if (!(await this.plugin.api.removeCacheItem(item.key))) {
              throw new Error(
                tr(
                  '缓存文件删不掉，条目还在',
                  'its file could not be deleted, so it is still there',
                ),
              );
            }
            itemEl.remove();
            new Notice(
              tr(`✅ 已删除缓存项: ${item.url}`, `✅ Removed cache entry: ${item.url}`),
              3000,
            );
          } catch (error) {
            new Notice(
              tr(
                `❌ 删除失败: ${errorMessage(error)}`,
                `❌ Could not delete: ${errorMessage(error)}`,
              ),
              5000,
            );
          }
        };
      }

      // 如果还有更多项，显示提示
      if (items.length > 20) {
        container.createEl('p', {
          text: tr(`还有 ${items.length - 20} 项未显示`, `${items.length - 20} more not shown`),
          cls: 'cache-more-items',
        });
      }
    } catch (error) {
      container.createEl('p', {
        text: tr(
          `获取缓存内容失败: ${errorMessage(error)}`,
          `Could not read the cache: ${errorMessage(error)}`,
        ),
        cls: 'cache-error-message',
      });
    }
  }

  /**
   * 格式化字节数
   */
  private formatBytes(bytes: number): string {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  /**
   * 截断URL显示
   */
  private truncateUrl(url: string): string {
    if (url.length <= 50) return url;
    return url.substring(0, 47) + '...';
  }

  /**
   * 获取模式标签
   */
  private getModeLabel(mode: string): string {
    const modeLabels: { [key: string]: string } = {
      summary: tr('完整总结', 'Full summary'),
      'transcript-only': tr('仅文稿', 'Transcript only'),
      'info-only': tr('仅视频信息', 'Video info only'),
    };
    return modeLabels[mode] || mode;
  }

  /**
   * 获取语言标签
   */
  private getLanguageLabel(language: string): string {
    const languageLabels: { [key: string]: string } = {
      zh: '中文',
      en: tr('英文', 'English'),
      ja: tr('日文', 'Japanese'),
    };
    return languageLabels[language] || language;
  }

  /**
   * 格式化时间
   */
  private formatTime(timestamp: number): string {
    const date = new Date(timestamp);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffDays === 0) {
      return tr('今天', 'Today');
    } else if (diffDays === 1) {
      return tr('昨天', 'Yesterday');
    } else if (diffDays < 7) {
      return tr(`${diffDays}天前`, `${diffDays} days ago`);
    } else {
      return date.toLocaleDateString();
    }
  }
}

function isSupportedProtocolVideoUrl(value: string): boolean {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return SUPPORTED_PLATFORMS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

function isSupportedLocalMediaPath(value: string): boolean {
  return /\.(?:mp4|m4v|mov|mkv|webm|avi|mp3|m4a|wav|flac|aac|ogg|opus)$/i.test(value.trim());
}

/** A note's properties read from its text; undefined when it has none or they are not valid YAML. */
function parsedProperties(content: string): Record<string, unknown> | undefined {
  const block = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
  try {
    const parsed: unknown = block ? parseYaml(block) : undefined;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** The properties that say what a note captured, also from a block whose YAML does not parse. */
function captureProperties(content: string): Record<string, unknown> {
  const parsed = parsedProperties(content);
  if (parsed) return parsed;
  const read: Record<string, unknown> = {};
  for (const key of ['video_summary', 'source_type', 'link', 'local_file']) {
    const value = frontmatterScalarValue(content, key);
    if (value && value !== 'null') read[key] = value;
  }
  return read;
}

function frontmatterScalarValue(content: string, key: string): string {
  const block = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  if (!block) return '';
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const raw = block.match(new RegExp(`^${escaped}:\\s*(.*?)\\s*$`, 'm'))?.[1] || '';
  return raw.trim().replace(/^['"]|['"]$/g, '');
}

/** The URL of the Markdown link [text](url) under the pointer in a Live Preview editor, or ''. */
function linkUnderPointer(view: MarkdownView, event: MouseEvent): string {
  const editor = view.editor as unknown as {
    cm?: {
      posAtCoords(c: { x: number; y: number }): number | null;
      state: { doc: { lineAt(pos: number): { from: number; text: string } } };
    };
  };
  const cm = editor.cm;
  const pos = cm?.posAtCoords({ x: event.clientX, y: event.clientY });
  if (!cm || pos === null || pos === undefined) return '';
  const line = cm.state.doc.lineAt(pos);
  const offset = pos - line.from;
  for (const match of line.text.matchAll(/\[[^\]]*\]\((https?:[^)\s]+)\)/g)) {
    const start = match.index ?? 0;
    if (offset >= start && offset <= start + match[0].length) return match[1];
  }
  return '';
}
