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
export interface PlayerController {
  seek(seconds: number): void;
  /** The player was created at the requested second (embedded players), so no seek is needed. */
  startsAtRequest?: boolean;
  /** False when nothing here can jump to a time, so times are shown as plain text. */
  canSeek?: boolean;
  /** Said once above the transcript: what this player cannot do. */
  hint?: string;
  onTimeChange(listener: (seconds: number) => void): () => void;
  destroy(): void;
}

export interface TranscriptPage {
  /** Marks the passage spoken at this second and, while the page shows, keeps it in sight. */
  follow(seconds: number): void;
  /** The page came to the front: bring the current passage into sight. */
  shown(): void;
  openSearch(): void;
}

const PAGE_SIZE = 240;
/** After someone scrolls by hand, following waits this long before it moves the list again. */
const HAND_SCROLL_MS = 5000;

/** The player for a result, started at the second another place asked for. */
export function mountPlayer(
  host: HTMLElement,
  ctx: ViewContext,
  job: Job,
  cover?: string,
): PlayerController {
  const requested = ctx.state.readerSeekSeconds;
  const initialSeek =
    typeof requested === 'number' && Number.isFinite(requested) ? requested : undefined;
  ctx.state.readerSeekSeconds = undefined;
  // Embedded players are told where to start when they load; a seek sent before the player inside
  // the frame is ready would be lost.
  const player = createPlayer(host, ctx, job, sourceUrlOf(job), initialSeek, cover);
  ctx.registerPanelCleanup(() => player.destroy());
  if (initialSeek !== undefined && !player.startsAtRequest) {
    window.setTimeout(() => player.seek(initialSeek), 0);
  }
  return player;
}

function sourceUrlOf(job: Job): string {
  return job.input.url || job.result?.artifact?.source_url || '';
}

