import { TFile } from 'obsidian';
import { formatTimestamp } from '../../core/KnowledgeModel';
import { doubtOf, pointsInOrder } from '../../core/PointList';
import { AttentionAssessment, ProcessingResult, VisualEvidence } from '../../types';
import { tr } from '../../utils/i18n';
import { safeManagedVaultImagePath, safeRemoteImageUrl } from '../../utils/SafeExternalUrl';
import { ViewContext } from '../context';

interface PointsPageOptions {
  /** Plays from there. Not called for a point without a reliable time. */
  onSeek: (seconds: number) => void;
  /** False when no player here can jump to a time. */
  canSeek?: boolean;
}

export interface PointsPage {
  /** The point being talked about at this second. */
  follow(seconds: number): void;
}

/** The points with their times; pressing one plays it and shows the words it came from. */
export function renderPointsPage(
  container: HTMLElement,
  ctx: ViewContext,
  result: ProcessingResult,
  options: PointsPageOptions,
): PointsPage {
  const timed = result.timing_quality !== 'none';
  const points = pointsInOrder(result);

  const rows: Array<{ start: number | null; row: HTMLElement }> = [];
  const mark = (target: HTMLElement | undefined) =>
    rows.forEach(({ row }) => row.toggleClass('is-active', row === target));

  const list = container.createDiv({ cls: 'vs-points' });
  if (points.every(({ start }) => start === null)) list.addClass('is-untimed');
  points.forEach(({ claim, start, quotes, sourced }) => {
    const row = pointRow(list, start, claim.claim, () => {
      list.querySelectorAll('.vs-point.is-open').forEach((other) => {
        if (other !== row.el) setOpen(other as HTMLElement, false);
      });
      setOpen(row.el, true);
      mark(row.el);
      if (start !== null) options.onSeek(start);
    });
    rows.push({ start, row: row.el });
    const doubt = doubtOf(claim, sourced);
    if (doubt) row.text.createSpan({ text: doubt, cls: 'vs-point-doubt' });
    if (quotes.length > 0) {
      const box = row.el.createDiv({ cls: 'vs-point-quotes' });
      quotes.forEach((quote) => {
        const line = box.createEl('blockquote', { text: quote.text });
        if (quote.start !== null && quote.start !== start) {
          line.createSpan({ text: formatTimestamp(quote.start), cls: 'vs-point-quote-time' });
        }
      });
    }
    setOpen(row.el, false);
  });

  renderOnScreen(container, ctx, result, timed, options.onSeek);
  if (result.attention) {
    renderVerdict(
      container,
      result.attention,
      timed && options.canSeek !== false ? options.onSeek : undefined,
      timed,
    );
  }

  return {
    follow(seconds) {
      let current: HTMLElement | undefined;
      for (const { start, row } of rows) {
        if (start === null || start > seconds) break;
        current = row;
      }
      mark(current);
    },
  };
}

function setOpen(row: HTMLElement, open: boolean) {
  const quotes = row.querySelector<HTMLElement>('.vs-point-quotes');
  row.toggleClass('is-open', open && quotes !== null);
  if (!quotes) return;
  quotes.hidden = !open;
  row.querySelector('.vs-point-main')?.setAttribute('aria-expanded', String(open));
}

function pointRow(
  parent: HTMLElement,
  start: number | null,
  text: string,
  onPress: () => void,
): { el: HTMLElement; text: HTMLElement } {
  const el = parent.createDiv({ cls: 'vs-point' });
  const main = el.createEl('button', { cls: 'vs-point-main', attr: { type: 'button' } });
  main.createSpan({ text: start === null ? '' : formatTimestamp(start), cls: 'vs-reader-time' });
  const copy = main.createSpan({ cls: 'vs-point-text' });
  copy.createSpan({ text });
  main.addEventListener('click', onPress);
  return { el, text: copy };
}

function renderOnScreen(
  container: HTMLElement,
  ctx: ViewContext,
  result: ProcessingResult,
  timed: boolean,
  onSeek: (seconds: number) => void,
) {
  const items = result.visual_evidence || [];
  if (items.length === 0) return;
  container.createDiv({ text: tr('画面', 'On screen', '画面'), cls: 'vs-page-heading' });
  const list = container.createDiv({ cls: 'vs-points' });
  items.forEach((item) => {
    const start = timed ? item.start : null;
    const row = pointRow(list, start, item.description, () => {
      if (start !== null) onSeek(start);
    });
    if (item.ocr_text) row.text.createSpan({ text: item.ocr_text, cls: 'vs-reader-visual-text' });
    const image = keyframeFile(ctx, item, result.artifact?.media_asset_root);
    if (image) {
      row.el.createEl('img', {
        cls: 'vs-point-frame',
        attr: { src: ctx.plugin.app.vault.getResourcePath(image), alt: '', loading: 'lazy' },
      });
      return;
    }
    const url = safeRemoteImageUrl(item.keyframe?.url);
    if (url) {
      row.el.createEl('a', {
        text: tr('打开截图', 'Open the frame', '画像を開く'),
        cls: 'vs-point-frame-link',
        href: url,
        attr: { target: '_blank', rel: 'noopener noreferrer' },
      });
    }
  });
}

function keyframeFile(ctx: ViewContext, item: VisualEvidence, root?: string): TFile | null {
  const path = safeManagedVaultImagePath(item.keyframe?.path, root);
  const file = path ? ctx.plugin.app.vault.getAbstractFileByPath(path) : null;
  return file instanceof TFile ? file : null;
}

function renderVerdict(
  container: HTMLElement,
  attention: AttentionAssessment,
  onSeek: ((seconds: number) => void) | undefined,
  timed: boolean,
) {
  const box = container.createDiv({ cls: 'vs-verdict' });
  box.createDiv({ text: attentionLabel(attention.action), cls: 'vs-page-heading' });
  if (attention.rationale) box.createDiv({ text: attention.rationale, cls: 'vs-verdict-why' });
  const ranges = timed ? (attention.must_watch || []).slice(0, 3) : [];
  if (ranges.length === 0) return;
  const line = box.createDiv({ cls: 'vs-verdict-ranges' });
  line.createSpan({ text: tr('先看', 'Start with', '先に見る') });
  ranges.forEach((range) => {
    const text = `${formatTimestamp(range.start)}–${formatTimestamp(range.end)}`;
    if (!onSeek) {
      line.createSpan({ text, attr: { title: range.reason } });
      return;
    }
    const button = line.createEl('button', {
      text,
      cls: 'vs-link-btn',
      attr: { type: 'button', title: range.reason },
    });
    button.addEventListener('click', () => onSeek(range.start));
  });
}

function attentionLabel(action: AttentionAssessment['action']): string {
  return {
    watch: tr('值得完整观看', 'Worth watching in full', '全部見る価値あり'),
    skim: tr('建议选段浏览', 'Skim selected parts', '要所だけ見る'),
    skip: tr('可以跳过', 'Can skip', '飛ばしてよい'),
  }[action];
}
