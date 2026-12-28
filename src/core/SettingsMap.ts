/**
 * Where each setting lives on the settings page, and which setting a part of a video note answers to.
 * Pure: the page and the note menus look things up here, so both always point at the same row.
 */

export type SettingGroup = 'write' | 'place' | 'ithaca' | 'advanced';

/** A part of a video note that has a setting behind it. */
export type NoteTarget = 'properties' | 'quote' | 'screen' | 'timestamp' | 'style';

type Tr = (zh: string, en: string) => string;

/** Row names (as the page shows them, in the current language) for each group. Anything not listed goes to 'advanced'. */
export function settingPlacements(tr: Tr): Record<Exclude<SettingGroup, 'advanced'>, string[]> {
  return {
    write: [
      tr('写作风格', 'Writing style'),
      tr('默认语言', 'Default language'),
      tr('默认理解深度', 'Default depth'),
      tr('默认内容类型', 'Default content type'),
      tr('读画面', 'Read the screen'),
      tr('用什么看画面', 'Read the screen with'),
      tr('观看价值判断', 'Worth watching?'),
      tr('生成学习练习', 'Generate learning exercises'),
      tr('同时出三道简答题', 'Also three short-answer questions'),
      tr('默认属性', 'Default properties'),
      tr('文章的标签', 'Article tags'),
      tr('文稿引用格式', 'Transcript quote format'),
    ],
    place: [
      tr('输出文件夹', 'Output folder'),
      tr('自动保存', 'Save automatically'),
      tr('处理后自动重命名', 'Rename after processing'),
      tr('重命名冲突策略', 'Name clash'),
      tr('视频笔记用阅读视图打开', 'Open video notes in reading view'),
      tr('时间戳在 Obsidian 里播放', 'Play timestamps in Obsidian'),
      tr('笔记里的画面', 'Frames in the note'),
      tr('只保留指向已有笔记的双链', 'Keep only links to existing notes'),
    ],
    ithaca: [
      tr('Ithaca 手账外观', 'Ithaca notebook look'),
      tr('主题标记', 'Theme marks'),
      tr('数字用衬线', 'Serif numbers'),
      tr('笔记样式类', 'Note CSS class'),
    ],
  };
}

/** The settings row a note part answers to. */
export function targetSettingName(target: NoteTarget, tr: Tr): string {
  switch (target) {
    case 'properties':
      return tr('默认属性', 'Default properties');
    case 'quote':
      return tr('文稿引用格式', 'Transcript quote format');
    case 'screen':
      return tr('笔记里的画面', 'Frames in the note');
    case 'timestamp':
      return tr('时间戳在 Obsidian 里播放', 'Play timestamps in Obsidian');
    default:
      return tr('写作风格', 'Writing style');
  }
}

/** The note menu item for a part: what changing it means to the reader. */
export function targetMenuTitle(target: NoteTarget, tr: Tr): string {
  switch (target) {
    case 'properties':
      return tr('视频总结：改默认属性…', 'Video Summary: change default properties…');
    case 'quote':
      return tr('视频总结：改引语的格式…', 'Video Summary: change the quote format…');
    case 'screen':
      return tr('视频总结：改画面的显示方式…', 'Video Summary: change how frames show…');
    case 'timestamp':
      return tr('视频总结：改时间戳怎么打开…', 'Video Summary: change how timestamps open…');
    default:
      return tr('视频总结：改这一节的写法…', 'Video Summary: change how this is written…');
  }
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
