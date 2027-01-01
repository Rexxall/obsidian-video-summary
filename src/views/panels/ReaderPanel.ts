import { MarkdownView, Platform, TFile, setIcon } from 'obsidian';
import { editableText } from '../../core/EditablePrompts';
import type { Job } from '../../core/JobStore';
import { buildTimestampUrl, formatTimestamp } from '../../core/KnowledgeModel';
import { signInPartition } from '../../core/SiteSignIn';
import { refusedByYouTube } from '../../core/VideoOEmbed';
import { formatTranscriptQuote } from '../../core/TranscriptQuote';
import type { UserHighlight, VideoSegment } from '../../types';
import { tr } from '../../utils/i18n';
import { asRecord } from '../../utils/json';
import {
  isExactHostOrSubdomain,
  safeExternalHttpUrl,
  safeVaultRelativeMediaPath,
} from '../../utils/SafeExternalUrl';
import type { ViewContext } from '../context';
import { place } from '../redraw';
import { caughtText, plainButton, showMenu, toast } from '../ui';

interface PlayerController {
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

interface TranscriptPage {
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

/** No time here that playback could jump to or a quote could name. */
function isUntimed(segment: VideoSegment): boolean {
  return segment.start === null || segment.timing_quality === 'none';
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
    const missing = tr(
      '这次没有返回文稿',
      'No transcript came back this time',
      '今回は文字起こしが返ってきませんでした',
    );
    reader.createDiv({ text: text || missing, cls: text ? 'vs-reader-plain' : 'vs-hint' });
    const nothing = () => undefined;
    return { follow: nothing, shown: nothing, openSearch: nothing };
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
  const hint = (text: string) => reader.createDiv({ text, cls: 'vs-hint' });
  const timing = job.result?.timing_quality;
  if (timing === 'none') {
    hint(
      tr(
        '这份文稿没有可靠的时间点',
        'This transcript has no reliable times',
        'この文字起こしには信頼できる時刻がありません',
      ),
    );
  } else if (timing === 'estimated') {
    hint(
      tr(
        '时间是估算的，引用前对一下视频',
        'Times are estimates; check the video before quoting',
        '時刻は推定です。引用する前に動画で確認してください',
      ),
    );
  }
  if (player.hint) hint(player.hint);

  const list = reader.createDiv({ cls: 'vs-reader-transcript' });
  // With no time on any line, the time column would only repeat --:--.
  list.toggleClass('is-untimed', segments.every(isUntimed));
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

  const highlightLabel = (id: string) =>
    highlights.has(id)
      ? tr('取消重点', 'Unmark highlight', 'ハイライトを外す')
      : tr('标记重点', 'Mark as highlight', 'ハイライトにする');
  // Each line is built once: a search, a highlight or more lines only add, hide or mark rows.
  const rows = new Map<string, HTMLElement>();
  const paintHighlights = () =>
    rows.forEach((row, id) => {
      const star = row.querySelector<HTMLElement>('.vs-reader-highlight');
      const label = highlightLabel(id);
      row.toggleClass('is-highlighted', highlights.has(id));
      if (!star || star.title === label) return;
      star.title = label;
      star.setAttr('aria-label', label);
      star.setAttr('aria-pressed', String(highlights.has(id)));
    });

  const buildRow = (segment: VideoSegment) => {
    const row = createEl('button', {
      cls: 'vs-reader-segment',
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
    row.createSpan({
      text: formatTimestamp(segment.start),
      cls: `vs-reader-time${isUntimed(segment) ? ' is-untimed' : ''}`,
    });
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
    const star = row.createSpan({
      cls: 'vs-reader-highlight',
      attr: { role: 'button', tabindex: '0' },
    });
    setIcon(star, 'star');
    const toggle = () => void toggleHighlight(ctx, job, segment, highlights).then(paintHighlights);
    const onStar = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      toggle();
    };
    star.addEventListener('click', onStar);
    star.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') onStar(event);
    });
    const quoteOf = () => quoteFor(ctx, job, sourceUrl, segment);
    row.addEventListener('dragstart', (event) => {
      event.dataTransfer?.setData('text/plain', quoteOf());
    });
    row.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const quote = quoteOf();
      showMenu(event, [
        {
          title: tr('复制引用', 'Copy quote', '引用をコピー'),
          icon: 'quote',
          onClick: () => {
            void navigator.clipboard
              .writeText(quote)
              .then(() => toast('已复制引用', 'Quote copied', '引用をコピーしました'));
          },
        },
        {
          title: tr('插入到笔记', 'Insert into note', 'ノートに挿入'),
          icon: 'text-cursor-input',
          onClick: () => insertIntoRecentNote(ctx, quote),
        },
        {
          title: highlightLabel(segment.id),
          icon: highlights.has(segment.id) ? 'star-off' : 'star',
          onClick: toggle,
        },
      ]);
    });
    row.addEventListener('click', () => {
      if (segment.start === null || isUntimed(segment)) {
        toast(
          '这段文稿没有可靠时间点',
          'This transcript line has no reliable timestamp',
          'この行には信頼できるタイムスタンプがありません',
        );
        return;
      }
      activeId = segment.id;
      markActiveRow(list, activeId);
      player.seek(segment.start);
    });
    return row;
  };

  const renderRows = () => {
    footer.empty();
    const matching = segments.filter((segment) =>
      `${segment.speaker || ''} ${segment.text} ${segment.visual_text || ''}`
        .toLocaleLowerCase()
        .includes(query),
    );
    const visible = matching.slice(0, query ? 400 : visibleCount);
    place(
      list,
      visible.map((segment) => {
        const row = rows.get(segment.id) ?? buildRow(segment);
        rows.set(segment.id, row);
        return row;
      }),
    );
    paintHighlights();
    markActiveRow(list, activeId);

    if (!query && visibleCount < matching.length) {
      const next = Math.min(PAGE_SIZE, matching.length - visibleCount);
      plainButton(
        footer,
        tr(`继续加载 ${next} 段`, `Load ${next} more`, `さらに ${next} 区間を読み込む`),
        () => {
          visibleCount += next;
          renderRows();
        },
        'vs-text-btn',
      );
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
      const text = tr(
        `${needsReview} 个旧重点待重新定位`,
        `${needsReview} older highlights need relocating`,
        `以前のハイライト ${needsReview} 件の位置を合わせ直す必要があります`,
      );
      list.before(createDiv({ text, cls: 'vs-hint is-warning' }));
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

function quoteFor(ctx: ViewContext, job: Job, sourceUrl: string, segment: VideoSegment): string {
  return formatTranscriptQuote(editableText(ctx.plugin.settings, 'readerQuoteTemplate'), {
    text: segment.text,
    start: isUntimed(segment) ? null : segment.start,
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
    toast(
      '先在主编辑区打开一篇笔记，再插入引用',
      'Open a note in the main editor first, then insert the quote',
      '先にメインのエディタでノートを開いてから、引用を挿入してください',
    );
    return;
  }
  view.editor.replaceSelection(`${text}\n`);
  toast(
    `已插入到 ${view.file?.basename ?? '笔记'}`,
    `Inserted into ${view.file?.basename ?? 'the note'}`,
    `${view.file?.basename ?? 'ノート'} に挿入しました`,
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
  const localPath = safeVaultRelativeMediaPath(job.input.localFile);
  const { app } = ctx.plugin;
  const { vault } = app;
  const localFile = localPath ? vault.getAbstractFileByPath(localPath) : null;
  if (localFile instanceof TFile) {
    return createHtmlPlayer(container, vault.getResourcePath(localFile));
  }

  const safeUrl = safeExternalHttpUrl(sourceUrl) || '';
  const link = safeUrl ? new URL(safeUrl) : null;
  const youtubeId = link && youTubeIdOf(link);
  if (youtubeId) {
    const picture =
      cover || `https://i.ytimg.com/vi/${encodeURIComponent(youtubeId)}/hqdefault.jpg`;
    const elsewhere = (seconds?: number) =>
      createExternalPlayer(
        container,
        job,
        buildTimestampUrl(safeUrl, seconds ?? null) || safeUrl,
        picture,
      );
    if (!Platform.isDesktopApp)
      return createYouTubePlayer(container, youtubeId, startAt, elsewhere);
    const site = youTubeSite(youtubeId);
    return createPagePlayer(container, site, startAt, elsewhere, picture, signInPartition(app));
  }
  const bilibiliId = link && bilibiliIdOf(link);
  if (bilibiliId) {
    if (!Platform.isDesktopApp)
      return createBilibiliPlayer(container, bilibiliId, startAt, partOf(link));
    const elsewhere = (seconds?: number) =>
      createExternalPlayer(
        container,
        job,
        buildTimestampUrl(safeUrl, seconds ?? null) || safeUrl,
        cover,
      );
    const site = bilibiliSite(bilibiliId, partOf(link));
    return createPagePlayer(container, site, startAt, elsewhere, cover, signInPartition(app));
  }

  return createExternalPlayer(container, job, safeUrl, cover);
}

/** The video plays in the browser: its cover opens it, and so does a time when its site takes one. */
function createExternalPlayer(
  container: HTMLElement,
  job: Job,
  safeUrl: string,
  cover?: string,
): PlayerController {
  const fallback = container.createDiv({ cls: 'vs-reader-player-fallback' });
  renderExternalPlayer(container, fallback, job, safeUrl, cover);
  const times = timeListeners();
  // Most of these sites have no link to a moment: opening the page again would start from zero.
  const canSeek = Boolean(buildTimestampUrl(safeUrl, 1));
  return {
    canSeek,
    seek(seconds) {
      const url = canSeek ? safeExternalHttpUrl(buildTimestampUrl(safeUrl, seconds)) : '';
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      times.tell(seconds);
    },
    onTimeChange: times.listen,
    destroy: times.clear,
  };
}

/** The page's parts that follow the playback, told the second it is at. */
function timeListeners() {
  const listeners = new Set<(seconds: number) => void>();
  return {
    tell: (seconds: number) => listeners.forEach((listener) => listener(seconds)),
    listen(listener: (seconds: number) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clear: () => listeners.clear(),
  };
}

/** What the players inside a frame share: they start at the requested second by themselves. */
function framePlayer(
  iframe: HTMLIFrameElement,
  times: ReturnType<typeof timeListeners>,
  startAt: number | undefined,
  playAt: (seconds: number) => void,
): PlayerController {
  const startsAtRequest = startAt !== undefined;
  if (startsAtRequest) window.setTimeout(() => times.tell(startAt), 0);
  return {
    startsAtRequest,
    seek(seconds) {
      playAt(seconds);
      times.tell(seconds);
    },
    onTimeChange: times.listen,
    destroy() {
      times.clear();
      iframe.src = 'about:blank';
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
  renderCover(container, card, cover, {
    icon: 'external-link',
    label: tr('在浏览器里播放', 'Play in the browser', 'ブラウザで再生'),
    onClick: () => window.open(url, '_blank', 'noopener,noreferrer'),
  });
}

/** The cover with the one button that plays the video. */
function renderCover(
  container: HTMLElement,
  card: HTMLElement,
  cover: string | undefined,
  { icon, label, onClick }: { icon: string; label: string; onClick: () => void },
) {
  const open = card.createEl('button', { cls: 'vs-reader-player-open', attr: { type: 'button' } });
  setIcon(open.createSpan({ cls: 'vs-reader-player-icon' }), icon);
  open.createSpan({ text: label });
  open.addEventListener('click', onClick);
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
  const times = timeListeners();
  const onTimeUpdate = () => times.tell(video.currentTime);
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
    onTimeChange: times.listen,
    destroy() {
      video.removeEventListener('timeupdate', onTimeUpdate);
      times.clear();
      video.pause();
      video.removeAttribute('src');
      video.load();
    },
  };
}

/** `elsewhere` makes what takes the player's place when YouTube will not play the video here. */
function createYouTubePlayer(
  container: HTMLElement,
  videoId: string,
  startAt: number | undefined,
  elsewhere: (seconds?: number) => PlayerController,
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
  const times = timeListeners();
  // A time pressed while the player is still loading would be lost; it is kept until it answers.
  let ready = false;
  let waiting: number | undefined;
  let instead: PlayerController | undefined;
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
    if (refusedByYouTube(message)) {
      window.removeEventListener('message', onMessage);
      iframe.remove();
      instead = elsewhere(waiting ?? startAt);
      instead.onTimeChange(times.tell);
      return;
    }
    if (!ready) {
      ready = true;
      if (waiting !== undefined) play(waiting);
    }
    const currentTime = Number(asRecord(message.info).currentTime);
    if (message.event === 'infoDelivery' && Number.isFinite(currentTime)) times.tell(currentTime);
  };
  window.addEventListener('message', onMessage);
  const send = (message: object) =>
    iframe.contentWindow?.postMessage(JSON.stringify({ ...message, id: frameId }), '*');
  iframe.addEventListener('load', () => send({ event: 'listening' }));
  const play = (seconds: number) => {
    send({ event: 'command', func: 'seekTo', args: [seconds, true] });
    send({ event: 'command', func: 'playVideo', args: [] });
  };
  const player = framePlayer(iframe, times, startAt, (seconds) => {
    if (ready) play(seconds);
    else waiting = seconds;
  });
  return {
    ...player,
    seek(seconds) {
      if (!instead) return player.seek(seconds);
      instead.seek(seconds);
    },
    destroy() {
      window.removeEventListener('message', onMessage);
      instead?.destroy();
      player.destroy();
    },
  };
}

/** The part of Electron's <webview> used here; the page in it cannot reach Obsidian or the vault. */
interface WebPage extends HTMLElement {
  executeJavaScript(code: string): Promise<unknown>;
  insertCSS(css: string): Promise<string>;
}

const SIGNED_OUT = 'persist:video-summary-youtube';

/** A site's own player in a <webview>. The scripts run in that page, with its `player` at hand. */
interface PlayerSite {
  url(start: number, signedIn: boolean): string;
  css: string;
  /** True in the page when the person is signed in there. */
  signedIn: string;
  /** Finds the player; null while there is none. */
  player: string;
  /** Returns false when the video will not play here, and null, after pressing play, until it does. */
  begin: string;
  seek(seconds: number): string;
  /** Run once in each page. */
  setup?: string;
}

/** YouTube's embedded player, as Obsidian shows it in a note: it also plays videos that refuse an <iframe>. */
const youTubeSite = (videoId: string): PlayerSite => ({
  // Without autoplay=1: YouTube leaves such a start out of the watch history.
  url: (start) =>
    `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?playsinline=1&rel=0&start=${start}`,
  // YouTube puts its controls over the picture after every jump; here they wait for the pointer.
  css: `body:not(:hover, :has(.ad-showing)) .ytPlayerControlsContainerHost { opacity: 0 !important; }`,
  signedIn: `window.ytcfg?.get('LOGGED_IN') === true`,
  player: `(found => found?.getVideoData ? found : null)(document.querySelector('#movie_player'))`,
  // Through the player, not its <video>: during an ad that one is the ad.
  begin: `if (player.getVideoData().isPlayable === false) return false;
    if (!player.matches('.ad-showing') && [-1, 5].includes(player.getPlayerState())) {
      player.playVideo(); return null;
    }`,
  seek: (seconds) => `player.seekTo(${seconds}, true); player.playVideo();`,
});

/**
 * Signed in, Bilibili's own page with its player filling it: the picture is sharper there and the
 * video counts as watched. That page lets a guest see 30 seconds, so a guest gets the embedded player.
 */
const bilibiliSite = (bvid: string, part: number): PlayerSite => ({
  // With the language in it: outside mainland China the plain address loads, then moves on to this one.
  url: (start, signedIn) =>
    signedIn
      ? `https://www.bilibili.com/zh-Hans/video/${encodeURIComponent(bvid)}/?p=${part}&t=${start}`
      : `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(
          bvid,
        )}&page=${part}&high_quality=1&danmaku=0&autoplay=0&t=${start}`,
  css: `
    .bpx-player-row-dm-wrap, .bpx-player-sending-bar { display: none !important; }
    body:not(:hover) :is(.bpx-player-control-wrap, .bpx-player-top-wrap) { opacity: 0 !important; }
  `,
  signedIn: `/(^|; )DedeUserID=/.test(document.cookie)`,
  player: `window.player?.getCurrentTime ? window.player : null`,
  begin: `if (/\\/video\\//.test(location.pathname)) {
      const screen = document.querySelector('.bpx-player-container')?.dataset.screen;
      if (screen !== 'web' && screen !== 'full') {
        document.querySelector('.bpx-player-ctrl-web')?.click(); return null;
      }
    }
    if (!started && player.isPaused()) { player.play(); return null; }`,
  seek: (seconds) => `player.seek(${seconds}); player.play();`,
  // At the end the page would go on to another video.
  setup: `window.addEventListener('ended', (event) => event.stopImmediatePropagation(), true);`,
});

/** Nothing is asked of the site until the person plays the video or picks a time. */
function createPagePlayer(
  container: HTMLElement,
  site: PlayerSite,
  startAt: number | undefined,
  elsewhere: (seconds?: number) => PlayerController,
  cover?: string,
  signedIn?: string,
): PlayerController {
  const times = timeListeners();
  let page: WebPage | undefined;
  let instead: PlayerController | undefined;
  let ready = false;
  let waiting: number | undefined;
  let clock = 0;
  let uncovering = 0;
  const run = (code: string) =>
    page
      ?.executeJavaScript(
        `(() => { const player = ${site.player}; if (!player) return null; ${code} })()`,
      )
      .catch(() => null);
  // A page may go on to another address by itself; a time pressed meanwhile waits for the new one.
  const play = async (seconds: number) => {
    waiting = undefined;
    if (await run(`${site.seek(Math.max(0, Math.floor(seconds)))} return 1;`)) return;
    waiting ??= seconds;
    ready = false;
  };
  const close = () => {
    window.clearInterval(clock);
    window.clearTimeout(uncovering);
    page?.remove();
  };
  const follow = async () => {
    const seconds = await run(
      `const started = ${ready}; ${site.begin} return player.getCurrentTime();`,
    );
    if (seconds === false && !instead && page?.isConnected) {
      close();
      uncover();
      instead = elsewhere(waiting);
    }
    if (typeof seconds !== 'number') return;
    if (!ready) {
      ready = true;
      uncover();
      if (waiting !== undefined) return void play(waiting);
    }
    times.tell(seconds);
  };
  const uncover = () => {
    card.remove();
    container.removeClass('has-cover');
  };
  // The cover stays until there is a picture, which takes a few seconds the first time.
  const load = (seconds: number) => {
    card.querySelector('button')?.remove();
    uncovering = window.setTimeout(uncover, 10_000);
    open(seconds, signedIn || SIGNED_OUT);
  };
  const open = (seconds: number, partition: string) => {
    page = container.createEl('webview' as 'div', {
      cls: 'vs-reader-iframe is-page',
      attr: {
        partition,
        httpreferrer: 'https://obsidian.md/',
        allowpopups: 'true',
        src: site.url(Math.max(0, Math.floor(seconds)), partition !== SIGNED_OUT),
      },
    }) as unknown as WebPage;
    page.addEventListener('dom-ready', () => void onReady(seconds, partition));
  };
  const onReady = async (seconds: number, partition: string) => {
    const opened = page;
    ready = false;
    void opened?.insertCSS(site.css).catch(() => undefined);
    if (site.setup) void opened?.executeJavaScript(site.setup).catch(() => undefined);
    // Without a sign-in the site may not play the video there, so the player uses a place of its own.
    if (partition !== SIGNED_OUT) {
      const isSignedIn = await opened?.executeJavaScript(site.signedIn).catch(() => undefined);
      // Undefined: the page went on to another address, and says so again when that is ready.
      if (!opened?.isConnected || isSignedIn === undefined) return;
      if (!isSignedIn) {
        opened.remove();
        return open(seconds, SIGNED_OUT);
      }
    }
    window.clearInterval(clock);
    clock = window.setInterval(() => void follow(), 500);
  };
  const card = container.createDiv({ cls: 'vs-reader-player-fallback' });
  renderCover(container, card, cover, {
    icon: 'play',
    label: tr('播放', 'Play', '再生'),
    onClick: () => load(0),
  });
  const startsAtRequest = startAt !== undefined;
  if (startsAtRequest) load(startAt);
  return {
    startsAtRequest,
    seek(seconds) {
      if (instead) return instead.seek(seconds);
      if (!page) load(seconds);
      else if (ready) void play(seconds);
      else waiting = seconds;
      times.tell(seconds);
    },
    onTimeChange: times.listen,
    destroy() {
      close();
      times.clear();
      instead?.destroy();
    },
  };
}

/** On phones, where there is no <webview>. */
function createBilibiliPlayer(
  container: HTMLElement,
  bvid: string,
  startAt: number | undefined,
  part: number,
): PlayerController {
  const iframe = container.createEl('iframe', {
    cls: 'vs-reader-iframe',
    attr: {
      title: tr('Bilibili 视频', 'Bilibili video', 'Bilibili の動画'),
      allow: 'autoplay; fullscreen',
      allowfullscreen: 'true',
    },
  });
  // This player starts by itself unless told not to; only a time the person picked plays.
  const loadAt = (seconds: number, play: boolean) => {
    iframe.src = `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(
      bvid,
    )}&page=${part}&high_quality=1&danmaku=0&autoplay=${play ? 1 : 0}&t=${Math.max(0, Math.floor(seconds))}`;
  };
  loadAt(startAt ?? 0, startAt !== undefined);
  // A jump can only load the player again: several in a row load it once, and a second press on
  // the time it is just opening at does not.
  let last = { second: Math.floor(startAt ?? -1), at: Date.now() };
  let jump = 0;
  const player = framePlayer(iframe, timeListeners(), startAt, (seconds) => {
    window.clearTimeout(jump);
    const second = Math.floor(seconds);
    if (second === last.second && Date.now() - last.at < 3000) return;
    jump = window.setTimeout(() => {
      last = { second, at: Date.now() };
      loadAt(seconds, true);
    }, 250);
  });
  return {
    ...player,
    destroy() {
      window.clearTimeout(jump);
      player.destroy();
    },
    hint: tr(
      'B 站的播放器不报进度：点文稿能跳转，播放时不会自动跟着走',
      'Bilibili does not report progress: a line jumps there, but the transcript does not follow',
      'Bilibili は再生位置を返しません。行を押すと移動しますが、再生には追従しません',
    ),
  };
}

function youTubeIdOf(url: URL): string {
  const [first, second] = url.pathname.split('/').filter(Boolean);
  if (url.hostname === 'youtu.be') return first || '';
  if (!isExactHostOrSubdomain(url.hostname, 'youtube.com')) return '';
  return (url.pathname.startsWith('/shorts/') ? second : url.searchParams.get('v')) || '';
}

function bilibiliIdOf(url: URL): string {
  if (!isExactHostOrSubdomain(url.hostname, 'bilibili.com')) return '';
  return url.pathname.match(/^\/video\/(BV[a-zA-Z0-9]{10})(?:\/|$)/)?.[1] || '';
}

/** The part (?p=2) of a multi-part Bilibili video; 1 when there is none. */
function partOf(url: URL): number {
  const part = Number(url.searchParams.get('p'));
  return Number.isInteger(part) && part > 0 ? part : 1;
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
  list
    .querySelectorAll('.vs-reader-segment.is-active')
    .forEach((row) => row.removeClass('is-active'));
  const id = activeId.replace(/["\\]/g, '\\$&');
  const row = list.querySelector<HTMLElement>(`.vs-reader-segment[data-segment-id="${id}"]`);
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
  if (!artifactId) return [];
  try {
    const artifact = await ctx.plugin.artifactStore.load(artifactId);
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
  const mark = (on: boolean) => (on ? highlights.add(segment.id) : highlights.delete(segment.id));
  mark(!removing);
  const artifactId = job.result?.artifact?.artifact_id;
  if (!artifactId) return;
  try {
    const updated = await ctx.plugin.artifactStore.updateHighlights(artifactId, (current) => {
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
    mark(removing);
    toast(
      `保存重点失败：${caughtText(error)}`,
      `Could not save the highlight: ${caughtText(error)}`,
      `ハイライトを保存できませんでした：${caughtText(error)}`,
    );
  }
}
