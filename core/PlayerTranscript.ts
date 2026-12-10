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

/** "12秒钟", "1分钟4秒钟", "2 minutes", "1 hour, 2 minutes, 3 seconds", "1分4秒", "1 時間 2 分". */
const SPOKEN_DURATION =
  /^(?:\d+\s*(?:秒钟|秒鐘|秒|分钟|分鐘|分|小时|小時|時間|seconds?|minutes?|hours?)[\s,，、]*)+$/i;

/** The panel's own heading, copied along when the whole panel is selected. */
const PANEL_HEADING =
  /^(?:在此视频中|在此影片中|章节|章節|转写文稿|轉錄稿|文字记录|搜索转写内容|搜尋轉錄稿|In this video|Chapters|Transcript|Search transcript|この動画の内容|チャプター|文字起こし|文字起こしを検索)$/i;

/** "第 1 章：Title", "Chapter 1: Title", "チャプター 1: Title". */
const CHAPTER = /^(?:第\s*\d+\s*章|Chapter\s+\d+|チャプター\s*\d+)\s*[:：]\s*(.+)$/i;

export function looksLikePlayerTranscript(text: string): boolean {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 6) return false;
  const times = lines.filter((line) => TIME.test(line)).length;
  return times >= 3 && times / lines.length >= 0.25;
}

export function tidyPlayerTranscript(text: string): string {
  if (!looksLikePlayerTranscript(text)) return text;
  const out: string[] = [];
  let time = '';
  let started = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (TIME.test(line)) {
      time = line;
      started = true;
      continue;
    }
    if (time && SPOKEN_DURATION.test(line)) continue;
    const chapter = line.match(CHAPTER);
    if (chapter) {
      if (out.length > 0) out.push('');
      out.push(`## ${chapter[1].trim()}`, '');
      time = '';
      continue;
    }
    if (!started && PANEL_HEADING.test(line)) continue;
    const inline = line.match(INLINE_TIME);
    if (inline) {
      out.push(`[${inline[1]}] ${inline[2]}`);
      time = '';
      continue;
    }
    out.push(time ? `[${time}] ${line}` : line);
    time = '';
  }
  return out.join('\n').trim();
}
