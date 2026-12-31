import { NoteRecords } from './core/NoteRecords';
import { bodyVideoUrl, noteSourceFrom } from './core/NoteSource';
import { editableText, migrateEditablePrompts } from './core/EditablePrompts';
import { timestampForNote } from './core/TimestampLinks';
import { screenBlockMode } from './core/ScreenBlockMode';
import { decorateScreenBlocks } from './core/ScreenBlockView';
import { installReadingView } from './core/ReadingView';
import { relinkVideoJobs } from './utils/NoteOutput';
import { ExtensionBridge, newBridgeToken } from './core/ExtensionBridge';
import {
  Editor,
  MarkdownView,
  Menu,
  Notice,
  Platform,
  Plugin,
  TFile,
  WorkspaceLeaf,
  getLanguage,
  parseYaml,
} from 'obsidian';
import { setInterfaceLanguage } from './utils/i18n';
import { notify } from './utils/notify';
import { demoNoteContent, demoNotePath } from './core/DemoNote';
import { BatchProcessingModal } from './BatchProcessingModal';
import {
  VideoSummarySettings,
  ProcessingMode,
  WebhookProfile,
  VideoInput,
  VideoKnowledgeArtifact,
  ProcessingResult,
  ProcessingHistory,
} from './types';
import {
  BACKEND_DEFAULT_MODEL_LABEL,
  DEFAULT_SETTINGS,
  DEFAULT_N8N_WEBHOOK_URL,
  DEFAULT_WEBHOOK_AUTH_HEADER,
  DEFAULT_HISTORY_LIMIT,
  LEGACY_DEFAULT_N8N_WEBHOOK_URL,
  LEGACY_N8N_WEBHOOK_URL,
  SUPPORTED_PLATFORMS,
  isFreshInstall,
  withDefaultSettings,
} from './constants';
import { saveFrameImages } from './core/BilibiliImages';
import { parseFrameImages } from './core/BilibiliRef';
import { isWebAddress, sameServer, type ConnectionCode } from './core/BackendSetup';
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
import { DEFAULT_VISUAL_MODEL, VisualReader } from './core/VisualReader';
import { BackendInstaller } from './core/BackendInstaller';
import { ChangeSignal } from './core/ChangeSignal';
import { targetForLine, targetMenuTitle, targetSettingName } from './core/SettingsMap';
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
import { statusClass, statusWord } from './views/backendText';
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
import { syncCourseIndexAtomic } from './core/CourseIndexWriter';
import { ReconnectRecordModal } from './modals/ReconnectRecordModal';
import { mergedTranscriptPart } from './core/MergedTranscript';

