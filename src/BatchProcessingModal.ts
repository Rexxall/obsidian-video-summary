import { App, Modal, Setting, TFile, parseYaml, setIcon } from 'obsidian';
import VideoSummaryPlugin from './main';
import { ProcessingMode, SupportedLanguage, BatchProgress, ProcessingResult } from './types';
import { LANGUAGE_OPTIONS, processingModes } from './constants';
import { NoteProcessor } from './utils/NoteProcessor';
import type { NoteOrigin } from './core/NoteOrigin';
import { PlaylistInfo, PlaylistProcessor, canonicalizeVideoUrl } from './utils/PlaylistProcessor';
import {
  MenuItemSpec,
  caughtText,
  configChip,
  iconButton,
  plainButton,
  segmented,
  showMenu,
  statusPill,
  toast,
} from './views/ui';
import { platformLabel } from './core/NoteIndex';
import { CourseStore, CourseManifest, summarizeCourseProgress } from './core/CourseStore';
import {
  CourseImportResult,
  compileCourseImport,
  courseIndexBaseName,
} from './core/CourseCompiler';
import { NoteFactory } from './core/NoteFactory';
import { syncCourseIndexAtomic } from './core/CourseIndexWriter';
import { fire } from './utils/fire';
import { tr } from './utils/i18n';
import { VideoUtils } from './utils/VideoUtils';
import { frontmatterBlock } from './core/FrontmatterBlock';
import { playlistItemStatus } from './core/PlaylistStatus';

const DAY = 24 * 60 * 60 * 1000;
const FILTER_DAYS: Record<string, number> = { today: 1, week: 7, month: 30 };

export class BatchProcessingModal extends Modal {
  private noteProcessor: NoteProcessor;
  private noteFactory: NoteFactory;
  private courseStore: CourseStore;

  private mode: ProcessingMode = 'summary';
  private language: SupportedLanguage;
  private selectedFiles: TFile[] = [];
  private allVideoFiles: TFile[] = [];
  private playlistInfo: PlaylistInfo | null = null;
  private courseImport: CourseImportResult | null = null;
  private selectedPlaylistKeys = new Set<string>();
  private processingMode: 'files' | 'playlist' = 'files';
  private playlistUrl = '';
  private progress: BatchProgress = {
    total: 0,
    completed: 0,
    failed: 0,
    current: '',
    status: 'idle',
  };

  private progressEl?: HTMLElement;
  private fileListEl!: HTMLElement;
  private countEl!: HTMLElement;
  private startLabelEl!: HTMLElement;
  private playlistEl!: HTMLElement;

  // 筛选条件
  private statusFilter = 'all'; // all, pending, error, processed
  private folderFilter = 'all';
  private dateFilter = 'all'; // all, today, week, month
  private searchFilter = '';
  private missingInfoOnly = false;

  constructor(
    app: App,
    private plugin: VideoSummaryPlugin,
  ) {
    super(app);
    this.noteProcessor = plugin.createNoteProcessor();
    this.noteFactory = new NoteFactory(app);
    this.courseStore = plugin.courseStore;
    // The output language the person chose in settings (a new install takes the interface language).
    this.language = plugin.settings.defaultLanguage || 'zh';
  }

  onOpen() {
    // The header draws its own close button, so Obsidian's is hidden
    this.modalEl.addClass('ap', 'ap-modal', 'vs-has-own-close');
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('batch-processing-modal', 'vs-modal');

    // 标题居中：左边留一个与关闭按钮等宽的空位
    const header = contentEl.createDiv({ cls: 'vs-modal-header is-centered' });
    header.createSpan({ cls: 'vs-modal-header-spacer' });
    header.createSpan({
      text: tr('批量处理', 'Batch processing', '一括処理'),
      cls: 'vs-modal-title',
    });
    const closeBtn = header.createEl('button', {
      cls: 'vs-icon-btn',
      attr: { type: 'button', 'aria-label': tr('关闭', 'Close', '閉じる') },
    });
    setIcon(closeBtn, 'x');
    closeBtn.addEventListener('click', () => this.close());

    const bodyEl = contentEl.createDiv({ cls: 'vs-modal-body' });

    segmented(
      bodyEl,
      [
        {
          value: 'files' as const,
          label: tr('本地笔记文件', 'Notes in this vault', 'この保管庫のノート'),
          icon: 'files',
        },
        {
          value: 'playlist' as const,
          label: tr('导入视频课程', 'Import a video course', '動画コースを取り込む'),
          icon: 'list-video',
        },
      ],
      this.processingMode,
      (value) => {
        this.processingMode = value;
        this.updateModeDisplay();
      },
    );

    const chipRow = bodyEl.createDiv({ cls: 'vs-chip-row' });
    configChip(
      chipRow,
      tr('处理模式', 'Processing mode', '処理モード'),
      processingModes().find((item) => item.value === this.mode)?.label ?? '',
      processingModes().map((item) => ({
        title: item.label,
        onClick: () => {
          this.mode = item.value as ProcessingMode;
          this.onOpen();
        },
      })),
    );
    configChip(
      chipRow,
      tr('输出语言', 'Output language', '出力言語'),
      LANGUAGE_OPTIONS.find((item) => item.value === this.language)?.label || this.language,
      LANGUAGE_OPTIONS.map((item) => ({
        title: item.label,
        onClick: () => {
          this.language = item.value as SupportedLanguage;
          this.onOpen();
        },
      })),
    );

    this.drawFileSection(bodyEl.createDiv({ cls: 'batch-file-selection' }));
    this.drawPlaylistSection(bodyEl.createDiv({ cls: 'batch-playlist-selection' }));
    this.progressEl = bodyEl.createDiv({ cls: 'batch-progress' });
    this.progressEl.hide();
    this.drawFooter(contentEl.createDiv({ cls: 'vs-modal-footer' }));

    this.updateModeDisplay();
    void this.scanVideoFiles();
  }

