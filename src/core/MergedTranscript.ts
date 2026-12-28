import type { ProcessingResult } from '../types';
import { tr } from '../utils/i18n';

/**
 * One file's part of a merged transcript. Only transcript text can be merged; a file that came
 * back with none (segments only, or nothing) stops the merge, so a summary is never written
 * from the other files alone as if it covered them all.
 */
export function mergedTranscriptPart(
  localFile: string,
  result: ProcessingResult,
  index: number,
  total: number,
): string {
  const text = (result.video_transcript || '').trim();
  if (!text) {
    throw new Error(
      tr(
        `第 ${index + 1}/${total} 个文件（${localFile}）没取到可以合并的文稿，合并总结已停止。单独处理这个文件，或者先把它的文稿贴进笔记。`,
        `File ${index + 1}/${total} (${localFile}) gave no transcript text to merge, so the combined summary stopped. Process that file on its own, or paste its transcript into the note first.`,
        `${total} 件中 ${index + 1} 件目のファイル（${localFile}）から結合できる文字起こしが得られなかったため、まとめての要約を止めました。このファイルを単独で処理するか、先に文字起こしをノートに貼り付けてください。`,
      ),
    );
  }
  return `\n\n=== FILE START: ${localFile} ===\n${result.video_transcript}\n=== FILE END ===\n`;
}
