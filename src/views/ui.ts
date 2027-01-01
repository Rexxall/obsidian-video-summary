import { Menu, Notice, setIcon } from 'obsidian';
import { isPlaceholderCover, smallerCover } from '../core/CoverPlaceholder';
import type { Job } from '../core/JobStore';
import { normalizeRemoteCoverUrl, VideoNoteEntry } from '../core/NoteIndex';
import { fire } from '../utils/fire';
import { interfaceLanguage, tr } from '../utils/i18n';
import { keepTogetherParts } from '../utils/phrases';
import type { ViewContext } from './context';
import { part } from './redraw';

/** A notice in all three interface languages. */
export function toast(zh: string, en: string, ja: string, ms?: number) {
  new Notice(tr(zh, en, ja), ms);
}

export function copyText(text: string) {
  void navigator.clipboard.writeText(text);
  toast('已复制', 'Copied', 'コピーしました');
}

/** What was caught, for a notice. */
export function caughtText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface MenuItemSpec {
  title: string;
  icon?: string;
  disabled?: boolean;
  /** 筛选菜单里标出当前选中的一项 */
  checked?: boolean;
  /** 在这一项前面加分隔线，用来分组 */
  separatorBefore?: boolean;
  onClick: () => void | Promise<void>;
}

/** A button without a style of its own. */
export function plainButton(
  parent: HTMLElement,
  text: string,
  onClick: () => unknown,
  cls = '',
  attr: Record<string, string> = {},
): HTMLButtonElement {
  const button = parent.createEl('button', { text, cls, attr: { type: 'button', ...attr } });
  button.addEventListener('click', fire(onClick));
  return button;
}

/** 图标按钮，统一走 lucide，不再用 emoji 当图标 */
export function iconButton(
  parent: HTMLElement,
  icon: string,
  label: string,
  onClick: (event: MouseEvent) => void,
  extraCls = '',
): HTMLButtonElement {
  const button = parent.createEl('button', {
    cls: `vs-icon-btn ${extraCls}`.trim(),
    attr: { type: 'button', 'aria-label': label, title: label },
  });
  setIcon(button, icon);
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick(event);
  });
  return button;
}

/** 文本按钮（次要操作） */
export function textButton(
  parent: HTMLElement,
  label: string,
  onClick: () => void,
  extraCls = '',
): HTMLButtonElement {
  const button = parent.createEl('button', {
    text: label,
    cls: `vs-text-btn ${extraCls}`.trim(),
    attr: { type: 'button' },
  });
  button.addEventListener('click', (event) => {
    event.preventDefault();
    onClick();
  });
  return button;
}

/** Makes a row's text work as a button, from the keyboard too. */
export function pressable(el: HTMLElement, label: string, onPress: () => void) {
  el.addEventListener('click', onPress);
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', label);
  el.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    el.click();
  });
}

/** Opens the options with the transcript field and the file field out. */
export function openSourceFields(ctx: ViewContext) {
  ctx.state.advancedOpen = true;
  ctx.state.sourcesOpen = true;
  ctx.renderAll();
}

/** 配置 chip：一行显示当前值，点开是菜单，省掉一排 select */
export function configChip(
  parent: HTMLElement,
  label: string,
  value: string,
  items: MenuItemSpec[],
): HTMLElement {
  const chip = parent.createEl('button', {
    cls: 'vs-chip',
    attr: { type: 'button', 'aria-label': label, title: `${label}：${value}` },
  });
  chip.createSpan({ text: value, cls: 'vs-chip-value' });
  setIcon(chip.createSpan({ cls: 'vs-chip-caret' }), 'chevron-down');
  chip.addEventListener('click', (event) => {
    event.preventDefault();
    showMenu(event, items);
  });
  return chip;
}

