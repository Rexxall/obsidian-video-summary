/**
 * Which setting a part of a video note answers to, by the name of its row on the settings page.
 */

/** A part of a video note that has a setting behind it. */
export type NoteTarget = 'properties' | 'quote' | 'screen' | 'timestamp' | 'style';

type Tr = (zh: string, en: string) => string;

/** The settings row a note part answers to. */
export function targetSettingName(target: NoteTarget, tr: Tr): string {
  return {
    properties: tr('默认属性', 'Default properties'),
    quote: tr('文稿引用格式', 'Transcript quote format'),
    screen: tr('笔记里的画面', 'Frames in the note'),
    timestamp: tr('时间戳在 Obsidian 里播放', 'Play timestamps in Obsidian'),
    style: tr('写作风格', 'Writing style'),
  }[target];
}

/** The note menu item for a part: what changing it means to the reader. */
export function targetMenuTitle(target: NoteTarget, tr: Tr): string {
  return {
    properties: tr('视频总结：改默认属性…', 'Video Summary: change default properties…'),
    quote: tr('视频总结：改引语的格式…', 'Video Summary: change the quote format…'),
    screen: tr('视频总结：改画面的显示方式…', 'Video Summary: change how frames show…'),
    timestamp: tr('视频总结：改时间戳怎么打开…', 'Video Summary: change how timestamps open…'),
    style: tr('视频总结：改这一节的写法…', 'Video Summary: change how this is written…'),
  }[target];
}

const TIMESTAMP_LINK = /\[\d{1,2}:\d{2}(?::\d{2})?\]\(/;
const CALLOUT_HEAD = /^>\s*\[!([\w-]+)\]/;

/**
 * Which setting the line under the cursor answers to: the properties block, a frame block, a quote
 * (a plain `>` block, as quotes are inserted), a line with a timestamp link, and otherwise the written
 * text, which follows the writing style.
 */
export function targetForLine(lines: string[], line: number): NoteTarget {
  if (lines[0]?.trim() === '---') {
    const close = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (close > 0 && line <= close) return 'properties';
  }
  const text = lines[line] ?? '';
  if (text.trimStart().startsWith('>')) {
    for (let i = line; i >= 0 && (lines[i] ?? '').trimStart().startsWith('>'); i--) {
      const head = CALLOUT_HEAD.exec((lines[i] ?? '').trimStart());
      if (head) return head[1].toLowerCase() === 'screen' ? 'screen' : 'style';
    }
    return 'quote';
  }
  if (TIMESTAMP_LINK.test(text)) return 'timestamp';
  return 'style';
}
