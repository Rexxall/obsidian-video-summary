/**
 * The sample note at the top of the settings page. Each part shows what its setting does today and
 * opens that setting on a click. Parts the plugin draws itself are real previews; the written text
 * depends on the model, so it is marked as an illustration.
 */

import { editableText } from '../core/EditablePrompts';
import { formatTranscriptQuote } from '../core/TranscriptQuote';
import type { VideoSummarySettings } from '../types';
import { tr } from '../utils/i18n';

interface Part {
  label: string;
  /** The settings row it opens, by its name on the page. */
  setting: string;
  /** Depends on the model: drawn as an illustration. */
  sketch?: boolean;
  draw: (el: HTMLElement) => void;
}

const SAMPLE_URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

/** Markdown links and wikilinks shown as their text, the way reading view shows them. */
const plain = (md: string) =>
  md
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1')
    .replace(/^>\s?/gm, '');

function parts(settings: VideoSummarySettings): Part[] {
  const props = (settings.defaultNoteProperties ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[^:#][^:]*:/.test(l))
    .slice(0, 3);
  return [
    {
      label: tr('属性', 'Properties'),
      setting: tr('默认属性', 'Default properties'),
      draw: (el) => {
        const grid = el.createDiv({ cls: 'vs-preview-props' });
        for (const line of props.length ? props : ['tags: type/video']) {
          const at = line.indexOf(':');
          grid.createSpan({ text: line.slice(0, at).trim() });
          grid.createSpan({ text: line.slice(at + 1).trim() || '—' });
        }
      },
    },
    {
      label: tr('值不值得看', 'Worth watching'),
      setting: tr('观看价值判断', 'Worth watching?'),
      draw: (el) => {
        if (settings.attentionAssessmentEnabled)
          el.createDiv({
            cls: 'vs-preview-callout',
            text: tr('值得看完：19 秒，只有一个画面。', 'Worth finishing: 19 seconds, one shot.'),
          });
        else
          el.createDiv({
            cls: 'vs-preview-off',
            text: tr('已关闭，笔记里不写这一句', 'Off: no such line in the note'),
          });
      },
    },
    {
      label: tr('正文 · 写作风格（示意）', 'Body · writing style (illustration)'),
      setting: tr('写作风格', 'Writing style'),
      sketch: true,
      draw: (el) => {
        el.createDiv({
          cls: 'vs-preview-body',
          text: tr(
            '视频只对准一头大象，指出它的鼻子非常长，然后就结束了。',
            'The camera stays on one elephant, notes that its trunk is very long, and ends.',
          ),
        });
        el.createDiv({
          cls: 'vs-preview-note',
          text: tr(
            '这部分由模型按写作风格写成，改了要重新处理才看得到。',
            'Written by the model from the writing style; a change shows after the video is processed again.',
          ),
        });
      },
    },
    {
      label: tr('画面', 'Frames'),
      setting: tr('笔记里的画面', 'Frames in the note'),
      draw: (el) => {
        const mode = settings.screenBlocks;
        if (mode === 'open') {
          const frame = el.createDiv({ cls: 'vs-preview-frame is-open' });
          frame.createDiv({ cls: 'vs-preview-thumb is-large' });
          frame.createDiv({ text: tr('00:04 · 大象围栏', '00:04 · The elephant enclosure') });
          return;
        }
        const row = el.createDiv({ cls: `vs-preview-frame${mode === 'film' ? ' is-film' : ''}` });
        for (let i = 0; i < (mode === 'film' ? 3 : 1); i++)
          row.createSpan({ cls: 'vs-preview-thumb' });
        row.createSpan({ cls: 'vs-preview-time', text: '00:04' });
        row.createSpan({ text: tr('大象围栏', 'The elephant enclosure') });
      },
    },
    {
      label: tr('时间戳', 'Timestamps'),
      setting: tr('时间戳在 Obsidian 里播放', 'Play timestamps in Obsidian'),
      draw: (el) => {
        const p = el.createDiv();
        p.createSpan({ cls: 'vs-preview-time', text: '00:05' });
        p.appendText(tr('　说话者站在围栏前。', '  The speaker stands by the fence.'));
        p.createSpan({
          cls: 'vs-preview-hint',
          text: settings.playTimestampsInObsidian
            ? tr('点了在旁边播放', 'plays beside the note')
            : tr('点了在浏览器打开', 'opens in the browser'),
        });
      },
    },
    {
      label: tr('引语', 'Quotes'),
      setting: tr('文稿引用格式', 'Transcript quote format'),
      draw: (el) => {
        const quote = formatTranscriptQuote(editableText(settings, 'readerQuoteTemplate'), {
          text: 'they have really, really, really long trunks',
          start: 12,
          sourceUrl: SAMPLE_URL,
          title: 'Me at the zoo',
          notePath: 'Me at the zoo.md',
        });
        el.createDiv({ cls: 'vs-preview-quote', text: plain(quote) });
      },
    },
  ];
}

/**
 * Draws the sample note into `parent`; `pick` gets the settings row name of a clicked part.
 * Returns a redraw for after a setting changes.
 */
export function renderNotePreview(
  parent: HTMLElement,
  settings: VideoSummarySettings,
  pick: (setting: string) => void,
): () => void {
  const card = parent.createDiv({ cls: 'vs-note-preview' });
  const draw = () => {
    card.empty();
    card.createDiv({
      cls: 'vs-preview-caption',
      text: tr(
        '示例笔记 · 点一块，跳到管它的设置',
        'Sample note · click a part to open its setting',
      ),
    });
    card.createDiv({ cls: 'vs-preview-title', text: 'Me at the zoo' });
    for (const part of parts(settings)) {
      const zone = card.createDiv({
        cls: `vs-preview-part${part.sketch ? ' is-sketch' : ''}`,
        attr: { role: 'button', tabindex: '0', 'aria-label': part.label },
      });
      zone.createSpan({ cls: 'vs-preview-label', text: part.label });
      part.draw(zone);
      const open = () => {
        card
          .querySelectorAll('.vs-preview-part.is-picked')
          .forEach((z) => z.removeClass('is-picked'));
        zone.addClass('is-picked');
        pick(part.setting);
      };
      zone.addEventListener('click', open);
      zone.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      });
    }
  };
  draw();
  return draw;
}