/** Items that are false or null are left out. */
export function showMenu(event: MouseEvent, items: Array<MenuItemSpec | false | null>) {
  const menu = new Menu();
  items.forEach((spec) => {
    if (!spec) return;
    if (spec.separatorBefore) menu.addSeparator();
    menu.addItem((item) => {
      item.setTitle(spec.title);
      if (spec.icon) item.setIcon(spec.icon);
      if (spec.disabled) item.setDisabled(true);
      if (spec.checked !== undefined) item.setChecked(spec.checked);
      item.onClick(fire(spec.onClick));
    });
  });
  // A key press has no pointer position: open under the button instead of in the corner.
  const button = event.type === 'click' && event.detail === 0 ? event.currentTarget : null;
  if (button instanceof HTMLElement) {
    const box = button.getBoundingClientRect();
    menu.showAtPosition({ x: box.right, y: box.bottom + 4, left: true });
    return;
  }
  menu.showAtMouseEvent(event);
}

/** 状态点 + 文案 */
export function statusMeta(status: string): { label: string; cls: string } {
  const known: Record<string, [label: string, cls: string]> = {
    success: [tr('已完成', 'Done', '完了'), 'is-success'],
    running: [tr('处理中', 'Processing', '処理中'), 'is-running'],
    interrupted: [tr('已中断', 'Interrupted', '中断'), 'is-interrupted'],
    error: [tr('失败', 'Failed', '失敗'), 'is-error'],
    review: [tr('待确认', 'To confirm', '確認待ち'), 'is-review'],
    cancelled: [tr('已取消', 'Cancelled', 'キャンセル済み'), 'is-muted'],
    queued: [tr('排队中', 'Queued', '待機中'), 'is-queued'],
  };
  const [label, cls] = known[status] ?? [tr('待处理', 'Pending', '未処理'), 'is-pending'];
  return { label, cls };
}

/** 状态胶囊：彩字 + 同色淡底。可点击时（例如失败行的"重试"）传 onClick */
export function statusPill(
  parent: HTMLElement,
  status: string,
  options: { label?: string; onClick?: () => void | Promise<void>; title?: string } = {},
): HTMLElement {
  const meta = statusMeta(status);
  const text = options.label ?? meta.label;
  const { onClick } = options;
  if (!onClick) return parent.createSpan({ text, cls: `vs-pill ${meta.cls}` });
  const pill = parent.createEl('button', {
    text,
    cls: `vs-pill ${meta.cls} is-clickable`,
    attr: { type: 'button', title: options.title ?? text },
  });
  pill.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    fire(onClick)();
  });
  return pill;
}

/** 分段控件（tab / 模式切换共用） */
export function segmented<T extends string>(
  parent: HTMLElement,
  items: Array<{ value: T; label: string; count?: string; icon?: string }>,
  active: T,
  onSelect: (value: T) => void,
): HTMLElement {
  const row = part(parent.createDiv({ cls: 'vs-seg', attr: { role: 'tablist' } }));
  items.forEach((item) => {
    const selected = item.value === active;
    const seg = row.createEl('button', {
      cls: `vs-seg-item${selected ? ' is-active' : ''}`,
      attr: { type: 'button', role: 'tab', 'aria-selected': String(selected) },
    });
    if (item.icon) setIcon(seg.createSpan({ cls: 'vs-seg-icon' }), item.icon);
    seg.createSpan({ text: item.label });
    if (item.count) seg.createSpan({ text: item.count, cls: 'vs-seg-count' });
    seg.addEventListener('click', (event) => {
      event.preventDefault();
      if (!selected) onSelect(item.value);
    });
  });
  return row;
}

/**
 * A cover from the web. A YouTube cover too large for the video gives way to the next size; with
 * none left, `onGone` runs.
 */
