import { TFile, setIcon } from 'obsidian';
import { canLoadRemoteCover, type VideoNoteEntry } from '../../core/NoteIndex';
import type { SubmitOptions } from '../../core/JobService';
import { entrySourceLabel } from '../../core/Platform';
import { ConfirmModal } from '../../modals';
import { fire } from '../../utils/fire';
import { tr } from '../../utils/i18n';
import type { LibraryFilter, ViewContext } from '../context';
import { type NoteDisplayStatus, liveJobForNote, noteDisplayStatus } from '../noteStatus';
import {
  emptyState,
  formatRelative,
  iconButton,
  plainButton,
  platformText,
  pressable,
  showMenu,
  statusPill,
  thumbnail,
  toast,
} from '../ui';

/**
 * Rows drawn at a time. Every row in the visible sidebar is restyled whenever a note opens, so a
 * short first page keeps opening notes fast; scrolling to the end draws the next page.
 */
const PAGE_SIZE = 30;

/** 搜索框失焦问题：面板重建后按这个标记把焦点还回去 */
let searchHadFocus = false;
let visibleCount = PAGE_SIZE;
let coverObserver: IntersectionObserver | null = null;
let moreObserver: IntersectionObserver | null = null;

export function resetLibraryPaging() {
  visibleCount = PAGE_SIZE;
}

export function disconnectLibraryCoverObserver() {
  coverObserver?.disconnect();
  coverObserver = null;
  moreObserver?.disconnect();
  moreObserver = null;
}

