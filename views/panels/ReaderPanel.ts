import { MarkdownView, Notice, TFile, setIcon } from 'obsidian';
import { Job } from '../../core/JobStore';
import { buildTimestampUrl, formatTimestamp } from '../../core/KnowledgeModel';
import { formatTranscriptQuote } from '../../core/TranscriptQuote';
import { editableText } from '../../core/EditablePrompts';
import { UserHighlight, VideoSegment } from '../../types';
import {
  isExactHostOrSubdomain,
  safeExternalHttpUrl,
  safeVaultRelativeMediaPath,
} from '../../utils/SafeExternalUrl';
import { ViewContext } from '../context';
import { showMenu } from '../ui';

import { errorMessage } from '../../utils/errors';
import { asRecord } from '../../utils/json';
import { tr } from '../../utils/i18n';
interface PlayerController {
  seek(seconds: number): void;
  /** The player was created at the requested second (embedded players), so no seek is needed. */
  startsAtRequest?: boolean;
  onTimeChange(listener: (seconds: number) => void): () => void;
  destroy(): void;
}

const PAGE_SIZE = 240;

export function renderReaderPanel(container: HTMLElement, ctx: ViewContext, job: Job) {
  const segments = job.result?.video_segments || [];
  const sourceUrl = job.input.url || job.result?.artifact?.source_url || '';
  const reader = container.createDiv({ cls: 'vs-reader' });
  const playerHost = reader.createDiv({ cls: 'vs-reader-player' });
  const requested = ctx.state.readerSeekSeconds;
  const initialSeek =
    typeof requested === 'number' && Number.isFinite(requested) ? requested : undefined;
  ctx.state.readerSeekSeconds = undefined;
  // Embedded players are told where to start when they load; a seek sent before the player inside
  // the frame is ready would be lost.
  const player = createPlayer(playerHost, ctx, job, sourceUrl, initialSeek);
  ctx.registerPanelCleanup(() => player.destroy());
  if (initialSeek !== undefined && !player.startsAtRequest) {
    window.setTimeout(() => player.seek(initialSeek), 0);
  }

  const toolbar = reader.createDiv({ cls: 'vs-reader-toolbar' });
  const search = toolbar.createEl('input', {
    cls: 'vs-reader-search',
    attr: {
      type: 'search',
      placeholder: tr('搜索文稿…', 'Search the transcript…', '文字起こしを検索…'),
      'aria-label': tr('搜索文稿', 'Search the transcript', '文字起こしを検索'),
    },
  });
  const count = toolbar.createSpan({
    text: tr(
      `${segments.length.toLocaleString()} 段`,
      `${segments.length.toLocaleString()} segments`,
      `${segments.length.toLocaleString()} 区間`,
    ),
    cls: 'vs-reader-count',
  });
  void count;

  if (segments.length === 0) {
    reader.createDiv({
      text: tr(
        '当前结果没有结构化时间轴。重新处理时选择“证据模式”即可生成。',
        'This result has no structured timeline. Process it again in "Evidence" mode to get one.',
        'この結果には構造化されたタイムラインがありません。「根拠付き」モードでもう一度処理すると作られます。',
      ),
      cls: 'vs-hint',
    });
    return;
  }

  const list = reader.createDiv({ cls: 'vs-reader-transcript' });
  const footer = reader.createDiv({ cls: 'vs-reader-footer' });
  const highlights = new Set<string>();
  let visibleCount = Math.min(PAGE_SIZE, segments.length);
  let activeId = '';
  // A jump within the same record re-renders the panel; the search typed there stays.
  const recordId = ctx.state.detail?.kind === 'note' ? ctx.state.detail.artifactId : '';
  const kept =
    recordId && ctx.state.readerQuery?.artifactId === recordId ? ctx.state.readerQuery.text : '';
  if (kept) search.value = kept;
  let query = kept.trim().toLocaleLowerCase();

  const renderRows = () => {
    list.empty();
    footer.empty();
    const matching = query
      ? segments.filter((segment) =>
          `${segment.speaker || ''} ${segment.text} ${segment.visual_text || ''}`
            .toLocaleLowerCase()
            .includes(query),
        )
      : segments;
    const visible = matching.slice(0, query ? 400 : visibleCount);
    visible.forEach((segment) => {
      const row = list.createEl('button', {
        cls: `vs-reader-segment${segment.id === activeId ? ' is-active' : ''}${
          highlights.has(segment.id) ? ' is-highlighted' : ''
        }`,
        attr: {
          type: 'button',
          'data-segment-id': segment.id,
          draggable: 'true',
          title: tr(
            '点击跳到这里 · 右键复制引用 · 拖进笔记插入引用',
            'Click to jump here · right-click to copy a quote · drag into a note to insert a quote',
            'クリックでここへ移動 · 右クリックで引用をコピー · ノートへドラッグで引用を挿入',
          ),
        },
      });
      const time = row.createSpan({
        text: formatTimestamp(segment.start),
        cls: 'vs-reader-time',
      });
      if (segment.start === null || segment.timing_quality === 'none') {
        time.addClass('is-untimed');
      }
      const content = row.createSpan({ cls: 'vs-reader-copy' });
      if (segment.speaker) {
        content.createSpan({ text: segment.speaker, cls: 'vs-reader-speaker' });
      }
      content.createSpan({ text: segment.text, cls: 'vs-reader-text' });
      if (segment.visual_text) {
        content.createSpan({
          text: tr(
            `屏幕：${segment.visual_text}`,
            `On screen: ${segment.visual_text}`,
            `画面の文字：${segment.visual_text}`,
          ),
          cls: 'vs-reader-visual-text',
        });
      }
      const highlighted = highlights.has(segment.id);
      const highlightLabel = highlighted
        ? tr('取消重点', 'Unmark highlight', 'ハイライトを外す')
        : tr('标记重点', 'Mark as highlight', 'ハイライトにする');
      const star = row.createSpan({
        cls: 'vs-reader-highlight',
        attr: {
          title: highlightLabel,
          role: 'button',
          tabindex: '0',
          'aria-label': highlightLabel,
          'aria-pressed': String(highlighted),
        },
      });
      setIcon(star, highlighted ? 'star' : 'star-off');
      const activateHighlight = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        void toggleHighlight(ctx, job, segment, highlights).then(renderRows);
      };
      star.addEventListener('click', activateHighlight);
      star.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') activateHighlight(event);
      });
      row.addEventListener('dragstart', (event) => {
        event.dataTransfer?.setData('text/plain', quoteFor(ctx, job, sourceUrl, segment));
      });
      row.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        const quote = quoteFor(ctx, job, sourceUrl, segment);
        showMenu(event, [
          {
            title: tr('复制引用', 'Copy quote', '引用をコピー'),
            icon: 'quote',
            onClick: () => {
              void navigator.clipboard
                .writeText(quote)
                .then(() => new Notice(tr('已复制引用', 'Quote copied', '引用をコピーしました')));
            },
          },
          {
            title: tr('插入到笔记', 'Insert into note', 'ノートに挿入'),
            icon: 'text-cursor-input',
            onClick: () => insertIntoRecentNote(ctx, quote),
          },
          {
            title: highlightLabel,
            icon: highlighted ? 'star-off' : 'star',
            onClick: () => void toggleHighlight(ctx, job, segment, highlights).then(renderRows),
          },
        ]);
      });
      row.addEventListener('click', () => {
        if (segment.start === null || segment.timing_quality === 'none') {
          new Notice(
            tr(
              '这段文稿没有可靠时间点',
              'This transcript line has no reliable timestamp',
              'この行には信頼できるタイムスタンプがありません',
            ),
          );
          return;
        }
        activeId = segment.id;
        player.seek(segment.start);
        markActiveRow(list, activeId);
      });
    });

    if (!query && visibleCount < matching.length) {
      const more = footer.createEl('button', {
        text: tr(
          `继续加载 ${Math.min(PAGE_SIZE, matching.length - visibleCount)} 段`,
          `Load ${Math.min(PAGE_SIZE, matching.length - visibleCount)} more`,
          `さらに ${Math.min(PAGE_SIZE, matching.length - visibleCount)} 区間を読み込む`,
        ),
        cls: 'vs-text-btn',
        attr: { type: 'button' },
      });
      more.addEventListener('click', () => {
        visibleCount = Math.min(visibleCount + PAGE_SIZE, matching.length);
        renderRows();
      });
    }
    if (query && matching.length > visible.length) {
      footer.createSpan({
        text: tr(
          `显示前 ${visible.length} 条，共 ${matching.length} 条匹配`,
          `Showing ${visible.length} of ${matching.length} matches`,
          `${matching.length} 件中 ${visible.length} 件を表示`,
        ),
        cls: 'vs-hint',
      });
    }
  };

  const offTime = player.onTimeChange((seconds) => {
    const active = activeSegmentAt(segments, seconds);
    if (!active || active.id === activeId) return;
    activeId = active.id;
    markActiveRow(list, activeId, true);
  });
  ctx.registerPanelCleanup(offTime);

  let searchTimer = 0;
  search.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      query = search.value.trim().toLocaleLowerCase();
      if (recordId) ctx.state.readerQuery = { artifactId: recordId, text: search.value };
      renderRows();
    }, 120);
  });
  ctx.registerPanelCleanup(() => window.clearTimeout(searchTimer));

  void loadHighlights(ctx, job).then((stored) => {
    stored.forEach((highlight) => highlights.add(highlight.segment_id));
    const segmentIds = new Set(segments.map((segment) => segment.id));
    const needsReview = stored.filter(
      (highlight) => highlight.needs_review || !segmentIds.has(highlight.segment_id),
    ).length;
    if (needsReview > 0) {
      toolbar.createSpan({
        text: tr(
          `${needsReview} 个旧重点待重新定位`,
          `${needsReview} older highlights need relocating`,
          `以前のハイライト ${needsReview} 件の位置を合わせ直す必要があります`,
        ),
        cls: 'vs-hint is-warning',
      });
    }
    renderRows();
  });
  renderRows();
}

