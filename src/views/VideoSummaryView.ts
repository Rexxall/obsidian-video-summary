import { ItemView, TFile, WorkspaceLeaf } from 'obsidian';
import { relinkVideoJobs } from '../utils/NoteOutput';
import VideoSummaryPlugin from '../main';
import { DetailRef, PanelTab, ViewContext, ViewState } from './context';
import type { VideoKnowledgeArtifact } from '../types';
import { refreshContextStrip, renderActionBar } from './panels/ActionBar';
import { followLiveText, renderJobsPanel, tickClocks } from './panels/JobsPanel';
import { revealNoBackendCard } from './panels/NoBackendCard';
import {
  disconnectLibraryCoverObserver,
  renderLibraryPanel,
  resetLibraryPaging,
  watchLibrary,
} from './panels/LibraryPanel';
import { renderDetailPanel } from './panels/DetailPanel';
import { holdFocus, part, redraw } from './redraw';
import { caughtText, segmented, toast } from './ui';

import { fire } from '../utils/fire';
import { tr } from '../utils/i18n';
export const VIDEO_SUMMARY_VIEW_TYPE = 'video-summary-view';

export class VideoSummaryView extends ItemView {
  private state: ViewState;
  private actionHeaderEl: HTMLElement | null = null;
  private panelEl: HTMLElement | null = null;
  private unsubscribe: Array<() => void> = [];
  private renderQueued = false;
  private tickTimer: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastActiveFilePath = '';
  private panelCleanup: Array<() => void> = [];
  private headerCleanup: Array<() => void> = [];

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: VideoSummaryPlugin,
  ) {
    super(leaf);
    this.state = {
      inputDraft: '',
      transcriptDraft: '',
      localFileDraft: '',
      tab: plugin.settings.activePanelTab || 'jobs',
      detail: null,
      detailTab: 'auto',
      librarySearch: '',
      libraryFilter: (plugin.settings.statusFilterValue as ViewState['libraryFilter']) || 'all',
      librarySort: plugin.settings.fileListSortBy || 'mtime-desc',
      ignoreCache: false,
      advancedOpen: false,
      partsEnabled: false,
      partsStart: 1,
      partsEnd: 5,
    };
  }

  getViewType(): string {
    return VIDEO_SUMMARY_VIEW_TYPE;
  }

  getDisplayText(): string {
    return tr('视频总结', 'Video summary', 'Video Summary');
  }

  getIcon(): string {
    return 'video';
  }

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1] as HTMLElement;
    container.empty();
    container.addClass('video-summary-view', 'ap', 'ap-view');
    this.applySignature();
    this.resizeObserver?.disconnect();
    this.resizeObserver = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? container.clientWidth;
      container.toggleClass('is-narrow', width <= 520);
      container.toggleClass('is-tiny', width <= 260);
      container.toggleClass('is-short', (entry?.contentRect.height ?? 0) < 520);
    });
    this.resizeObserver.observe(container);
    container.toggleClass('is-narrow', container.clientWidth <= 520);
    container.toggleClass('is-tiny', container.clientWidth <= 260);

    // A row whose action buttons have keyboard focus hides its status pill, as on hover
    const markActionsFocus = (event: FocusEvent, focused: boolean) => {
      const actions = (event.target as HTMLElement).closest('.vs-row-actions');
      if (!actions) return;
      if (!focused && actions.contains(event.relatedTarget as Node | null)) return;
      actions.closest('.vs-row')?.toggleClass('is-actions-focused', focused);
    };
    this.registerDomEvent(container, 'focusin', (event) => markActionsFocus(event, true));
    this.registerDomEvent(container, 'focusout', (event) => markActionsFocus(event, false));

    this.actionHeaderEl = container.createDiv({ cls: 'vs-top' });
    this.panelEl = container.createDiv({ cls: 'vs-panels' });

    const redrawSoon = () => this.schedulePanelRender();
    this.unsubscribe.push(
      this.plugin.jobs.subscribe(redrawSoon),
      this.plugin.noteIndex.subscribe(redrawSoon),
    );
    // 只在真的换了笔记时重画顶部，点侧栏内部不触发重建
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', () => {
        const path = this.app.workspace.getActiveFile()?.path ?? '';
        if (path === this.lastActiveFilePath) return;
        this.lastActiveFilePath = path;
        // Only the current-note card follows the open note; the lists below do not, and
        // rebuilding a library of hundreds of notes on every switch made opening notes stutter.
        nextFrame(() => this.refreshStrip());
      }),
    );

    // 只在有任务在跑时开计时器刷新"已用 xx"，空闲时不空转
    this.tickTimer = window.setInterval(() => {
      if (this.panelEl && this.plugin.jobs.getActive().length > 0) tickClocks(this.panelEl);
    }, 1000);

    this.renderAll();
  }

  /** Signature layer: the panel's one number in serif italic, as the setting says. */
  applySignature() {
    (this.containerEl.children[1] as HTMLElement | undefined)?.toggleClass(
      'ap-signed',
      this.plugin.settings.serifNumbers !== false,
    );
  }

  async onClose(): Promise<void> {
    disconnectLibraryCoverObserver();
    dropAll(this.headerCleanup);
    this.unsubscribe.splice(0).forEach((off) => off());
    if (this.tickTimer !== null) window.clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    dropAll(this.panelCleanup);
    // A redraw still waiting for its frame finds nothing to draw in.
    this.panelEl = null;
    this.actionHeaderEl = null;
  }

  /** 把一批链接放进添加框，由用户选模式后再点开始。 */
  prefillInput(text: string): void {
    this.state.inputDraft = text;
    this.state.detail = null;
    this.renderAll();
  }

  /** The Jobs tab, where the card for work that needs a backend is. */
  showJobs(): void {
    this.state.tab = 'jobs';
    this.state.detail = null;
    this.renderPanels();
    revealNoBackendCard(this.panelEl);
  }

  /** Open a persisted artifact and optionally seek its synchronized reader. */
  openArtifact(notePath: string, artifact: VideoKnowledgeArtifact, seekSeconds?: number): void {
    const artifactId = artifact.artifact_id;
    const open = this.state.openVideo;
    if (
      open &&
      open.artifactId === artifactId &&
      open.transcriptHash === artifact.provenance.transcript_hash &&
      typeof seekSeconds === 'number' &&
      Number.isFinite(seekSeconds)
    ) {
      open.jump(Math.max(0, seekSeconds));
      return;
    }
    this.state.tab = 'library';
    this.state.detail = { kind: 'note', path: notePath, artifactId };
    this.state.readerSeekSeconds =
      typeof seekSeconds === 'number' && Number.isFinite(seekSeconds)
        ? Math.max(0, seekSeconds)
        : undefined;
    // A time pressed in the note opens on the words spoken then.
    this.state.detailTab = this.state.readerSeekSeconds === undefined ? 'auto' : 'transcript';
    this.renderPanels();
  }

  private context(): ViewContext {
    return {
      plugin: this.plugin,
      state: this.state,
      renderPanels: () => this.renderPanels(),
      refresh: () => this.schedulePanelRender(),
      renderAll: () => this.renderAll(),
      openNote: (path: string) => this.openNote(path),
      openDetail: (ref: DetailRef) => {
        this.state.detail = ref;
        this.state.detailTab = 'auto';
        this.renderPanels();
      },
      closeDetail: () => {
        this.state.detail = null;
        this.renderPanels();
      },
      submitOptions: () => {
        const { settings } = this.plugin;
        return {
          mode: settings.defaultMode,
          language: settings.defaultLanguage,
          useCache: settings.enableCache && !this.state.ignoreCache,
          previewBeforeWrite: settings.previewBeforeWrite === true,
          processingDepth: settings.defaultProcessingDepth,
          contentType: settings.defaultContentType,
          autoRoute: settings.autoRouteContent,
          attentionAssessment: settings.attentionAssessmentEnabled,
          generateLearning: settings.generateLearningArtifacts,
        };
      },
      registerPanelCleanup: (cleanup) => void this.panelCleanup.push(cleanup),
      registerHeaderCleanup: (cleanup) => void this.headerCleanup.push(cleanup),
    };
  }

  private renderAll() {
    if (!this.actionHeaderEl) return;
    this.syncHeaderVisibility();
    this.renderHeaderNow();
    this.renderPanels();
  }

  private headerSettings = '';

  /** The settings the bar shows; not what ran before or how the lists are set. */
  private settingsNow(): string {
    const past = [
      'history',
      'webhookHistory',
      'activePanelTab',
      'statusFilterValue',
      'fileListSortBy',
    ];
    const settings = JSON.stringify(this.plugin.settings, (key, value: unknown) =>
      past.includes(key) ? undefined : value,
    );
    return `${this.plugin.liteReady()}${settings}`;
  }

  /**
   * The bar follows the open note in one row only; what is typed above it stays. Settings changed
   * on their own page are drawn into the whole bar.
   */
  private refreshStrip() {
    const header = this.actionHeaderEl;
    if (!header || header.hasAttribute('hidden')) return;
    if (this.headerSettings !== this.settingsNow()) this.renderHeaderNow();
    else refreshContextStrip(header, this.context());
  }

  /** The bar changed while hidden (library or detail page); draw it when it shows again. */
  private headerStale = false;

  /**
   * Draws the top bar. While it is hidden nothing is drawn: switching notes on the library page
   * used to rebuild the hidden input box, and its height measurement forced a layout on every
   * note open. Each draw first drops the listeners the previous one added.
   */
  private renderHeaderNow() {
    const header = this.actionHeaderEl;
    if (!header) return;
    if (header.hasAttribute('hidden')) {
      this.headerStale = true;
      return;
    }
    this.headerStale = false;
    this.headerSettings = this.settingsNow();
    dropAll(this.headerCleanup);
    holdFocus(header, () => {
      header.empty();
      renderActionBar(header, this.context());
    });
  }

  private syncHeaderVisibility() {
    // 设计稿的笔记库与详情都是独立页面：只在任务页保留顶部输入区。
    this.actionHeaderEl?.toggleAttribute(
      'hidden',
      this.state.tab === 'library' || this.state.detail !== null,
    );
  }

  private schedulePanelRender() {
    if (this.renderQueued) return;
    this.renderQueued = true;
    nextFrame(() => {
      this.renderQueued = false;
      // Jobs and the note index change all the time; redrawing an open result for that would
      // restart its video and lose the place in the transcript.
      if (this.state.detail && this.detailDrawn === this.detailKey()) {
        this.state.redrawBar?.();
        return;
      }
      this.renderPanels();
    });
  }

  private detailDrawn = '';

  /** What an open detail page shows, so a change elsewhere does not redraw it. */
  private detailKey(): string {
    const ref = this.state.detail;
    if (!ref) return '';
    if (ref.kind === 'note') {
      const exists = this.app.vault.getAbstractFileByPath(ref.path) instanceof TFile;
      return JSON.stringify([ref, exists]);
    }
    const job = ref.kind === 'job' ? this.plugin.jobs.get(ref.id) : undefined;
    // Only a finished job stands still.
    if (!job?.result || (job.state !== 'success' && job.state !== 'review')) return '';
    return JSON.stringify([ref, job.endedAt]);
  }

  private pageDrawn = '';

  /** The page that is open, when it can be updated in place; '' for one with a video. */
  private pageKey(): string {
    const ref = this.state.detail;
    if (!ref) return this.state.tab;
    const job = ref.kind === 'job' ? this.plugin.jobs.get(ref.id) : undefined;
    return job && (!job.result || job.state === 'error') ? `job:${job.id}` : '';
  }

  private renderPanels() {
    const panel = this.panelEl;
    if (!panel) return;
    const { scrollTop } = panel;
    const page = this.pageKey();
    const samePage = page !== '' && page === this.pageDrawn;
    this.pageDrawn = page;
    dropAll(this.panelCleanup);
    disconnectLibraryCoverObserver();
    if (!samePage) panel.empty();

    this.syncHeaderVisibility();
    this.containerEl.children[1]?.toggleClass('is-detail', this.state.detail !== null);
    this.detailDrawn = '';
    if (this.actionHeaderEl && !this.actionHeaderEl.hasAttribute('hidden')) {
      if (this.headerStale) this.renderHeaderNow();
      else this.refreshStrip();
    }

    if (this.state.detail) {
      if (!samePage) panel.scrollTop = 0;
      const fresh = page ? createDiv() : panel;
      renderDetailPanel(fresh, this.context());
      if (page) redraw(panel, fresh);
      this.detailDrawn = this.detailKey() || 'live';
      return;
    }

    const inLibrary = this.state.tab === 'library';
    const fresh = createDiv();
    this.renderTabs(fresh);
    const body = part(fresh.createDiv({ cls: 'vs-panel-body' }));
    if (inLibrary) renderLibraryPanel(body, this.context(), panel);
    else renderJobsPanel(body, this.context());
    redraw(panel, fresh);
    if (inLibrary) watchLibrary(panel, this.context());
    else followLiveText(panel, this.context());
    panel.scrollTop = scrollTop;
  }

  private renderTabs(panel: HTMLElement) {
    const activeCount =
      this.plugin.jobs.getActive().length + this.plugin.jobs.countByState('review');
    const tabs: Array<{ value: PanelTab; label: string; count?: string }> = [
      {
        value: 'jobs',
        label: tr('任务', 'Jobs', 'ジョブ'),
        count: activeCount > 0 ? String(activeCount) : undefined,
      },
      {
        value: 'library',
        label: tr('笔记库', 'Library', 'ライブラリ'),
        count: String(this.plugin.noteIndex.getAll().length),
      },
    ];

    segmented(
      part(panel.createDiv({ cls: 'vs-tab-row ap-bar-glass' })),
      tabs,
      this.state.tab,
      fire(async (value) => {
        this.state.tab = value;
        this.plugin.settings.activePanelTab = value;
        await this.plugin.saveSettings();
        if (value === 'library') resetLibraryPaging();
        this.renderPanels();
      }),
    );
  }

  private async openNote(path: string) {
    let file = this.app.vault.getAbstractFileByPath(path);
    // A task finished before a rename can still point at the old filename.
    if (!(file instanceof TFile)) {
      const job = this.plugin.jobs.getAll().find((item) => item.notePath === path);
      const artifactId = job?.result?.artifact?.artifact_id || job?.input?.artifactId;
      if (artifactId) {
        try {
          const artifact = await this.plugin.artifactStore.load(artifactId);
          const resolved = artifact?.source?.note_path;
          if (resolved) file = this.app.vault.getAbstractFileByPath(resolved);
          if (file instanceof TFile) relinkVideoJobs(this.plugin.jobs, path, file);
        } catch {
          // Missing artifact: fall through to the notice below.
        }
      }
    }
    if (!(file instanceof TFile)) {
      toast(
        '笔记已移动或重命名，请从笔记库打开。',
        'The note was moved or renamed; open it from the library.',
        'ノートが移動または名前変更されています。ライブラリから開いてください。',
      );
      return;
    }
    try {
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.openFile(file, { active: true });
      await this.app.workspace.revealLeaf(leaf);
    } catch (error) {
      toast(
        `打开笔记失败：${caughtText(error)}`,
        `Could not open the note: ${caughtText(error)}`,
        `ノートを開けませんでした：${caughtText(error)}`,
      );
    }
  }
}

/** Runs and forgets the clean-ups; one that throws does not keep the others from running. */
function dropAll(cleanups: Array<() => void>) {
  cleanups.splice(0).forEach((cleanup) => {
    try {
      cleanup();
    } catch (error) {
      console.error('[Video Summary] panel cleanup failed', error);
    }
  });
}

/**
 * The next frame, or a moment later when there is none: Obsidian behind another window (the
 * browser, while ⌘⇧S sends a video) gets no animation frames, and a card drawn only on one
 * stayed at "writing the note" after the note was done.
 */
function nextFrame(draw: () => void) {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    window.clearTimeout(timer);
    draw();
  };
  const timer = window.setTimeout(once, 250);
  window.requestAnimationFrame(once);
}
