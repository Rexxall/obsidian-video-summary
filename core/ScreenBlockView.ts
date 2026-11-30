import { setIcon, type App, type MarkdownPostProcessorContext } from 'obsidian';

import { screenTextLabel, screenTextLines, type ScreenBlockMode } from './ScreenBlockMode';

const DONE = 'vsScreen';

export function decorateScreenBlocks(
  app: App,
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext,
  mode: () => ScreenBlockMode,
): void {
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