export function coverImage(
  parent: HTMLElement,
  cls: string,
  cover: string,
  onGone: (img: HTMLImageElement) => void,
  attr: Record<string, string> = {},
) {
  const img = parent.createEl('img', {
    cls,
    attr: { src: cover, alt: '', decoding: 'async', referrerpolicy: 'no-referrer', ...attr },
  });
  let src = cover;
  const drop = () => {
    const smaller = smallerCover(src);
    if (!smaller) {
      onGone(img);
      return;
    }
    src = smaller;
    img.src = smaller;
  };
  img.addEventListener('error', drop);
  // YouTube 对没有封面的视频返回一张 120×90 的灰色占位图，也当作没有封面
  img.addEventListener('load', () => {
    if (isPlaceholderCover(src, img.naturalWidth, img.naturalHeight)) drop();
  });
}

/** 后端封面只允许受信平台的 HTTPS 图片；本机/私网资源必须先本地化。 */
export function safeCoverUrl(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? normalizeRemoteCoverUrl(value) : undefined;
}

/** The cover for a job or past run; one nobody has yet is looked up, for the next draw. */
export function coverFor(
  ctx: ViewContext,
  entry: VideoNoteEntry | undefined,
  url: string | undefined,
  fromResult?: unknown,
): string | undefined {
  const { noteIndex } = ctx.plugin;
  const cover = safeCoverUrl(fromResult) || entry?.cover;
  if (cover) return cover;
  if (entry) noteIndex.ensureCover(entry.path);
  if (url) noteIndex.ensureCoverForUrl(url);
  return noteIndex.coverForUrl(url);
}

/**
 * 视频缩略图：有封面用封面，没有就用斜纹占位；左缘一道平台色条，右下角时长。
 * 封面来源是笔记 frontmatter 的 cover/image，拿不到很正常，不当错误处理。
 */
export function thumbnail(
  parent: HTMLElement,
  options: {
    cover?: string;
    platform?: string;
    duration?: string;
    /** sm = 44×26 列表行用；lg = 76×44 任务卡用 */
    size?: 'sm' | 'lg';
  },
): HTMLElement {
  const thumb = parent.createDiv({
    cls: `vs-thumb${options.size === 'lg' ? ' is-lg' : ''} ${platformClass(options.platform)}`,
  });

  // 封面缺失或加载失败时，显示平台图标（平台色浅底），不留灰块。它完全在本地生成，
  // 不会为了填满列表而额外请求第三方元数据，也不会伪装成真实视频截图。
  const placeholder = thumb.createSpan({
    cls: 'vs-thumb-placeholder',
    attr: { 'aria-hidden': 'true' },
  });
  setIcon(placeholder, PLATFORM_ICONS[options.platform ?? ''] ?? 'link');
  // Obsidian 自带的 lucide 不含品牌图标，缺图时退回播放图标
  if (!placeholder.firstChild) setIcon(placeholder, 'play');

  const markEmpty = () => thumb.addClass('is-empty');
  if (options.cover) {
    const onGone = (img: HTMLImageElement) => {
      img.remove();
      markEmpty();
    };
    coverImage(thumb, 'vs-thumb-img', options.cover, onGone, { loading: 'lazy' });
  } else {
    markEmpty();
  }
  thumb.createSpan({ cls: 'vs-thumb-bar' });
  if (options.duration) {
    thumb.addClass('has-time');
    thumb.createSpan({ text: options.duration, cls: 'vs-thumb-time' });
  }
  return thumb;
}

const PLATFORM_ICONS: Record<string, string> = {
  youtube: 'play',
  bilibili: 'tv',
  douyin: 'music',
  tiktok: 'music',
  xiaohongshu: 'book-open',
  x: 'message-circle',
  wechat: 'newspaper',
  local: 'file-video',
};
const PLATFORMS_WITH_COLOUR = ['youtube', 'bilibili', 'douyin', 'tiktok', 'xiaohongshu'];

export function platformClass(platform = ''): string {
  return PLATFORMS_WITH_COLOUR.includes(platform) ? `is-${platform}` : 'is-generic';
}