function quoteFor(ctx: ViewContext, job: Job, sourceUrl: string, segment: VideoSegment): string {
  const timed = segment.start !== null && segment.timing_quality !== 'none';
  return formatTranscriptQuote(editableText(ctx.plugin.settings, 'readerQuoteTemplate'), {
    text: segment.text,
    start: timed ? segment.start : null,
    speaker: segment.speaker,
    sourceUrl,
    title: job.title,
    notePath: job.notePath,
  });
}

/** 插到主编辑区最近用过的那篇笔记的光标处；侧栏自己不是编辑器，所以不用 activeLeaf。 */
function insertIntoRecentNote(ctx: ViewContext, text: string) {
  const { workspace } = ctx.plugin.app;
  const view = workspace.getMostRecentLeaf(workspace.rootSplit)?.view;
  if (!(view instanceof MarkdownView)) {
    new Notice(
      tr(
        '先在主编辑区打开一篇笔记，再插入引用',
        'Open a note in the main editor first, then insert the quote',
        '先にメインのエディタでノートを開いてから、引用を挿入してください',
      ),
    );
    return;
  }
  view.editor.replaceSelection(`${text}\n`);
  new Notice(
    tr(
      `已插入到 ${view.file?.basename ?? '笔记'}`,
      `Inserted into ${view.file?.basename ?? 'the note'}`,
      `${view.file?.basename ?? 'ノート'} に挿入しました`,
    ),
  );
}

