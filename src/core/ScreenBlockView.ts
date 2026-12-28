import { setIcon, type App, type MarkdownPostProcessorContext } from 'obsidian';

import { tr } from '../utils/i18n';
import { screenTextLabel, screenTextLines, type ScreenBlockMode } from './ScreenBlockMode';

const DONE = 'vsScreen';
const FRAME = /-画面-\d+\.(?:jpe?g|png|webp)$/i;

/**
 * The note writer may place a frame itself, as "![caption](frame) [m:ss](link)" in a paragraph.
 * Such a paragraph is given the shape of a screen block, so it folds like the others.
 */
function wrapWrittenFrames(el: HTMLElement): void {
  for (const p of Array.from(el.querySelectorAll<HTMLElement>('p'))) {
    if (p.closest('.callout')) continue;
    const embeds = p.querySelectorAll<HTMLElement>(':scope > .internal-embed');
    if (embeds.length !== 1) continue;
    const embed = embeds[0];
    if (!FRAME.test(embed.getAttribute('src') ?? '')) continue;
    // Only the frame, its time links and blanks; a frame inside running text stays as it is.
    const rest = Array.from(p.childNodes).filter((node) => node !== embed);
    const plain = rest.every(
      (node) =>
        (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) ||
        (node instanceof HTMLElement && node.tagName === 'A') ||
        (node instanceof HTMLElement && node.tagName === 'BR'),
    );
    if (!plain) continue;
    const callout = createDiv({ cls: ['callout', 'is-bare'], attr: { 'data-callout': 'screen' } });
    const inner = callout
      .createDiv({ cls: 'callout-title' })
      .createDiv({ cls: 'callout-title-inner' });
    inner.appendText(tr('屏幕', 'Screen'));
    for (const link of rest.filter((node): node is HTMLElement => node instanceof HTMLElement)) {
      if (link.tagName !== 'A') continue;
      inner.appendText(' ');
      inner.append(link);
    }
    const caption = embed.getAttribute('alt')?.trim();
    // Some notes caption a frame with nothing but its time, which the link already shows.
    if (caption && !/^[\d:\s]+$/.test(caption)) inner.appendText(` ${caption}`);
    callout.createDiv({ cls: 'callout-content' }).append(embed);
    p.replaceWith(callout);
  }
}

export function decorateScreenBlocks(
  app: App,
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext,
  mode: () => ScreenBlockMode,
): void {
  wrapWrittenFrames(el);
  const callouts = el.matches('.callout[data-callout="screen"]')
    ? [el]
    : Array.from(el.querySelectorAll<HTMLElement>('.callout[data-callout="screen"]'));
  for (const callout of callouts) {
    if (callout.dataset[DONE]) continue;
    const title = callout.querySelector<HTMLElement>(':scope > .callout-title');
    const content = callout.querySelector<HTMLElement>(':scope > .callout-content');
    if (!title || !content) continue;
    callout.dataset[DONE] = '1';
    callout.addClass('vs-screen');
    // In reading view the block sits alone in its section; folded film frames line up by section.
    const cell = callout.parentElement === el && el.childElementCount === 1 ? el : null;
    cell?.addClass('vs-screen-cell');

    const src = content.querySelector('.internal-embed')?.getAttribute('src');
    const file = src ? app.metadataCache.getFirstLinkpathDest(src, ctx.sourcePath) : null;
    if (file) {
      const thumb = createEl('img', { cls: 'vs-screen-thumb', attr: { alt: '', loading: 'lazy' } });
      thumb.src = app.vault.getResourcePath(file);
      title.prepend(thumb);
      callout.addClass('has-thumb');
    }
    const chevron = title.createSpan({ cls: 'vs-screen-chevron' });
    setIcon(chevron, 'chevron-right');

    for (const pre of Array.from(content.querySelectorAll<HTMLElement>(':scope > pre'))) {
      const lines = screenTextLines(pre.querySelector('code')?.textContent ?? '');
      const details = createEl('details', { cls: 'vs-screen-text' });
      details.createEl('summary', { text: screenTextLabel(lines) });
      pre.replaceWith(details);
      details.append(pre);
    }

    // The note folds the block with Obsidian's own marker (> [!screen]-) for readers without the
    // plugin. Here the plugin draws and folds it, so Obsidian's fold steps aside.
    const releaseNativeFold = () => {
      callout.removeClass('is-collapsible', 'is-collapsed');
      content.style.removeProperty('display');
      title.querySelector(':scope > .callout-fold')?.remove();
    };
    releaseNativeFold();
    const setFolded = (folded: boolean) => {
      callout.toggleClass('is-folded', folded);
      cell?.toggleClass('is-folded', folded);
      title.setAttribute('aria-expanded', String(!folded));
      if (folded) callout.removeClass('is-zoomed');
    };
    title.setAttribute('role', 'button');
    title.setAttribute('tabindex', '0');
    setFolded(mode() !== 'open');

    const toggle = (event: Event) => {
      // The time is a link to that second of the video; it keeps working.
      if ((event.target as HTMLElement | null)?.closest('a')) return;
      event.preventDefault();
      event.stopPropagation();
      setFolded(!callout.hasClass('is-folded'));
      // Obsidian's own fold handler may run on the same click: undo it right after.
      window.setTimeout(releaseNativeFold, 0);
    };
    title.addEventListener('click', toggle);
    title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') toggle(event);
    });
    // The frame itself: small beside the text, full width on a click.
    content.addEventListener('click', (event) => {
      if (!(event.target as HTMLElement | null)?.closest('.internal-embed')) return;
      event.preventDefault();
      event.stopPropagation();
      callout.toggleClass('is-zoomed', !callout.hasClass('is-zoomed'));
    });
  }
}