/** 笔记库：索引驱动 + 分批渲染，库大了也不会一次铺几千个 DOM 节点 */
export function renderLibraryPanel(container: HTMLElement, ctx: ViewContext) {
  const { state, plugin } = ctx;
  const entries = plugin.noteIndex.getAll();

  // The panel's one signed number: how many video notes the vault has.
  const count = container.createDiv({ cls: 'vs-library-count' });
  count.createSpan({ cls: 'vs-library-count-num ap-sig-num', text: String(entries.length) });
  count.createSpan({
    cls: 'vs-library-count-label',
    text: tr('篇视频笔记', entries.length === 1 ? 'video note' : 'video notes', '件の動画ノート'),
  });

  const header = container.createDiv({ cls: 'vs-library-header' });
  const searchWrap = header.createDiv({ cls: 'vs-search' });
  setIcon(searchWrap.createDiv({ cls: 'vs-search-icon' }), 'search');
  const search = searchWrap.createEl('input', {
    cls: 'vs-search-input',
    attr: {
      type: 'text',
      placeholder: tr('搜索笔记名…', 'Search note names…', 'ノート名で検索…'),
      value: state.librarySearch,
    },
  });

  iconButton(header, 'arrow-up-down', tr('排序方式', 'Sort by', '並べ替え'), (event) => {
    showMenu(
      event,
      [
        { value: 'mtime-desc', title: tr('最近修改', 'Recently modified', '更新が新しい順') },
        { value: 'ctime-desc', title: tr('最近创建', 'Recently created', '作成が新しい順') },
        { value: 'name-asc', title: tr('名称 A→Z', 'Name A→Z', '名前順（A→Z）') },
        { value: 'status', title: tr('按状态', 'By status', '状態順') },
      ].map((option) => ({
        title: option.title + (state.librarySort === option.value ? ' ✓' : ''),
        onClick: async () => {
          state.librarySort = option.value;
          plugin.settings.fileListSortBy = option.value;
          await plugin.saveSettings();
          ctx.renderPanels();
        },
      })),
    );
  });

  const counts: Record<NoteDisplayStatus, number> = {
    pending: 0,
    queued: 0,
    running: 0,
    review: 0,
    interrupted: 0,
    success: 0,
    error: 0,
  };
  entries.forEach((entry) => (counts[noteDisplayStatus(entry, plugin.jobs)] += 1));
  const { pending, interrupted, success, error } = counts;
  const active = counts.queued + counts.running + counts.review;
  const runningLabel =
    interrupted === 0
      ? tr(`处理中 ${active}`, `Processing ${active}`, `処理中 ${active}`)
      : active === 0
        ? tr(`已中断 ${interrupted}`, `Interrupted ${interrupted}`, `中断 ${interrupted}`)
        : tr(
            `进行 ${active} · 中断 ${interrupted}`,
            `Running ${active} · interrupted ${interrupted}`,
            `実行中 ${active} · 中断 ${interrupted}`,
          );
  const all = entries.length;
  const chips: Array<[LibraryFilter, label: string, tone: string]> = [
    ['all', tr(`全部 ${all}`, `All ${all}`, `すべて ${all}`), ''],
    ['pending', tr(`待处理 ${pending}`, `Pending ${pending}`, `未処理 ${pending}`), 'is-pending'],
    ['running', runningLabel, active === 0 && interrupted > 0 ? 'is-interrupted' : 'is-running'],
    ['error', tr(`失败 ${error}`, `Failed ${error}`, `失敗 ${error}`), 'is-error'],
    ['success', tr(`已完成 ${success}`, `Done ${success}`, `完了 ${success}`), 'is-success'],
  ];
  const filters = container.createDiv({ cls: 'vs-filter-row' });
  chips.forEach(([value, label, tone]) => {
    const title =
      value === 'running'
        ? tr(
            '查看本次会话中进行的任务和上次中断的笔记',
            'Jobs from this session and notes that were interrupted last time',
            'このセッションのジョブと、前回中断したノート',
          )
        : label;
    plainButton(
      filters,
      label,
      () => setFilter(ctx, value),
      `vs-filter-chip ${tone}${state.libraryFilter === value ? ' is-active' : ''}`,
      { title },
    );
  });

  const listEl = container.createDiv({ cls: 'vs-list' });
  let filtered = filterAndSort(entries, ctx);

  const renderList = () => {
    coverObserver?.disconnect();
    coverObserver = null;
    if (typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(
        (observed) =>
          observed.forEach((item) => {
            if (!item.isIntersecting) return;
            const element = item.target as HTMLElement;
            observer.unobserve(element);
            const path = element.dataset.coverPath;
            if (path) plugin.noteIndex.ensureCover(path);
          }),
        { rootMargin: '96px 0px', threshold: 0.01 },
      );
      coverObserver = observer;
    }

    listEl.empty();
    if (filtered.length > 0) drawRows(0);
    else if (plugin.noteIndex.isScanning()) {
      emptyState(
        listEl,
        'loader',
        tr('正在建立索引…', 'Building the index…', 'インデックスを作成中…'),
        tr(
          '第一次打开会扫一遍库，稍等几秒',
          'The first time scans the vault; wait a few seconds',
          '初回は保管庫をスキャンします。数秒お待ちください',
        ),
      );
    } else {
      emptyState(
        listEl,
        'file-search',
        tr('没有匹配的视频笔记', 'No matching video notes', '該当する動画ノートはありません'),
        tr(
          '换个关键词，或清掉状态筛选',
          'Try another word, or clear the status filter',
          '別の言葉で検索するか、状態の絞り込みを解除してください',
        ),
      );
    }
  };

  /** Draws the page that starts here under the rows already there, without redrawing them. */
  const drawRows = (from: number) => {
    filtered
      .slice(from, visibleCount)
      .forEach((entry) => renderRow(listEl, ctx, entry, coverObserver));
    moreObserver?.disconnect();
    moreObserver = null;
    const left = filtered.length - visibleCount;
    if (left <= 0) return;
    const label = tr(
      `显示更多 · 还有 ${left} 条`,
      `Show more · ${left} more`,
      `さらに表示 · あと ${left} 件`,
    );
    const showMore = () => {
      if (!more.isConnected) return;
      more.remove();
      visibleCount += PAGE_SIZE;
      drawRows(visibleCount - PAGE_SIZE);
    };
    const more = plainButton(listEl, label, showMore, 'vs-more-btn');
    if (typeof IntersectionObserver !== 'undefined') {
      moreObserver = new IntersectionObserver(
        (seen) => {
          if (seen.some((item) => item.isIntersecting)) showMore();
        },
        { rootMargin: '200px 0px' },
      );
      moreObserver.observe(more);
    }
  };

  renderList();

  search.addEventListener('input', () => {
    state.librarySearch = search.value;
    resetLibraryPaging();
    filtered = filterAndSort(entries, ctx);
    renderList();
  });
  search.addEventListener('focus', () => {
    searchHadFocus = true;
  });
  search.addEventListener('blur', () => {
    searchHadFocus = false;
  });
  if (searchHadFocus) {
    search.focus();
    search.setSelectionRange(search.value.length, search.value.length);
  }

  if (plugin.noteIndex.isScanning() && filtered.length > 0) {
    container.createDiv({
      text: tr(
        '仍在后台扫描历史笔记…',
        'Still scanning older notes in the background…',
        '古いノートをバックグラウンドでスキャン中…',
      ),
      cls: 'vs-scan-hint',
    });
  }
}