function createPlayer(
  container: HTMLElement,
  ctx: ViewContext,
  job: Job,
  sourceUrl: string,
  startAt?: number,
): PlayerController {
  const localSource = resolveLocalSource(ctx, job.input.localFile);
  if (localSource) return createHtmlPlayer(container, localSource);

  const youtubeId = extractYouTubeId(sourceUrl);
  if (youtubeId) return createYouTubePlayer(container, youtubeId, startAt);

  const bilibiliId = extractBilibiliId(sourceUrl);
  if (bilibiliId)
    return createBilibiliPlayer(container, bilibiliId, startAt, bilibiliPage(sourceUrl));

  // A transcript with no link and no media (pasted, or a dropped subtitle file) has nothing to
  // play: no player card, and the timestamps only move the highlight.
  if (!safeExternalHttpUrl(sourceUrl)) {
    container.remove();
    return { seek() {}, onTimeChange: () => () => {}, destroy() {} };
  }
  const fallback = container.createDiv({ cls: 'vs-reader-player-fallback' });
  const icon = fallback.createDiv({ cls: 'vs-reader-player-icon' });
  setIcon(icon, 'external-link');
  fallback.createDiv({
    text: tr(
      '当前平台使用外部播放器',
      'This platform uses an external player',
      'このプラットフォームは外部プレーヤーを使います',
    ),
    cls: 'vs-reader-player-title',
  });
  let listener: ((seconds: number) => void) | null = null;
  return {
    seek(seconds) {
      const url = safeExternalHttpUrl(buildTimestampUrl(sourceUrl, seconds) || sourceUrl);
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      listener?.(seconds);
    },
    onTimeChange(next) {
      listener = next;
      return () => {
        if (listener === next) listener = null;
      };
    },
    destroy() {
      listener = null;
    },
  };
}