/** 平台名，带平台色 */
export function platformText(parent: HTMLElement, platform: string | undefined, label: string) {
  return parent.createSpan({ text: label, cls: `vs-platform ${platformClass(platform)}` });
}

const twoDigits = (value: number) => String(value).padStart(2, '0');

/** mm:ss，用于"已用 01:24" */
export function formatClock(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '00:00';
  const total = Math.floor(ms / 1000);
  return `${twoDigits(Math.floor(total / 60))}:${twoDigits(total % 60)}`;
}

export function modeLabel(mode: string): string {
  if (mode === 'transcript-only') return tr('仅文稿', 'Transcript only', '文字起こしのみ');
  if (mode === 'info-only') return tr('仅信息', 'Info only', '情報のみ');
  return tr('完整总结', 'Full summary', 'フル要約');
}

export function languageLabel(language: string): string {
  return language === 'en' ? 'English' : language === 'ja' ? '日本語' : '中文';
}

export function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0s';
  const total = Math.floor(ms / 1000);
  const minutes = Math.floor(total / 60);
  return minutes === 0 ? `${total}s` : `${minutes}m ${twoDigits(total % 60)}s`;
}

export function formatRelative(timestamp: number): string {
  const minutes = Math.floor((Date.now() - timestamp) / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (minutes < 1) return tr('刚刚', 'Just now', 'たった今');
  if (hours < 1) return tr(`${minutes} 分钟前`, `${minutes} min ago`, `${minutes} 分前`);
  if (days < 1) return tr(`${hours} 小时前`, `${hours} h ago`, `${hours} 時間前`);
  if (days < 30) return tr(`${days} 天前`, `${days} days ago`, `${days} 日前`);
  return new Date(timestamp).toLocaleDateString('zh-CN');
}

/** 解析 "2026/7/26 10:20:31" 这类本地化时间串，失败返回 null */
export function parseLocaleTime(value: string): number | null {
  const parsed = Date.parse(value);
  if (!Number.isNaN(parsed)) return parsed;
  const match = value.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D+(\d{1,2}):(\d{2}):?(\d{2})?/);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part || 0));
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

interface EmptyAction {
  label: string;
  run: () => void;
}

/** An empty or waiting state with at most one main action (and one quieter alternative). */
export function emptyState(
  parent: HTMLElement,
  icon: string,
  title: string,
  hint?: string,
  action?: EmptyAction,
  secondary?: EmptyAction,
) {
  // The interface language, so Japanese lines break between phrases (see styles.css).
  const wrapper = parent.createDiv({ cls: 'vs-empty', attr: { lang: interfaceLanguage() } });
  setIcon(wrapper.createDiv({ cls: 'vs-empty-icon' }), icon);
  wrapper.createDiv({ text: title, cls: 'vs-empty-title' });
  if (hint) wrapper.createDiv({ text: hint, cls: 'vs-empty-hint' });
  if (!action && !secondary) return;
  const row = wrapper.createDiv({ cls: 'vs-empty-actions' });
  if (action) plainButton(row, action.label, action.run, 'mod-cta');
  if (secondary) plainButton(row, secondary.label, secondary.run);
}

/** A run's log, newest first. */
export function logLines(box: HTMLElement, logs: Job['logs'], locale?: string) {
  [...logs].reverse().forEach((entry) => {
    const line = box.createDiv({ cls: 'vs-log-line' });
    line.createSpan({ text: new Date(entry.time).toLocaleTimeString(locale), cls: 'vs-log-time' });
    line.createSpan({ text: entry.text, cls: 'vs-log-text' });
  });
}

/** Writes a sentence in which quoted names (a button, a menu item) stay on one line. */
export function appendPhrased(parent: HTMLElement, text: string) {
  for (const part of keepTogetherParts(text)) {
    if (part.keep) parent.createSpan({ cls: 'vs-keep', text: part.text });
    else parent.appendText(part.text);
  }
}