async function setFilter(ctx: ViewContext, value: LibraryFilter) {
  ctx.state.libraryFilter = value;
  ctx.plugin.settings.statusFilterValue = value;
  await ctx.plugin.saveSettings();
  resetLibraryPaging();
  ctx.renderPanels();
}

function renderRow(
  listEl: HTMLElement,
  ctx: ViewContext,
  entry: VideoNoteEntry,
  observer: IntersectionObserver | null,
) {
  const row = listEl.createDiv({ cls: 'vs-row' });
  if (!entry.cover && canLoadRemoteCover(entry.link)) {
    row.dataset.coverPath = entry.path;
    if (observer) {
      observer.observe(row);
    } else {
      // 老版 WebView 不自动扫 80 行；用户真的碰到或聚焦这一行时再取。
      const loadCover = () => ctx.plugin.noteIndex.ensureCover(entry.path);
      row.addEventListener('pointerenter', loadCover, { once: true });
      row.addEventListener('focusin', loadCover, { once: true });
    }
  }
  const displayStatus = noteDisplayStatus(entry, ctx.plugin.jobs);
  thumbnail(row, { cover: entry.cover, duration: entry.duration, platform: entry.platform });

  const body = row.createDiv({ cls: 'vs-row-body' });
  body.createDiv({ text: entry.basename, cls: 'vs-row-title' });
  const sub = body.createDiv({ cls: 'vs-row-sub' });
  platformText(sub, entry.platform, entrySourceLabel(entry));
  sub.createSpan({ text: formatRelative(entry.mtime) });
  const openLabel = tr(
    `打开笔记：${entry.basename}`,
    `Open note: ${entry.basename}`,
    `ノートを開く：${entry.basename}`,
  );
  pressable(
    body,
    openLabel,
    fire(() => ctx.openNote(entry.path)),
  );

  // 状态胶囊即筛选：点一下就把列表收敛到同状态。已完成是常态，不标。
  if (displayStatus !== 'success') {
    const failed = displayStatus === 'error';
    statusPill(row, displayStatus, {
      onClick: () => setFilter(ctx, filterForDisplayStatus(displayStatus)),
      title:
        entry.status === 'running'
          ? tr('只看进行中或已中断', 'Only running or interrupted', '実行中・中断のみ')
          : tr(
              `只看${failed ? '失败' : '待处理'}`,
              `Only ${failed ? 'failed' : 'pending'}`,
              `${failed ? '失敗' : '未処理'}のみ`,
            ),
    }).addClass('vs-row-status');
  }

  const rerun = async (options: SubmitOptions) => {
    const file = fileOf(ctx, entry);
    if (!file) return;
    // A finished note keeps what it says: submitRerun writes the new run to a copy.
    await ctx.plugin.jobService.submitRerun(file, options);
    ctx.state.tab = 'jobs';
    ctx.renderPanels();
  };
  const { artifactId } = entry;
  const openReader = () => {
    if (artifactId) ctx.openDetail({ kind: 'note', path: entry.path, artifactId });
  };

  const actions = row.createDiv({ cls: 'vs-row-actions' });
  const liveJob = liveJobForNote(ctx.plugin.jobs, entry.path);
  if (displayStatus === 'queued' || displayStatus === 'running') {
    iconButton(
      actions,
      'x',
      tr('取消', 'Cancel', 'キャンセル'),
      fire(async () => {
        if (liveJob) await ctx.plugin.jobService.cancel(liveJob);
        ctx.renderPanels();
      }),
      'is-accent',
    );
  } else if (displayStatus === 'review' && liveJob) {
    iconButton(
      actions,
      'eye',
      tr('确认结果', 'Confirm result', '結果を確定'),
      () => ctx.openDetail({ kind: 'job', id: liveJob.id }),
      'is-accent',
    );
  } else {
    iconButton(
      actions,
      displayStatus === 'interrupted' ? 'refresh-cw' : 'play',
      displayStatus === 'success' || displayStatus === 'interrupted'
        ? tr('重跑', 'Run again', 'もう一度実行')
        : tr('处理', 'Process', '処理する'),
      fire(() => rerun(ctx.submitOptions())),
      'is-accent',
    );
  }

  if (artifactId) {
    iconButton(
      actions,
      'book-open',
      tr('打开同步陪读', 'Open synced read-along', '同期して読む'),
      openReader,
      'is-accent',
    );
  }

  iconButton(
    actions,
    'more-horizontal',
    tr('更多操作', 'More actions', 'その他の操作'),
    (event) => {
      showMenu(event, [
        {
          title: tr('打开笔记', 'Open note', 'ノートを開く'),
          icon: 'file-text',
          onClick: () => ctx.openNote(entry.path),
        },
        !!artifactId && {
          title: tr('同步陪读', 'Reader', 'リーダー'),
          icon: 'book-open',
          onClick: openReader,
        },
        {
          title: tr('重跑（跳过缓存）', 'Run again (skip cache)', 'もう一度実行（キャッシュなし）'),
          icon: 'refresh-cw',
          onClick: () => rerun({ ...ctx.submitOptions(), useCache: false }),
        },
        {
          title: tr('复制链接', 'Copy link', 'リンクをコピー'),
          icon: 'clipboard',
          disabled: !entry.link,
          onClick: () => {
            void navigator.clipboard.writeText(entry.link || '');
            toast('已复制链接', 'Link copied', 'リンクをコピーしました');
          },
        },
        {
          title: tr('标记为待处理', 'Mark as pending', '未処理に戻す'),
          icon: 'rotate-ccw',
          onClick: async () => {
            const file = fileOf(ctx, entry);
            if (file) await ctx.plugin.noteProcessor.setProcessingStatus(file, 'pending');
            ctx.renderPanels();
          },
        },
        {
          title: tr('删除笔记', 'Delete note', 'ノートを削除'),
          icon: 'trash-2',
          onClick: () => confirmDelete(ctx, entry),
        },
      ]);
    },
  );
}

