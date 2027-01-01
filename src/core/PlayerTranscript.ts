/**
 * A transcript copied out of YouTube's transcript panel arrives as three lines per caption: the
 * time ("1:04"), the time read aloud for screen readers ("1分钟4秒钟", "1 minute, 4 seconds"), and
 * the words, with the panel's own heading and chapter titles mixed in. Pasted as is, the model
 * reads a third of the lines as numbers. This turns it into one "[1:04] words" line per caption and
 * a heading per chapter, so the times survive into the note and can be linked.
 *
 * Text that does not look like a panel copy is returned unchanged.
 */

const TIME = /^\d{1,2}(?::\d{2}){1,2}$/;
const INLINE_TIME = /^(\d{1,2}(?::\d{2}){1,2})\s+(\S.*)$/;

const HOURS = '小时|小時|時間|hours?';
const MINUTES = '分钟|分鐘|分|minutes?';
const UNIT = `(${HOURS}|${MINUTES}|秒钟|秒鐘|秒|seconds?)`;

/** "12秒钟", "1分钟4秒钟", "2 minutes", "1 hour, 2 minutes, 3 seconds", "1分4秒", "1 時間 2 分". */
const SPOKEN_DURATION = new RegExp(`^(?:\\d+\\s*${UNIT}[\\s,，、]*)+$`, 'i');

/** The panel's own heading, copied along when the whole panel is selected. */
const PANEL_HEADING =
  /^(?:在此视频中|在此影片中|章节|章節|转写文稿|轉錄稿|文字记录|搜索转写内容|搜尋轉錄稿|In this video|Chapters|Transcript|Search transcript|この動画の内容|チャプター|文字起こし|文字起こしを検索)$/i;

/** "第 1 章：Title", "Chapter 1: Title", "チャプター 1: Title". */
const CHAPTER = /^(?:第\s*\d+\s*章|Chapter\s+\d+|チャプター\s*\d+)\s*[:：]\s*(.+)$/i;

/** "1:02:03" → 3723. */
function clockSeconds(clock: string): number {
  return clock.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

/** "1分钟4秒钟", "1 hour, 2 minutes, 3 seconds", "1 時間 2 分" → seconds. */
function spokenSeconds(line: string): number {
  const unitSeconds = (unit: string) =>
    new RegExp(`^(?:${HOURS})$`, 'i').test(unit)
      ? 3600
      : new RegExp(`^(?:${MINUTES})$`, 'i').test(unit)
        ? 60
        : 1;
  return Array.from(line.matchAll(new RegExp(`(\\d+)\\s*${UNIT}`, 'gi'))).reduce(
    (total, [, value, unit]) => total + Number(value) * unitSeconds(unit),
    0,
  );
}

/** A chapter line's title ("第 1 章：Title" → "Title"); any other line as it is. */
export function withoutChapterMark(line: string): string {
  return line.match(CHAPTER)?.[1].trim() ?? line;
}

const linesOf = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * YouTube's own panel copy: under most times sits the same time read aloud ("1分钟4秒钟",
 * "1 minute, 4 seconds"). Other tools that put a time on its own line do not write that line,
 * and their transcripts are left exactly as they were pasted.
 */
export function looksLikePlayerTranscript(text: string): boolean {
  const lines = linesOf(text);
  const under = lines.flatMap((line, index) => (TIME.test(line) ? [lines[index + 1] ?? ''] : []));
  const spoken = under.filter((line) => SPOKEN_DURATION.test(line)).length;
  return (
    lines.length >= 6 &&
    spoken >= 3 &&
    spoken * 2 >= under.length &&
    under.length / lines.length >= 0.2
  );
}

/**
 * Every line that comes out carries a time, because the transcript parser keeps only timed lines:
 * a caption that wraps onto a second line is joined to the first, and a chapter line (kept as the
 * panel wrote it) takes the time of the caption it opens.
 */
export function tidyPlayerTranscript(text: string): string {
  if (!looksLikePlayerTranscript(text)) return text;
  const out: string[] = [];
  const chapters: string[] = [];
  /** Words above the first time; they go in front of the first caption. */
  let preface = '';
  /** A time still waiting for its words. */
  let time = '';
  let lastTime = '';
  /** Whether the next plain line continues the caption above it. */
  let joinable = false;
  let underTime = false;
  const caption = (at: string, words: string) => {
    for (const chapter of chapters.splice(0)) out.push(`[${at}] ${chapter}`);
    out.push(`[${at}] ${preface}${words}`.trimEnd());
    preface = '';
    time = '';
    joinable = true;
  };
  for (const line of linesOf(text)) {
    // Only the line right under a time, saying that same time, is the time read aloud; a caption
    // may say "10 minutes".
    const isSpoken =
      underTime && SPOKEN_DURATION.test(line) && spokenSeconds(line) === clockSeconds(time);
    underTime = TIME.test(line);
    if (isSpoken) continue;
    const inline = line.match(INLINE_TIME);
    if (underTime) {
      if (time && preface) caption(time, '');
      time = line;
      lastTime = line;
      joinable = false;
    } else if (CHAPTER.test(line)) {
      chapters.push(line);
      joinable = false;
    } else if (!lastTime && PANEL_HEADING.test(line)) {
      continue;
    } else if (inline) {
      lastTime = inline[1];
      caption(inline[1], inline[2]);
    } else if (time) {
      caption(time, line);
    } else if (joinable) {
      out[out.length - 1] += ` ${line}`;
    } else if (!lastTime) {
      preface += `${line} `;
    } else {
      out.push(line);
    }
  }
  if (time && preface) caption(time, '');
  // Chapters after the last caption keep the last time seen.
  for (const chapter of chapters) out.push(lastTime ? `[${lastTime}] ${chapter}` : chapter);
  return out.join('\n').trim();
}