  private drawFileSection(section: HTMLElement) {
    const filters = section.createDiv({ cls: 'vs-modal-filters' });
    const search = filters.createDiv({ cls: 'vs-search' });
    setIcon(search.createSpan({ cls: 'vs-search-icon' }), 'search');
    const searchInput = search.createEl('input', {
      cls: 'vs-search-input',
      attr: {
        type: 'text',
        placeholder: tr('搜索文件名…', 'Search file names…', 'ファイル名で検索…'),
        value: this.searchFilter,
      },
    });
    searchInput.addEventListener(
      'input',
      fire(async () => {
        this.searchFilter = searchInput.value.toLowerCase();
        await this.renderFileList();
      }),
    );

    // 状态、文件夹、时间合成一个筛选胶囊，菜单里分三组
    const statusLabels: Record<string, string> = {
      all: tr('全部状态', 'All statuses', 'すべての状態'),
      pending: tr('待处理', 'Pending', '未処理'),
      error: tr('处理失败', 'Failed', '失敗'),
      processed: tr('已处理', 'Processed', '処理済み'),
    };
    const dateLabels: Record<string, string> = {
      all: tr('全部时间', 'Any time', 'すべての期間'),
      today: tr('今天', 'Today', '今日'),
      week: tr('本周', 'This week', '今週'),
      month: tr('本月', 'This month', '今月'),
    };
    const applied = [
      this.statusFilter !== 'all' ? statusLabels[this.statusFilter] : '',
      this.folderFilter !== 'all' ? this.folderFilter.split('/').pop() || this.folderFilter : '',
      this.dateFilter !== 'all' ? dateLabels[this.dateFilter] : '',
    ].filter(Boolean);
    // The labels change with the filter, and all state is on the instance: draw the dialog again.
    const pick = (apply: () => void) => async () => {
      apply();
      await this.renderFileList();
      this.onOpen();
    };
    const choices = (
      labels: Record<string, string>,
      current: string,
      choose: (value: string) => void,
      grouped = true,
    ): MenuItemSpec[] =>
      Object.entries(labels).map(([value, title], index) => ({
        title,
        checked: current === value,
        separatorBefore: grouped && index === 0,
        onClick: pick(() => choose(value)),
      }));
    const pill = filters.createEl('button', {
      cls: `vs-filter-pill${applied.length ? ' is-active' : ''}`,
      attr: { type: 'button' },
    });
    pill.createSpan({ text: applied.join(' · ') || tr('筛选', 'Filter', '絞り込み') });
    setIcon(pill.createSpan({ cls: 'vs-chip-caret' }), 'chevron-down');
    pill.addEventListener('click', (event) => {
      event.preventDefault();
      const folders = [
        ['all', tr('全部文件夹', 'All folders', 'すべてのフォルダ')],
        ...this.collectFolders().map((folder) => [folder, folder]),
      ];
      showMenu(event, [
        ...choices(statusLabels, this.statusFilter, (value) => (this.statusFilter = value), false),
        ...choices(
          Object.fromEntries(folders) as Record<string, string>,
          this.folderFilter,
          (value) => (this.folderFilter = value),
        ),
        ...choices(dateLabels, this.dateFilter, (value) => (this.dateFilter = value)),
      ]);
    });

    // 列表头：左边已选数，右边“…”里是全选、清空、按状态选
    const quickRow = section.createDiv({ cls: 'vs-modal-quick' });
    this.countEl = quickRow.createSpan({ cls: 'vs-quick-count' });
    quickRow.createSpan({ cls: 'vs-quick-spacer' });
    iconButton(quickRow, 'more-horizontal', tr('选择', 'Select', '選択'), (event) =>
      showMenu(event, [
        {
          title: tr('全选', 'Select all', 'すべて選択'),
          icon: 'check-check',
          onClick: () => this.selectAllVisible(),
        },
        {
          title: tr('清空', 'Clear', '選択を解除'),
          icon: 'x',
          onClick: () => this.select([]),
        },
        {
          title: tr('选择待处理', 'Select pending', '未処理のノートを選択'),
          icon: 'circle-dashed',
          separatorBefore: true,
          onClick: () => this.selectByStatus('pending'),
        },
        {
          title: tr('选择失败', 'Select failed', '処理に失敗したノートを選択'),
          icon: 'circle-alert',
          onClick: () => this.selectByStatus('error'),
        },
        {
          title: tr(
            '只看缺少视频信息的',
            'Only notes missing video info',
            '動画情報のないノートのみ表示',
          ),
          checked: this.missingInfoOnly,
          separatorBefore: true,
          onClick: pick(() => (this.missingInfoOnly = !this.missingInfoOnly)),
        },
      ]),
    );

    this.fileListEl = section.createDiv({ cls: 'vs-modal-list' });
    this.renderLastBatch(section);
  }