export function renderTranscriptPage(
  container: HTMLElement,
  ctx: ViewContext,
  job: Job,
  player: PlayerController,
): TranscriptPage {
  const segments = job.result?.video_segments || [];
  const sourceUrl = sourceUrlOf(job);
  const reader = container.createDiv({ cls: 'vs-reader' });

  if (segments.length === 0) {
    const text = job.result?.video_transcript?.trim();
    if (text) {
      reader.createDiv({ text, cls: 'vs-reader-plain' });
    } else {
      reader.createDiv({
        text: tr(
          '这次没有返回文稿',
          'No transcript came back this time',
          '今回は文字起こしが返ってきませんでした',
        ),
        cls: 'vs-hint',
      });
    }
    return { follow: () => undefined, shown: () => undefined, openSearch: () => undefined };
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
  const timing = job.result?.timing_quality;
  if (timing === 'none' || timing === 'estimated') {
    reader.createDiv({
      text:
        timing === 'none'
          ? tr(
              '这份文稿没有可靠的时间点',
              'This transcript has no reliable times',
              'この文字起こしには信頼できる時刻がありません',
            )
          : tr(
              '时间是估算的，引用前对一下视频',
              'Times are estimates; check the video before quoting',
              '時刻は推定です。引用する前に動画で確認してください',
            ),
      cls: 'vs-hint',
    });
  }
  if (player.hint) reader.createDiv({ text: player.hint, cls: 'vs-hint' });

  const list = reader.createDiv({ cls: 'vs-reader-transcript' });
  // With no time on any line, the time column would only repeat --:--.
  list.toggleClass(
    'is-untimed',
    segments.every((segment) => segment.start === null || segment.timing_quality === 'none'),
  );
  const footer = reader.createDiv({ cls: 'vs-reader-footer' });
  const highlights = new Set<string>();
  let visibleCount = Math.min(PAGE_SIZE, segments.length);
  let activeId = '';
  let handScrolledAt = 0;
  // Opening the same record again keeps the search typed there.
  const recordId = ctx.state.detail?.kind === 'note' ? ctx.state.detail.artifactId : '';
  const kept =
    recordId && ctx.state.readerQuery?.artifactId === recordId ? ctx.state.readerQuery.text : '';
  if (kept) search.value = kept;
  toolbar.hidden = !kept;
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
          title:
            player.canSeek === false
              ? tr(
                  '右键复制引用 · 拖进笔记插入引用',
                  'Right-click to copy a quote · drag into a note to insert a quote',
                  '右クリックで引用をコピー · ノートへドラッグで引用を挿入',
                )
              : tr(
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
      setIcon(star, 'star');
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
        markActiveRow(list, activeId);
        player.seek(segment.start);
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

  const showActive = () => {
    // Playback went past the rows drawn so far.
    const index = segments.findIndex((segment) => segment.id === activeId);
    if (!query && index >= visibleCount) {
      visibleCount = Math.min(index + PAGE_SIZE, segments.length);
      renderRows();
    }
    const inSight = Date.now() - handScrolledAt > HAND_SCROLL_MS;
    markActiveRow(list, activeId, inSight && container.isShown());
  };
  const onHandScroll = () => {
    handScrolledAt = Date.now();
  };
  container.addEventListener('wheel', onHandScroll, { passive: true });
  container.addEventListener('touchmove', onHandScroll, { passive: true });

  // One Tab stop per row would be hundreds of them: arrows move between rows.
  list.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const row = (event.target as HTMLElement).closest('.vs-reader-segment');
    const next = event.key === 'ArrowDown' ? row?.nextElementSibling : row?.previousElementSibling;
    if (!(next instanceof HTMLElement)) return;
    event.preventDefault();
    next.focus();
  });

  let searchTimer = 0;
  search.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      query = search.value.trim().toLocaleLowerCase();
      if (recordId) ctx.state.readerQuery = { artifactId: recordId, text: search.value };
      renderRows();
    }, 120);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    window.clearTimeout(searchTimer);
    search.value = '';
    query = '';
    ctx.state.readerQuery = undefined;
    toolbar.hidden = true;
    renderRows();
    showActive();
    const row = list.querySelector<HTMLElement>('.vs-reader-segment.is-active');
    (row || list.querySelector<HTMLElement>('.vs-reader-segment'))?.focus({ preventScroll: true });
  });
  ctx.registerPanelCleanup(() => window.clearTimeout(searchTimer));

  void loadHighlights(ctx, job).then((stored) => {
    stored.forEach((highlight) => highlights.add(highlight.segment_id));
    const segmentIds = new Set(segments.map((segment) => segment.id));
    const needsReview = stored.filter(
      (highlight) => highlight.needs_review || !segmentIds.has(highlight.segment_id),
    ).length;
    if (needsReview > 0) {
      list.before(
        createHint(
          tr(
            `${needsReview} 个旧重点待重新定位`,
            `${needsReview} older highlights need relocating`,
            `以前のハイライト ${needsReview} 件の位置を合わせ直す必要があります`,
          ),
        ),
      );
    }
    renderRows();
  });
  renderRows();

  return {
    follow(seconds) {
      const active = activeSegmentAt(segments, seconds);
      if (!active || active.id === activeId) return;
      activeId = active.id;
      showActive();
    },
    shown() {
      handScrolledAt = 0;
      if (activeId) showActive();
    },
    openSearch() {
      toolbar.hidden = false;
      search.focus();
    },
  };
}