import { fire } from './utils/fire';
import { errorMessage } from './utils/errors';
import { asArray, asRecord, isRecord, type JsonRecord } from './utils/json';
import { withCssClass } from './utils/noteCssClass';
import { normalizeSuccessStatusText } from './utils/successStatus';
import {
  LEGACY_PLUGIN_IDS,
  isHistoryEntry,
  isWebhookEntry,
  mergeHistory,
  mergeWebhookHistory,
  salvageSettingsJson,
} from './core/LegacyData';
import { tr } from './utils/i18n';
import { followRename, resolveHistoryPath, type HistoryLookup } from './core/HistoryLinks';
import { VideoSummarySettingTab } from './views/SettingsTab';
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

  private async updateVideoInfoOnly(editor: Editor, view: MarkdownView, forceRename: boolean) {
    try {
      const file = view.file;
      if (!file) {
        notify('无法获取当前文件', 'Cannot get the current file');
        return;
      }

      const content = await this.app.vault.read(file);
      const videoInput = this.noteProcessor.buildVideoInput(content);
      const origin = this.noteProcessor.readOrigin(content);

      if (!videoInput.url && !videoInput.localFile) {
        notify(
          '当前笔记中没有找到视频链接或本地文件名',
          'No video link or local file name in this note',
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
      notify(
        `更新视频信息失败: ${this.formatErrorForNotice(error)}`,
        `Could not update the video info: ${this.formatErrorForNotice(error)}`,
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
        notify('已重新连接', 'Reconnected');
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
        notify('无法获取当前文件', 'Cannot get the current file');
        return;
      }

      // 直接重新处理文件
      await this.processFile(file);
    } catch (error) {
      notify(
        `重新处理失败: ${this.formatErrorForNotice(error)}`,
        `Could not process again: ${this.formatErrorForNotice(error)}`,
        8000,
      );
    }
  }

  private async quickProcessCurrentNote(editor: Editor, view: MarkdownView, mode: ProcessingMode) {
    try {
      const file = view.file;
      if (!file) {
        notify('无法获取当前文件', 'Cannot get the current file');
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
        notify(
          '当前笔记中没有找到视频链接、文稿内容或本地文件名',
          'No video link, transcript or local file name in this note',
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
      notify(
        `处理失败: ${this.formatErrorForNotice(error)}`,
        `Processing failed: ${this.formatErrorForNotice(error)}`,
        8000,
      );
    }
  }

  private async processFullTextAsTranscript(editor: Editor, view: MarkdownView) {
    try {
      const file = view.file;
      if (!file) {
        notify('无法获取当前文件', 'Cannot get the current file');
        return;
      }

      // 获取全文本
      const fullText = editor.getValue();
      if (!fullText.trim()) {
        notify('笔记中没有发现任何文本内容', 'The note has no text');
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
      notify(
        `处理启动失败: ${this.formatErrorForNotice(error)}`,
        `Could not start: ${this.formatErrorForNotice(error)}`,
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
        notify('没有找到待处理的视频笔记', 'No pending video notes found');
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
      notify(
        `批量处理失败: ${this.formatErrorForNotice(error)}`,
        `Batch processing failed: ${this.formatErrorForNotice(error)}`,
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
      notify('处理历史已清理', 'Processing history cleared');
    } catch (error) {
      notify(
        `清理历史失败: ${errorMessage(error)}`,
        `Could not clear the history: ${errorMessage(error)}`,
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
        notify(
          `${label} 连接成功（${result.durationMs ?? 0}ms）`,
          `${label} connected (${result.durationMs ?? 0} ms)`,
        );
      } else {
        const hint = result.hint
          ? tr(`\n建议: ${result.hint}`, `\nSuggestion: ${result.hint}`)
          : '';
        notify(
          `${label} 连接失败: ${result.error || '未知错误'}${hint}`,
          `${label} connection failed: ${result.error || 'unknown error'}${hint}`,
          8000,
        );
      }
    } catch (error) {
      notify(
        `连接失败: ${this.api.formatUserFacingError(error)}`,
        `Connection failed: ${this.api.formatUserFacingError(error)}`,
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
      notify(
        `“${file.basename}”里没有找到支持的视频链接`,
        `No supported video link in "${file.basename}"`,
      );
      return;
    }
    const view = await this.activateView();
    view?.prefillInput(urls.join('\n'));
    notify(
      `已把 ${urls.length} 个视频链接放进侧栏，选好模式后点“开始”`,
      `Put ${urls.length} video links into the side panel; pick a mode and press Start`,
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
      notify(
        `Video Summary：设置文件损坏（同步冲突），已救回 ${salvage.history.length} 条处理记录和 ${salvage.webhookHistory.length} 条结果，原文件另存为 data.corrupt-*.json。`,
        `Video Summary: the settings file was damaged by a sync conflict. Recovered ${salvage.history.length} job records and ${salvage.webhookHistory.length} results; the original is saved as data.corrupt-*.json.`,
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
      notify(
        `Video Summary：已从旧版插件目录（${folder}）导入设置、${history.length} 条处理记录和 ${webhookHistory.length} 条结果。确认无误后可停用并删除旧版。`,
        `Video Summary: imported settings, ${history.length} job records and ${webhookHistory.length} results from the old plugin folder (${folder}). Once everything looks right, disable and delete the old version.`,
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

    const normalizedSuccessStatus = normalizeSuccessStatusText(this.settings.successStatusValue);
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
    notify(
      `Video Summary：另一台设备保存的鉴权 Secret 和这台钥匙串里的不一样（${names}）。这台继续用自己的；如果服务器换过 Secret，请在设置里重新填。`,
      `Video Summary: another device saved a different auth secret than this device's Keychain has (${names}). This device keeps using its own; if the server has a new secret, enter it in settings.`,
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
    notify(
      `Video Summary：${file} 保存后读回来不一致，可能是磁盘或同步出了问题。插件会继续重试，请先别删插件文件夹。`,
      `Video Summary: ${file} did not read back as saved, perhaps a disk or sync problem. The plugin keeps retrying; do not delete the plugin folder for now.`,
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
      notify(
        '地址不完整，没有保存，仍用原来的地址。请填以 http:// 或 https:// 开头的完整地址。',
        'The address is not complete, so it was not saved and the earlier one stays. Enter a full address starting with http:// or https://.',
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
        notify(
          '地址换成了另一台服务器，原来的鉴权 Secret 已清空，没有发过去。请填新服务器的 Secret。',
          'The address is another server now, so its auth secret was cleared and not sent there. Enter the secret of the new server.',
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
      notify('未找到对应的 webhook 配置', 'Webhook configuration not found');
      return null;
    }

    this.settings.activeWebhookId = profileId;
    this.settings.n8nWebhookUrl = profile.url;
    this.initializeApiInstance(profile.url);
    await this.saveSettings();

    if (!options.silent) {
      notify(
        `已切换到 ${profile.name || profile.url}`,
        `Switched to ${profile.name || profile.url}`,
      );
    }

    return profile;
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

  private getProcessingStatus(content: string): string | null {
    return VideoUtils.getProcessingStatus(content);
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
      notify(
        `处理失败: ${finished.error || '未知错误'}`,
        `Processing failed: ${finished.error || 'unknown error'}`,
        8000,
      );
      throw new Error(finished.error || '处理失败');
    }
    if (finished.state === 'cancelled') {
      notify('处理已取消', 'Processing cancelled');
      return;
    }
    if (finished.state === 'review') {
      notify(
        `${this.getModeDisplayText(mode)}已就绪，去侧栏确认写入`,
        `${this.getModeDisplayText(mode)} ready; confirm writing it in the side panel`,
        6000,
      );
      return;
    }
    notify(`${this.getModeDisplayText(mode)}完成`, `${this.getModeDisplayText(mode)} done`);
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

  private async markAsExcluded(editor: Editor, view: MarkdownView) {
    try {
      const file = view.file;
      if (!file) {
        notify('无法获取当前文件', 'Cannot get the current file');
        return;
      }

      // 设置状态为排除
      await this.noteProcessor.setProcessingStatus(file, 'excluded');
      notify('已标记为非视频笔记', 'Marked as not a video note');
    } catch (error) {
      notify(
        `标记为非视频笔记失败: ${errorMessage(error)}`,
        `Could not mark it: ${errorMessage(error)}`,
      );
    }
  }

  async openLearningReviewForFile(file: TFile): Promise<void> {
    try {
      const artifactId = await this.artifactIdForFile(file);
      if (!artifactId) {
        notify(
          '当前笔记还没有持久化视频工件，请先处理一次。',
          'This note has no saved video artifact yet; process it once first.',
          6000,
        );
        return;
      }
      const artifact = await this.artifactStore.load(artifactId);
      const learningCount =
        (artifact.learning?.flashcards?.length || 0) + (artifact.learning?.questions?.length || 0);
      if (learningCount === 0) {
        notify(
          '这份工件没有学习卡；重新处理时开启“生成学习练习”。',
          'This artifact has no learning cards; turn on "Generate learning exercises" and process it again.',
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
            notify('这条证据没有可靠时间点', 'This evidence has no reliable timestamp');
            return;
          }
          const view = await this.activateView();
          const notePath = this.noteRecords.noteFor(artifact.artifact_id) ?? file.path;
          view?.openArtifact(notePath, artifact.artifact_id, target.start);
        },
      }).open();
    } catch (error) {
      notify(
        `打开学习复习失败：${this.formatErrorForNotice(error)}`,
        `Could not open the review: ${this.formatErrorForNotice(error)}`,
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
        notify('当前没有到期的视频学习卡。', 'No video learning cards are due.');
        return;
      }

      const total = candidates.reduce((sum, item) => sum + item.dueCount, 0);
      notify(
        `共有 ${candidates.length} 个视频、${total} 张学习卡到期。`,
        `${candidates.length} videos, ${total} cards due.`,
        5000,
      );
      const openAt = (index: number) => {
        const candidate = candidates[index];
        if (!candidate) {
          notify('本轮到期复习已完成。', 'All due reviews done.');
          return;
        }
        new LearningReviewModal(this.app, {
          store: this.learningStore,
          artifact: candidate.artifact,
          mode: 'due',
          noteFor: (id) => this.noteRecords.noteFor(id),
          onOpenEvidence: async (artifact, target) => {
            if (target.start === null) {
              notify('这条证据没有可靠时间点', 'This evidence has no reliable timestamp');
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
            notify(
              '工件原笔记已不存在，无法定位播放器。',
              "The artifact's original note is gone; cannot find the player.",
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
      notify(
        `打开到期复习失败：${this.formatErrorForNotice(error)}`,
        `Could not open the due review: ${this.formatErrorForNotice(error)}`,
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
        notify('当前笔记没有可复现工件。', 'This note has no reproducible artifact.', 6000);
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
      notify(
        '已提交无源重处理：本地文稿会重新总结，校验过的旧证据作为缺失回退；不会下载来源，结果使用当前后端配置。',
        'Sent for source-free reprocessing: the local transcript is summarised again and checked old evidence is kept as a fallback; nothing is downloaded and the current backend settings are used.',
        9000,
      );
      const finished = await this.jobs.waitFor(job.id);
      if (finished?.state === 'error') {
        throw new Error(finished.error || '可复现重处理失败');
      }
    } catch (error) {
      notify(
        `可复现重处理失败：${this.formatErrorForNotice(error)}`,
        `Reproducible reprocessing failed: ${this.formatErrorForNotice(error)}`,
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
        notify(
          '协议调用 video-summary 缺少 URL 或 local_file 参数',
          'The video-summary link is missing a URL or local_file',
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
        notify(
          '已捕获到收件箱；当前自动处理只支持 YouTube、哔哩哔哩、抖音、抖音国际版和小红书链接，通用 URL 未发送到后端。',
          'Captured to the inbox. Automatic processing supports YouTube, Bilibili, Douyin, TikTok and Xiaohongshu links only, so this URL was not sent.',
          8000,
        );
        return;
      }
      if (localFile) {
        if (!isSupportedLocalMediaPath(localFile)) {
          notify(
            '已捕获到收件箱；该本地路径不是受支持的音视频文件，未读取或发送。',
            'Captured to the inbox. This local path is not a supported media file and was not read or sent.',
            8000,
          );
          return;
        }
        notify(
          '已捕获到收件箱；后端读不到电脑上的绝对路径。请先把文件复制到后端文件夹的 uploads 里，再用文件名提交。',
          "Captured to the inbox. The backend cannot read absolute paths on your computer: copy the file into the backend's uploads folder and submit its name.",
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
          notify(
            '已保留在视频收件箱；本地文件未读取或发送。',
            'Kept in the video inbox; the local file was not read or sent.',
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
        notify('该来源已经在处理，本次没有重复提交。', 'Already processing; not sent twice.', 5000);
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
      notify(
        `video-summary 协议处理失败: ${this.formatErrorForNotice(error)}`,
        `video-summary link failed: ${this.formatErrorForNotice(error)}`,
        8000,
      );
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