  private drawPlaylistSection(section: HTMLElement) {
    new Setting(section)
      .setName(tr('课程来源链接', 'Course source link', 'コースの取り込み元リンク'))
      .setDesc(
        tr(
          '支持 YouTube 播放列表与哔哩哔哩合集/收藏夹；解析和导入不会调用 AI',
          'YouTube playlists and Bilibili collections or favourites; reading and importing them does not call the AI',
          'YouTube の再生リストと Bilibili のコレクション・お気に入りに対応しています。読み込みや取り込みに AI は使用しません。',
        ),
      )
      .addText((text) =>
        text
          .setPlaceholder(
            tr(
              'YouTube 播放列表或哔哩哔哩合集/收藏夹链接',
              'YouTube playlist or Bilibili collection/favourites link',
              'YouTube の再生リスト、または Bilibili のコレクション・お気に入りのリンク',
            ),
          )
          .setValue(this.playlistUrl)
          .onChange((value) => {
            this.playlistUrl = value;
          }),
      );
    plainButton(
      section,
      tr('预览增量', 'Preview changes', '変更内容をプレビュー'),
      () => this.parsePlaylist(),
      'vs-text-btn is-primary',
    );
    this.playlistEl = section.createDiv({ cls: 'batch-playlist-list' });
  }

  private drawFooter(footer: HTMLElement) {
    const parallel = (count: number) =>
      tr(`并发 ${count}`, `Parallel ${count}`, `同時実行数 ${count}`);
    const concurrency = footer.createEl('button', {
      text: parallel(this.plugin.settings.batchConcurrency),
      cls: 'vs-quick-chip',
      attr: {
        type: 'button',
        title: tr(
          '同时处理的最大数量',
          'Most items processed at the same time',
          '同時に処理できる最大件数',
        ),
      },
    });
    concurrency.addEventListener('click', (event) => {
      event.preventDefault();
      showMenu(
        event,
        [1, 2, 3, 4, 6, 8].map((value) => ({
          title: String(value),
          onClick: async () => {
            this.plugin.settings.batchConcurrency = value;
            this.plugin.jobs.setConcurrency(value);
            await this.plugin.saveSettings();
            concurrency.setText(parallel(value));
          },
        })),
      );
    });
    footer.createSpan({ cls: 'vs-quick-spacer' });
    plainButton(footer, tr('取消', 'Cancel', 'キャンセル'), () => this.close(), 'vs-text-btn');
    const start = footer.createEl('button', { cls: 'vs-primary-btn', attr: { type: 'button' } });
    setIcon(start.createSpan({ cls: 'vs-btn-icon' }), 'play');
    this.startLabelEl = start.createSpan();
    start.addEventListener(
      'click',
      fire(() => (this.processingMode === 'files' ? this.processFiles() : this.processPlaylist())),
    );
  }

  private collectFolders(): string[] {
    const folders = this.allVideoFiles.map((file) => file.parent?.path ?? '');
    return [...new Set(folders)]
      .filter((folder) => folder && folder !== '/')
      .sort()
      .slice(0, 60);
  }

  /** 上次批量的成败比例，数据来自 settings.history */
  private renderLastBatch(container: HTMLElement) {
    // 把结尾连续、时间相邻的记录当作同一批
    const recent = (this.plugin.settings.history || []).slice(-40).reverse();
    const timeOf = (index: number) => Date.parse(recent[index].time) || 0;
    const end = recent.findIndex(
      (_, index) => index > 0 && timeOf(index - 1) - timeOf(index) > 30 * 60 * 1000,
    );
    const batch = end < 0 ? recent : recent.slice(0, end);
    if (batch.length < 2) return;

    const success = batch.filter((record) => record.result === 'success').length;
    const failed = batch.length - success;

    const card = container.createDiv({ cls: 'vs-last-batch' });
    const row = card.createDiv({ cls: 'vs-last-batch-row' });
    row.createSpan({
      text: tr(
        `上次批量 · ${batch.length} 个文件`,
        `Last batch · ${batch.length} files`,
        `前回の一括処理 · ファイル ${batch.length} 件`,
      ),
      cls: 'vs-last-batch-title',
    });
    row.createSpan({
      text: tr(`${success} 成功`, `${success} succeeded`, `成功 ${success} 件`),
      cls: 'vs-mono vs-last-ok',
    });
    if (failed > 0)
      row.createSpan({
        text: tr(`${failed} 失败`, `${failed} failed`, `失敗 ${failed} 件`),
        cls: 'vs-mono vs-last-fail',
      });

    const bar = card.createDiv({ cls: 'vs-last-batch-bar' });
    const part = (cls: string, count: number) => {
      bar.createSpan({ cls }).style.width = `${Math.round((count / batch.length) * 100)}%`;
    };
    part('is-ok', success);
    if (failed > 0) part('is-fail', failed);
  }