function createHtmlPlayer(container: HTMLElement, source: string): PlayerController {
  const video = container.createEl('video', {
    cls: 'vs-reader-video',
    attr: { controls: 'true', preload: 'metadata', src: source },
  });
  const listeners = new Set<(seconds: number) => void>();
  const onTimeUpdate = () => listeners.forEach((listener) => listener(video.currentTime));
  video.addEventListener('timeupdate', onTimeUpdate);
  return {
    seek(seconds) {
      video.currentTime = seconds;
      void video.play().catch(() => undefined);
    },
    onTimeChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    destroy() {
      video.removeEventListener('timeupdate', onTimeUpdate);
      listeners.clear();
      video.pause();
      video.removeAttribute('src');
      video.load();
    },
  };
}

function createYouTubePlayer(
  container: HTMLElement,
  videoId: string,
  startAt?: number,
): PlayerController {
  const frameId = `vs-reader-${Date.now().toString(36)}`;
  const start =
    startAt !== undefined ? `&start=${Math.max(0, Math.floor(startAt))}&autoplay=1` : '';
  const iframe = container.createEl('iframe', {
    cls: 'vs-reader-iframe',
    attr: {
      id: frameId,
      src: `https://www.youtube.com/embed/${encodeURIComponent(
        videoId,
      )}?enablejsapi=1&playsinline=1&rel=0${start}`,
      title: tr('YouTube 视频', 'YouTube video', 'YouTube の動画'),
      allow: 'accelerometer; autoplay; encrypted-media; picture-in-picture',
      allowfullscreen: 'true',
    },
  });
  const listeners = new Set<(seconds: number) => void>();
  const onMessage = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow) return;
    let payload: unknown = event.data;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload) as unknown;
      } catch {
        return;
      }
    }
    const message = asRecord(payload);
    const currentTime = Number(asRecord(message.info).currentTime);
    if (message.event === 'infoDelivery' && Number.isFinite(currentTime)) {
      listeners.forEach((listener) => listener(currentTime));
    }
  };
  window.addEventListener('message', onMessage);
  iframe.addEventListener('load', () => {
    iframe.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: frameId }), '*');
  });
  if (startAt !== undefined)
    window.setTimeout(() => listeners.forEach((listener) => listener(startAt)), 0);
  return {
    startsAtRequest: startAt !== undefined,
    seek(seconds) {
      iframe.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func: 'seekTo', args: [seconds, true], id: frameId }),
        '*',
      );
      iframe.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func: 'playVideo', args: [], id: frameId }),
        '*',
      );
      listeners.forEach((listener) => listener(seconds));
    },
    onTimeChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    destroy() {
      window.removeEventListener('message', onMessage);
      listeners.clear();
      iframe.src = 'about:blank';
    },
  };
}

function createBilibiliPlayer(
  container: HTMLElement,
  bvid: string,
  startAt?: number,
  page = 1,
): PlayerController {
  const iframe = container.createEl('iframe', {
    cls: 'vs-reader-iframe',
    attr: {
      title: tr('Bilibili 视频', 'Bilibili video', 'Bilibili の動画'),
      allow: 'autoplay; fullscreen',
      allowfullscreen: 'true',
    },
  });
  container.createDiv({
    text: tr(
      'B站嵌入播放器不提供稳定的播放时间事件：点击文稿可跳转，播放时暂不自动跟随。',
      'The Bilibili embedded player has no reliable playback time: clicking the transcript jumps, but it does not follow along while playing.',
      'Bilibili の埋め込みプレーヤーは再生位置を正しく返しません。文字起こしをクリックすると移動しますが、再生中は追従しません。',
    ),
    cls: 'vs-hint is-warning',
  });
  const listeners = new Set<(seconds: number) => void>();
  const loadAt = (seconds: number) => {
    iframe.src = `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(
      bvid,
    )}&page=${page}&high_quality=1&danmaku=0&t=${Math.max(0, Math.floor(seconds))}`;
  };
  loadAt(startAt ?? 0);
  return {
    startsAtRequest: startAt !== undefined,
    seek(seconds) {
      loadAt(seconds);
      listeners.forEach((listener) => listener(seconds));
    },
    onTimeChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    destroy() {
      listeners.clear();
      iframe.src = 'about:blank';
    },
  };
}