function confirmDelete(ctx: ViewContext, entry: VideoNoteEntry) {
  new ConfirmModal(
    ctx.plugin.app,
    tr('删除笔记', 'Delete note', 'ノートを削除'),
    tr(
      `确定删除 "${entry.basename}"？会按 Obsidian 的“删除文件”设置移到回收站。`,
      `Delete "${entry.basename}"? It goes to the trash according to Obsidian's "Deleted files" setting.`,
      `「${entry.basename}」を削除しますか？Obsidian の「削除したファイル」の設定に従ってゴミ箱に移動します。`,
    ),
    fire(async (confirmed: boolean) => {
      if (!confirmed) return;
      const file = fileOf(ctx, entry);
      if (!file) return;
      await ctx.plugin.app.fileManager.trashFile(file);
      toast(
        `已删除 ${entry.basename}`,
        `Deleted ${entry.basename}`,
        `${entry.basename} を削除しました`,
      );
      ctx.renderPanels();
    }),
  ).open();
}

function fileOf(ctx: ViewContext, entry: VideoNoteEntry): TFile | null {
  const file = ctx.plugin.app.vault.getAbstractFileByPath(entry.path);
  return file instanceof TFile ? file : null;
}

function filterAndSort(entries: VideoNoteEntry[], ctx: ViewContext): VideoNoteEntry[] {
  const { librarySearch, libraryFilter, librarySort } = ctx.state;
  const keyword = librarySearch.trim().toLowerCase();
  const statusOf = (entry: VideoNoteEntry) => noteDisplayStatus(entry, ctx.plugin.jobs);
  const filtered = entries.filter(
    (entry) =>
      entry.basename.toLowerCase().includes(keyword) &&
      (libraryFilter === 'all' || filterForDisplayStatus(statusOf(entry)) === libraryFilter),
  );
  const order = ['error', 'interrupted', 'pending', 'running', 'success'];
  const rank = (entry: VideoNoteEntry) => {
    const status = statusOf(entry);
    return order.indexOf(status === 'queued' || status === 'review' ? 'running' : status);
  };
  return filtered.sort((a, b) => {
    if (librarySort === 'name-asc') return a.basename.localeCompare(b.basename);
    if (librarySort === 'ctime-desc') return b.ctime - a.ctime;
    return (librarySort === 'status' ? rank(a) - rank(b) : 0) || b.mtime - a.mtime;
  });
}

function filterForDisplayStatus(status: NoteDisplayStatus): LibraryFilter {
  return status === 'queued' || status === 'review' || status === 'interrupted'
    ? 'running'
    : status;
}