  private updateModeDisplay() {
    const sections = { files: 'batch-file-selection', playlist: 'batch-playlist-selection' };
    for (const [mode, cls] of Object.entries(sections)) {
      const section = this.contentEl.querySelector<HTMLElement>(`.${cls}`);
      if (section) section.style.display = this.processingMode === mode ? 'block' : 'none';
    }
    this.contentEl.querySelectorAll('.vs-seg-item').forEach((item, index) => {
      item.toggleClass('is-active', (index === 0) === (this.processingMode === 'files'));
    });
    this.updateStartButton();
  }

  private updateStartButton() {
    this.startLabelEl.setText(this.startLabel());
    const counts = `${this.selectedFiles.length} / ${this.allVideoFiles.length}`;
    this.countEl.setText(tr(`已选 ${counts}`, `Selected ${counts}`, `選択中 ${counts} 件`));
  }

  private startLabel(): string {
    if (this.processingMode === 'files') {
      const count = this.selectedFiles.length;
      return count > 0
        ? tr(`开始处理 ${count} 个`, `Process ${count}`, `${count} 件を処理`)
        : tr('开始处理', 'Start', '開始');
    }
    if (!this.courseImport)
      return tr(
        '先预览课程增量',
        'Preview the course changes first',
        '先にコースの変更内容をプレビュー',
      );
    const count = this.selectedPlaylistKeys.size;
    return count > 0
      ? tr(
          `导入课程 · 新建 ${count} 条待处理笔记`,
          `Import course · create ${count} pending notes`,
          `コースを取り込み、未処理ノートを ${count} 件作成`,
        )
      : tr('更新课程索引', 'Update course index', 'コースのインデックスを更新');
  }

  private async parsePlaylist() {
    if (!this.playlistUrl.trim()) {
      toast(
        '请输入播放列表链接',
        'Enter a playlist link',
        '再生リストのリンクを入力してください。',
      );
      return;
    }

    if (!PlaylistProcessor.isPlaylistUrl(this.playlistUrl)) {
      toast(
        '请输入有效的 YouTube 播放列表或哔哩哔哩合集/收藏夹链接',
        'Enter a valid YouTube playlist or Bilibili collection/favourites link',
        'YouTube の再生リスト、または Bilibili のコレクション・お気に入りの有効なリンクを入力してください。',
      );
      return;
    }

    this.playlistEl.empty();
    this.playlistEl.createEl('p', {
      text: tr('正在解析播放列表...', 'Reading the playlist...', '再生リストを読み込み中…'),
      cls: 'mod-muted',
    });

    try {
      const playlistInfo = await PlaylistProcessor.extract(this.playlistUrl, {
        maxItems: 500,
        maxPages: 20,
        pageSize: 50,
      });
      const courseImport = compileCourseImport(
        playlistInfo,
        await this.courseStore.loadForPlaylist(playlistInfo),
      );
      const { diff } = courseImport;
      const { title, itemCount, fetchedPages } = playlistInfo;
      this.playlistInfo = playlistInfo;
      this.courseImport = courseImport;
      const newKeys = new Set(diff.new.map((item) => item.canonical_key));
      const selectableKeys = new Set(
        courseImport.manifest.items
          .filter(
            (item) =>
              !item.removed_from_source &&
              ['pending', 'error'].includes(item.progress.status) &&
              !item.progress.note_path,
          )
          .map((item) => item.canonical_key),
      );
      this.selectedPlaylistKeys = new Set(selectableKeys);

      this.playlistEl.empty();
      this.playlistEl.createEl('h4', {
        text: tr(`课程: ${title}`, `Course: ${title}`, `コース：${title}`),
      });
      this.playlistEl.createEl('p', {
        text: tr(
          `共 ${itemCount} 个 · 新增 ${diff.new.length} · 已存在 ${diff.existing.length} · 来源移除 ${diff.removed.length}`,
          `${itemCount} videos · ${diff.new.length} new · ${diff.existing.length} existing · ${diff.removed.length} removed at the source`,
          `動画 ${itemCount} 本 · 新規 ${diff.new.length} 本 · 登録済み ${diff.existing.length} 本 · 取り込み元で削除 ${diff.removed.length} 本`,
        ),
      });
      if (playlistInfo.truncated) {
        this.playlistEl.createEl('p', {
          text: tr(
            `已触达安全上限（${fetchedPages} 页），当前预览可能不是完整列表`,
            `Reached the safety limit (${fetchedPages} pages); this preview may be incomplete`,
            `読み込み上限（${fetchedPages} ページ）に達しました。プレビューに一部の動画が表示されていない可能性があります。`,
          ),
          cls: 'mod-warning',
        });
      }

      for (const item of playlistInfo.items) {
        const itemEl = this.playlistEl.createDiv({ cls: 'playlist-item' });
        const isNew = newKeys.has(item.canonicalKey);
        const canCreatePendingNote = selectableKeys.has(item.canonicalKey);

        const checkbox = itemEl.createEl('input', { type: 'checkbox' });
        checkbox.checked = canCreatePendingNote;
        checkbox.disabled = !canCreatePendingNote;
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) this.selectedPlaylistKeys.add(item.canonicalKey);
          else this.selectedPlaylistKeys.delete(item.canonicalKey);
          this.updateStartButton();
        });