function resolveLocalSource(ctx: ViewContext, localFile?: string): string {
  const vaultPath = safeVaultRelativeMediaPath(localFile);
  if (!vaultPath) return '';
  const direct = ctx.plugin.app.vault.getAbstractFileByPath(vaultPath);
  if (direct instanceof TFile) return ctx.plugin.app.vault.getResourcePath(direct);
  return '';
}

function extractYouTubeId(sourceUrl: string): string {
  try {
    const safeSource = safeExternalHttpUrl(sourceUrl);
    if (!safeSource) return '';
    const url = new URL(safeSource);
    if (url.hostname === 'youtu.be') return url.pathname.split('/').filter(Boolean)[0] || '';
    if (isExactHostOrSubdomain(url.hostname, 'youtube.com')) {
      if (url.pathname.startsWith('/shorts/')) {
        return url.pathname.split('/').filter(Boolean)[1] || '';
      }
      return url.searchParams.get('v') || '';
    }
  } catch {
    return '';
  }
  return '';
}

/** The part (?p=2) of a multi-part Bilibili video; 1 when there is none. */
function bilibiliPage(sourceUrl: string): number {
  try {
    const page = Number(new URL(sourceUrl).searchParams.get('p'));
    return Number.isInteger(page) && page > 0 ? page : 1;
  } catch {
    return 1;
  }
}

function extractBilibiliId(sourceUrl: string): string {
  try {
    const safeSource = safeExternalHttpUrl(sourceUrl);
    if (!safeSource) return '';
    const url = new URL(safeSource);
    if (!isExactHostOrSubdomain(url.hostname, 'bilibili.com')) return '';
    return url.pathname.match(/^\/video\/(BV[a-zA-Z0-9]{10})(?:\/|$)/)?.[1] || '';
  } catch {
    return '';
  }
}

function activeSegmentAt(segments: VideoSegment[], seconds: number): VideoSegment | undefined {
  let candidate: VideoSegment | undefined;
  for (const segment of segments) {
    if (segment.start === null || segment.start > seconds) break;
    candidate = segment;
    if (segment.end !== undefined && segment.end !== null && seconds < segment.end) break;
  }
  return candidate;
}

function markActiveRow(list: HTMLElement, activeId: string, scroll = false) {
  list.querySelectorAll<HTMLElement>('.vs-reader-segment.is-active').forEach((row) => {
    row.removeClass('is-active');
  });
  const row = list.querySelector<HTMLElement>(
    `.vs-reader-segment[data-segment-id="${cssEscape(activeId)}"]`,
  );
  if (!row) return;
  row.addClass('is-active');
  if (scroll) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function loadHighlights(ctx: ViewContext, job: Job): Promise<UserHighlight[]> {
  const artifactId = job.result?.artifact?.artifact_id;
  const store = ctx.plugin.artifactStore;
  if (!artifactId || !store?.load) return [];
  try {
    const artifact = await store.load(artifactId);
    return Array.isArray(artifact?.highlights) ? artifact.highlights : [];
  } catch {
    return [];
  }
}

async function toggleHighlight(
  ctx: ViewContext,
  job: Job,
  segment: VideoSegment,
  highlights: Set<string>,
) {
  const removing = highlights.has(segment.id);
  if (removing) highlights.delete(segment.id);
  else highlights.add(segment.id);
  const artifactId = job.result?.artifact?.artifact_id;
  const store = ctx.plugin.artifactStore;
  if (!artifactId || !store?.updateHighlights) return;
  try {
    const updated = await store.updateHighlights(artifactId, (current) => {
      if (removing) return current.filter((item) => item.segment_id !== segment.id);
      if (current.some((item) => item.segment_id === segment.id)) return current;
      const added: UserHighlight = {
        id: `highlight-${segment.id}`,
        segment_id: segment.id,
        created_at: new Date().toISOString(),
      };
      return [...current, added];
    });
    highlights.clear();
    updated.highlights.forEach((item) => highlights.add(item.segment_id));
  } catch (error) {
    if (removing) highlights.add(segment.id);
    else highlights.delete(segment.id);
    new Notice(
      tr(
        `保存重点失败：${error instanceof Error ? errorMessage(error) : String(error)}`,
        `Could not save the highlight: ${error instanceof Error ? errorMessage(error) : String(error)}`,
        `ハイライトを保存できませんでした：${error instanceof Error ? errorMessage(error) : String(error)}`,
      ),
    );
  }
}

function cssEscape(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}