function createHint(text: string): HTMLElement {
  return createDiv({ text, cls: 'vs-hint is-warning' });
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
  cover?: string,
): PlayerController {
  const localSource = resolveLocalSource(ctx, job.input.localFile);
  if (localSource) return createHtmlPlayer(container, localSource);

  const youtubeId = extractYouTubeId(sourceUrl);
  if (youtubeId) return createYouTubePlayer(container, youtubeId, startAt);

  const bilibiliId = extractBilibiliId(sourceUrl);
  if (bilibiliId)
    return createBilibiliPlayer(container, bilibiliId, startAt, bilibiliPage(sourceUrl));

  const fallback = container.createDiv({ cls: 'vs-reader-player-fallback' });
  renderExternalPlayer(container, fallback, job, safeExternalHttpUrl(sourceUrl) || '', cover);
  let listener: ((seconds: number) => void) | null = null;
  // Most of these sites have no link to a moment: opening the page again would start from zero.
  const canSeek = Boolean(buildTimestampUrl(sourceUrl, 1));
  return {
    canSeek,
    seek(seconds) {
      const url = canSeek ? safeExternalHttpUrl(buildTimestampUrl(sourceUrl, seconds)) : '';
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

/** A platform without an embedded player: its cover opens the video in the browser. */
function renderExternalPlayer(
  container: HTMLElement,
  card: HTMLElement,
  job: Job,
  url: string,
  cover?: string,
) {
  container.addClass('is-external');
  if (!url) {
    card.createSpan({
      text: job.input.localFile
        ? tr(
            '视频文件不在这个库里，这里放不了',
            'The video file is not in this vault, so it cannot play here',
            '動画ファイルがこの保管庫にないため、ここでは再生できません',
          )
        : tr(
            '这份文稿没有视频',
            'This transcript has no video',
            'この文字起こしには動画がありません',
          ),
      cls: 'vs-reader-player-title',
    });
    return;
  }
  const label = tr('在浏览器里播放', 'Play in the browser', 'ブラウザで再生');
  const open = card.createEl('button', { cls: 'vs-reader-player-open', attr: { type: 'button' } });
  setIcon(open.createSpan({ cls: 'vs-reader-player-icon' }), 'external-link');
  open.createSpan({ text: label });
  open.addEventListener('click', () => window.open(url, '_blank', 'noopener,noreferrer'));
  if (!cover) return;
  const img = card.createEl('img', {
    cls: 'vs-reader-player-cover',
    attr: { src: cover, alt: '', decoding: 'async', referrerpolicy: 'no-referrer' },
  });
  container.addClass('has-cover');
  img.addEventListener('error', () => {
    img.remove();
    container.removeClass('has-cover');
  });
}

function createHtmlPlayer(container: HTMLElement, source: string): PlayerController {
  const video = container.createEl('video', {
    cls: 'vs-reader-video',
    attr: { controls: 'true', preload: 'metadata', src: source },
  });
  const listeners = new Set<(seconds: number) => void>();
  const onTimeUpdate = () => listeners.forEach((listener) => listener(video.currentTime));
  video.addEventListener('timeupdate', onTimeUpdate);
  // A recording has no picture: only its controls are worth the room.
  video.addEventListener('loadedmetadata', () =>
    container.toggleClass('is-audio', video.videoWidth === 0),
  );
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
  const send = (func: string, args: unknown[]) =>
    iframe.contentWindow?.postMessage(
      JSON.stringify({ event: 'command', func, args, id: frameId }),
      '*',
    );
  const play = (seconds: number) => {
    send('seekTo', [seconds, true]);
    send('playVideo', []);
  };
  // A time pressed while the player is still loading would be lost; it is kept until it answers.
  let ready = false;
  let waiting: number | undefined;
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
    if (!ready) {
      ready = true;
      if (waiting !== undefined) play(waiting);
    }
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
      if (ready) play(seconds);
      else waiting = seconds;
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
  const listeners = new Set<(seconds: number) => void>();
  // This player starts by itself unless told not to; only a time the person picked plays.
  const loadAt = (seconds: number, play: boolean) => {
    iframe.src = `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(
      bvid,
    )}&page=${page}&high_quality=1&danmaku=0&autoplay=${play ? 1 : 0}&t=${Math.max(0, Math.floor(seconds))}`;
  };
  loadAt(startAt ?? 0, startAt !== undefined);
  if (startAt !== undefined)
    window.setTimeout(() => listeners.forEach((listener) => listener(startAt)), 0);
  return {
    startsAtRequest: startAt !== undefined,
    hint: tr(
      'B 站的播放器不报进度：点文稿能跳转，播放时不会自动跟着走',
      'Bilibili does not report progress: a line jumps there, but the transcript does not follow',
      'Bilibili は再生位置を返しません。行を押すと移動しますが、再生には追従しません',
    ),
    seek(seconds) {
      loadAt(seconds, true);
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
  if (!scroll) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Not scrollIntoView: it would also move the panels around this page.
  const pane = row.closest<HTMLElement>('.vs-detail-scroll');
  if (!pane || pane.scrollHeight <= pane.clientHeight) return;
  const offset = row.getBoundingClientRect().top - pane.getBoundingClientRect().top;
  pane.scrollTo({
    top: pane.scrollTop + offset - pane.clientHeight * 0.3,
    behavior: still ? 'auto' : 'smooth',
  });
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