        const infoEl = itemEl.createDiv({ cls: 'playlist-item-info' });
        infoEl.createDiv({ text: item.title, cls: 'playlist-item-title' });
        const youtube = item.platform === 'youtube';
        infoEl.createDiv({
          text: tr(
            `${youtube ? '频道' : 'UP主'}: ${item.author || '未知'}`,
            `${youtube ? 'Channel' : 'Uploader'}: ${item.author || 'unknown'}`,
            `${youtube ? 'チャンネル' : '投稿者'}：${item.author || '不明'}`,
          ),
          cls: 'playlist-item-author',
        });
        const { duration } = item;
        if (duration) {
          infoEl.createDiv({
            text: tr(`时长: ${duration}`, `Length: ${duration}`, `再生時間：${duration}`),
            cls: 'playlist-item-duration',
          });
        }
        infoEl.createDiv({
          text: playlistItemStatus(isNew, canCreatePendingNote, item.videoId),
          cls: 'playlist-item-bvid',
        });
      }

      this.updateStartButton();
      toast(
        `课程增量已就绪：${diff.new.length} 个新增视频（尚未调用 AI）`,
        `Course changes ready: ${diff.new.length} new videos (no AI used yet)`,
        `コースの変更内容を確認しました。新しい動画は ${diff.new.length} 本です（AI はまだ使用していません）。`,
      );
    } catch (error) {
      console.error('解析播放列表失败:', error);
      const message = caughtText(error);
      this.playlistEl.empty();
      this.playlistEl.createEl('p', {
        text: tr(
          `❌ 解析失败: ${message}`,
          `❌ Could not read it: ${message}`,
          `❌ 読み込めませんでした：${message}`,
        ),
        cls: 'mod-warning',
      });
      toast(
        `❌ 解析播放列表失败: ${message}`,
        `❌ Could not read the playlist: ${message}`,
        `❌ 再生リストを読み込めませんでした：${message}`,
      );
    }
  }

  /** 扫描视频笔记：直接用插件已有的索引，不再全库读正文 */
  private async scanVideoFiles() {
    this.allVideoFiles = this.plugin.noteIndex
      .getAll()
      .map((entry) => this.app.vault.getAbstractFileByPath(entry.path))
      .filter((file) => file instanceof TFile);
    const paths = new Set(this.allVideoFiles.map((file) => file.path));
    await this.select(this.selectedFiles.filter((file) => paths.has(file.path)));
  }

  private async select(files: TFile[]) {
    this.selectedFiles = files;
    await this.renderFileList();
  }

  private isSelected(file: TFile): boolean {
    return this.selectedFiles.some((selected) => selected.path === file.path);
  }

  private statusOf(file: TFile): string {
    return this.plugin.noteIndex.get(file.path)?.status || 'pending';
  }

  private async renderFileList() {
    this.fileListEl.empty();

    const filteredFiles = await this.getFilteredFiles();

    if (filteredFiles.length === 0) {
      this.fileListEl.createDiv({
        text:
          this.allVideoFiles.length === 0
            ? tr(
                '库里还没有视频笔记',
                'No video notes in this vault yet',
                'この保管庫にはまだ動画ノートがありません。',
              )
            : tr(
                '没有符合筛选条件的笔记',
                'No notes match the filters',
                '絞り込み条件に一致するノートがありません。',
              ),
        cls: 'vs-modal-empty',
      });
    }

    for (const file of filteredFiles) {
      const platform = this.plugin.noteIndex.get(file.path)?.platform;
      const row = this.fileListEl.createDiv({ cls: 'vs-modal-row' });
      const checked = this.isSelected(file);

      const box = row.createDiv({ cls: `vs-checkbox${checked ? ' is-checked' : ''}` });
      if (checked) setIcon(box, 'check');

      const body = row.createDiv({ cls: 'vs-modal-row-body' });
      body.createDiv({
        text: file.basename,
        cls: `vs-modal-row-title${checked ? ' is-checked' : ''}`,
      });
      const sub = body.createDiv({ cls: 'vs-modal-row-sub' });
      if (platform) {
        sub.createSpan({ text: platformLabel(platform), cls: `vs-platform is-${platform}` });
      }
      const folder = file.parent?.path;
      sub.createSpan({
        text: folder && folder !== '/' ? folder : tr('根目录', 'Vault root', '保管庫のルート'),
      });
      sub.createSpan({ text: new Date(file.stat.mtime).toLocaleDateString('zh-CN') });

      statusPill(row, this.statusOf(file));

      row.addEventListener('click', () => {
        void this.select(
          checked
            ? this.selectedFiles.filter((selected) => selected.path !== file.path)
            : [...this.selectedFiles, file],
        );
      });
    }

    this.updateStartButton();
  }

  private async getFilteredFiles(): Promise<TFile[]> {
    const wanted = this.statusFilter === 'processed' ? 'success' : this.statusFilter;
    const days = FILTER_DAYS[this.dateFilter];
    const oldest = days ? Date.now() - days * DAY : 0;
    const files = this.allVideoFiles.filter(
      (file) =>
        file.basename.toLowerCase().includes(this.searchFilter) &&
        (wanted === 'all' || this.statusOf(file) === wanted) &&
        (this.folderFilter === 'all' || (file.parent?.path || '') === this.folderFilter) &&
        file.stat.mtime >= oldest,
    );
    if (!this.missingInfoOnly) return files;
    // 只有这个筛选需要看正文，其余都走索引
    const missing: TFile[] = [];
    for (const file of files) {
      const content = await this.app.vault.cachedRead(file);
      if (!this.noteProcessor.hasBasicVideoInfo(content)) missing.push(file);
    }
    return missing;
  }

  private async selectAllVisible() {
    const files = await this.getFilteredFiles();
    await this.select([...this.selectedFiles, ...files.filter((file) => !this.isSelected(file))]);
  }

  private async selectByStatus(status: string) {
    const files = await this.getFilteredFiles();
    await this.select(files.filter((file) => this.statusOf(file) === status));
  }

  private async markFailed(file: TFile, error: unknown) {
    await this.noteProcessor.setProcessingError(file, error);
    await this.plugin.jobService.updateCourseProgressForFile(file, 'error', 0);
  }

  private async processFiles() {
    if (this.selectedFiles.length === 0) {
      toast(
        '请先选择要处理的文件',
        'Select files to process first',
        '先に処理するファイルを選択してください。',
      );
      return;
    }
    if (!(await this.plugin.ensureBackendReady())) return;

    if (this.progressEl) {
      this.progressEl.show();
      this.updateProgressDisplay();
    }
    this.startProgress(this.selectedFiles.length);

    try {
      // 逐个构建请求：一个文件读取失败时，不应让其他已标记为 running 的文件
      // 停在半途中；同时保留独立的文件数组，避免失败项造成回调索引错位。
      const requests: Array<Parameters<VideoSummaryPlugin['api']['batchProcess']>[0][number]> = [];
      const targets: Array<{ file: TFile; origin: NoteOrigin }> = [];
      let waiting = 0;
      for (const file of [...this.selectedFiles]) {
        try {
          const content = await this.app.vault.read(file);
          const input = this.noteProcessor.buildVideoInput(content);
          const origin = this.noteProcessor.readOrigin(content);
          await this.noteProcessor.setProcessingStatus(file, 'running');
          await this.plugin.jobService.updateCourseProgressForFile(file, 'processing', 10);
          const { settings } = this.plugin;
          requests.push({
            noteName: file.basename,
            input: {
              ...input,
              processingDepth: settings.defaultProcessingDepth,
              contentType: settings.defaultContentType,
              autoRoute: settings.autoRouteContent,
              attentionAssessment: settings.attentionAssessmentEnabled,
              generateLearning: settings.generateLearningArtifacts,
            },
            mode: this.mode,
            language: this.language,
          });
          targets.push({ file, origin });
        } catch (caught) {
          const error = caught instanceof Error ? caught : new Error(String(caught));
          console.error(`读取批量文件失败: ${file.basename}`, error);
          try {
            await this.markFailed(file, error);
          } catch (statusError) {
            console.error(`设置批量文件错误状态失败: ${file.basename}`, statusError);
          }
          this.progress.failed++;
          this.progress.current = file.basename;
          this.updateProgressDisplay();
          toast(
            `❌ ${file.basename} 无法加入批量任务: ${error.message}`,
            `❌ ${file.basename} could not join the batch: ${error.message}`,
            `❌ ${file.basename} を一括処理に追加できませんでした：${error.message}`,
            5000,
          );
        }
      }

      const onProgress = async (result: {
        success: boolean;
        result?: ProcessingResult;
        error?: string;
        index: number;
      }) => {
        const target = targets[result.index];
        if (!target) return;
        const { file, origin } = target;
        this.progress.current = file.basename;

        if (result.success && result.result) {
          try {
            const { input, mode, language } = requests[result.index];
            const outcome = await this.plugin.jobService.finishExternalResult(
              file,
              { input, mode, language, origin },
              result.result,
            );
            this.progress.completed++;
            if (outcome === 'review') waiting++;
            // 显示成功通知；要确认的在最后一起说
            else {
              toast(
                `✅ ${file.basename} 处理完成`,
                `✅ ${file.basename} done`,
                `✅ ${file.basename} の処理が完了しました。`,
                3000,
              );
            }
          } catch (updateError) {
            console.error(`更新笔记失败: ${file.basename}`, updateError);
            await this.markFailed(file, updateError);
            this.progress.failed++;
            toast(
              `❌ ${file.basename} 更新失败: ${caughtText(updateError)}`,
              `❌ ${file.basename} could not be updated: ${caughtText(updateError)}`,
              `❌ ${file.basename} を更新できませんでした：${caughtText(updateError)}`,
              5000,
            );
          }
        } else {
          try {
            const error =
              result.error ||
              tr('批量处理失败', 'Batch processing failed', '一括処理に失敗しました');
            await this.markFailed(file, new Error(error));
            this.progress.failed++;
            toast(
              `❌ ${file.basename} 处理失败: ${result.error}`,
              `❌ ${file.basename} failed: ${result.error}`,
              `❌ ${file.basename} の処理に失敗しました：${result.error}`,
              5000,
            );
          } catch (statusError) {
            console.error(`设置状态失败: ${file.basename}`, statusError);
          }
        }

        this.updateProgressDisplay();
      };

      await this.plugin.api.batchProcess(
        requests,
        this.plugin.settings.batchConcurrency,
        onProgress,
        this.plugin.settings.enableCache !== false,
      );

      this.endProgress('complete');
      const { completed, failed } = this.progress;
      toast(
        `批量处理完成！成功: ${completed}, 失败: ${failed}`,
        `Batch finished. Succeeded: ${completed}, failed: ${failed}`,
        `一括処理が完了しました。成功 ${completed} 件、失敗 ${failed} 件`,
        5000,
      );
      if (waiting > 0) {
        toast(
          `${waiting} 篇的结果在侧栏等你确认写入`,
          `${waiting} results wait in the side panel for you to confirm`,
          `${waiting} 件の結果がサイドパネルで確認待ちです`,
          8000,
        );
      }
    } catch (error) {
      console.error('批量处理失败:', error);
      this.endProgress('error');
      toast(
        `❌ 批量处理失败: ${caughtText(error)}`,
        `❌ Batch processing failed: ${caughtText(error)}`,
        `❌ 一括処理に失敗しました：${caughtText(error)}`,
        0,
      );
    }
  }

  private async processPlaylist() {
    if (!this.courseImport || !this.playlistInfo) {
      toast(
        '请先预览课程增量',
        'Preview the course changes first',
        '先にコースの変更内容をプレビューしてください。',
      );
      return;
    }
    let manifest = this.courseImport.manifest;
    const selectedItemKeys = manifest.items
      .filter(
        (item) => !item.removed_from_source && this.selectedPlaylistKeys.has(item.canonical_key),
      )
      .map((item) => item.canonical_key);

    this.progressEl?.show();
    this.startProgress(selectedItemKeys.length);
    this.updateProgressDisplay();

    const save = async () => {
      manifest.progress = summarizeCourseProgress(manifest.items);
      manifest = await this.courseStore.save(manifest);
      await syncCourseIndexAtomic(this.app.vault, this.courseStore, manifest.course_id);
    };

    try {
      manifest.index_note_path ??= await this.resolveCourseIndexPath(manifest);
      const reusableNotes = await this.indexReusableCourseNotes(manifest.course_id);
      for (const itemKey of selectedItemKeys) {
        const item = manifest.items.find((candidate) => candidate.canonical_key === itemKey);
        if (!item) {
          this.progress.failed += 1;
          continue;
        }
        this.progress.current = item.title;
        this.updateProgressDisplay();
        const file =
          reusableNotes.get(item.canonical_key) ||
          (await this.noteFactory.createStubNote(
            {
              title: item.title,
              input: { url: item.canonical_url },
              source: 'url',
              platform: item.platform,
            },
            {
              outputFolder: this.plugin.settings.outputFolder || '',
              successStatusValue: this.plugin.settings.successStatusValue ?? 'success',
            },
          ));
        if (!file) {
          item.progress = {
            ...item.progress,
            status: 'error',
            percent: 0,
            updated_at: new Date().toISOString(),
          };
          this.progress.failed += 1;
          await save();
          continue;
        }
        await this.app.fileManager.processFrontMatter(
          file,
          (frontmatter: Record<string, unknown>) => {
            frontmatter.video_course_id = manifest.course_id;
            frontmatter.video_course_item_id = item.item_id;
            frontmatter.video_course_position = item.recommended_position + 1;
          },
        );
        // Only the record this note owns (NoteRecords): an id property copied with the note, or a
        // record of the same video owned by another note, must not be pulled over to this note.
        const { artifactStore } = this.plugin;
        const ownedId = this.plugin.noteRecords.recordIdFor(file.path);
        // The record's file may be gone; the note is processed again then.
        const owned = ownedId && (await artifactStore.load(ownedId).catch(() => undefined));
        let artifactId = '';
        if (owned) {
          try {
            const linked = await artifactStore.save({
              ...owned,
              source: { ...owned.source, note_path: file.path },
              course_ids: [...new Set([...(owned.course_ids || []), manifest.course_id])].sort(),
            });
            artifactId = linked.artifact_id;
            this.plugin.memoryIndex.upsert(linked);
          } catch (error) {
            console.warn(`课程工件关联失败: ${file.path}`, error);
          }
        }
        item.progress = {
          ...item.progress,
          status: artifactId ? 'complete' : 'pending',
          percent: artifactId ? 100 : 0,
          note_path: file.path,
          ...(artifactId ? { artifact_id: artifactId } : {}),
          updated_at: new Date().toISOString(),
        };
        this.progress.completed += 1;
        reusableNotes.set(item.canonical_key, file);
        await save();
      }
      await save();
      this.endProgress('complete');
      this.selectedPlaylistKeys.clear();
      this.courseImport = compileCourseImport(this.playlistInfo, manifest);
      this.updateStartButton();
      const { completed, failed } = this.progress;
      toast(
        `课程已导入：${completed} 条待处理笔记，未调用 AI${
          failed > 0 ? `，${failed} 条创建失败` : ''
        }`,
        `Course imported: ${completed} pending notes, no AI used${
          failed > 0 ? `, ${failed} could not be created` : ''
        }`,
        `コースを取り込みました。未処理ノート ${completed} 件${
          failed > 0 ? `、${failed} 件は作成できませんでした` : ''
        }（AI は使用していません）`,
        5000,
      );
    } catch (error) {
      console.error('课程导入失败:', error);
      this.endProgress('error');
      toast(
        `❌ 课程导入失败: ${caughtText(error)}`,
        `❌ Course import failed: ${caughtText(error)}`,
        `❌ コースの取り込みに失敗しました：${caughtText(error)}`,
        0,
      );
    }
  }

  /**
   * Recover a note created just before an interrupted manifest write. Reusing
   * the canonical source prevents an import retry from creating duplicates.
   */
  private async indexReusableCourseNotes(courseId: string): Promise<Map<string, TFile>> {
    const byKey = new Map<string, TFile>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      const cached = this.app.metadataCache.getFileCache(file)?.frontmatter;
      const owner = String(cached?.video_course_id || '').trim();
      if (owner && owner !== courseId) continue;
      // Only a video note counts (any of the markers the library knows, read from the note's own
      // properties when the cache has not read it yet): a diary or a reading list that mentions or
      // links the video is not the video's note and must not take course properties.
      const text = cached ? '' : await this.app.vault.cachedRead(file);
      if (!VideoUtils.isVideoNoteFromFrontmatter(cached ?? ownProperties(text))) continue;
      const link =
        (typeof cached?.link === 'string' && cached.link.trim()) ||
        this.noteProcessor.extractVideoUrl(text || (await this.app.vault.cachedRead(file)));
      if (!link) continue;
      try {
        const { canonicalKey } = canonicalizeVideoUrl(link);
        if (!byKey.has(canonicalKey)) byKey.set(canonicalKey, file);
      } catch {
        // Non-playlist video notes are irrelevant to this recovery index.
      }
    }
    return byKey;
  }

  private async resolveCourseIndexPath(manifest: CourseManifest): Promise<string> {
    const folder = [this.plugin.settings.outputFolder || '', tr('课程', 'Lecture', 'コース')]
      .filter(Boolean)
      .join('/');
    await this.ensureDirectoryExists(folder);
    const base = `${folder}/${courseIndexBaseName(manifest)}`;
    let path = `${base}.md`;
    for (let suffix = 1; await this.app.vault.adapter.exists(path); suffix += 1) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (
        file instanceof TFile &&
        (await this.app.vault.read(file)).includes(`course_id: ${manifest.course_id}`)
      )
        return path;
      path = `${base} (${suffix}).md`;
    }
    return path;
  }

  private async ensureDirectoryExists(dirPath: string): Promise<void> {
    const parts = dirPath.split('/').filter(Boolean);
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const path = parts.slice(0, depth).join('/');
      if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.createFolder(path);
    }
  }

  private startProgress(total: number) {
    this.progress = { total, completed: 0, failed: 0, current: '', status: 'running' };
  }

  private endProgress(status: 'complete' | 'error') {
    this.progress.status = status;
    if (status === 'complete') this.progress.current = '';
    this.updateProgressDisplay();
  }

  private updateProgressDisplay() {
    const el = this.progressEl;
    if (!el) return;
    el.empty();
    const { total, completed, failed, current, status } = this.progress;
    const done = completed + failed;
    const statusText = {
      idle: tr('📺 就绪', '📺 Ready', '📺 準備完了'),
      running: tr('⏳ 处理中', '⏳ Processing', '⏳ 処理中'),
      complete: tr('✅ 完成', '✅ Done', '✅ 完了'),
      error: tr('❌ 错误', '❌ Error', '❌ エラー'),
    }[status];
    el.createEl('h3', {
      text: tr(
        `批量处理状态: ${statusText}`,
        `Batch status: ${statusText}`,
        `一括処理の状態：${statusText}`,
      ),
    });
    if (total === 0) return;

    const bar = el.createDiv({ cls: 'progress-bar' });
    bar.createDiv({ cls: 'progress-fill' }).style.width = `${(done / total) * 100}%`;
    el.createEl('p', {
      text: tr(`进度: ${done}/${total}`, `Progress: ${done}/${total}`, `進捗：${done} / ${total}`),
    });
    el.createEl('p', {
      text: tr(
        `成功: ${completed}, 失败: ${failed}`,
        `Succeeded: ${completed}, failed: ${failed}`,
        `成功 ${completed} 件、失敗 ${failed} 件`,
      ),
    });
    if (current) {
      el.createEl('p', {
        text: tr(`当前处理: ${current}`, `Now processing: ${current}`, `処理中：${current}`),
        cls: 'current-file',
      });
    }
    if (status === 'error') return;

    const details = el.createDiv({ cls: 'status-list' });
    details.createEl('h4', { text: tr('处理状态详情:', 'Details:', '処理状況の詳細') });
    if (done === 0) return;
    const summary = details.createDiv({ cls: 'status-summary' });
    const line = (kind: string, text: string) =>
      summary.createDiv({ cls: `status-item ${kind}`, text });
    line(
      'success',
      tr(`✅ 已完成: ${completed} 个`, `✅ Done: ${completed}`, `✅ 完了：${completed} 件`),
    );
    line('error', tr(`❌ 失败: ${failed} 个`, `❌ Failed: ${failed}`, `❌ 失敗：${failed} 件`));
    const left = total - done;
    line('pending', tr(`⏳ 待处理: ${left} 个`, `⏳ Waiting: ${left}`, `⏳ 未処理：${left} 件`));
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** A note's properties read from its text; null when it has none, or they do not parse. */
function ownProperties(text: string): unknown {
  const block = frontmatterBlock(text);
  try {
    return block && parseYaml(block.yaml);
  } catch {
    return null;
  }
}
