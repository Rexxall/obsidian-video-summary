import { canonicalSourceIdentity } from './ArtifactStore';
import { tr } from '../utils/i18n';

/**
 * What a note said its source was when a run was started for it. The result belongs in the note
 * only while that still holds: the person may link another video, or correct the transcript, while
 * the model is working.
 */
export interface NoteOrigin {
  /** The note's link, or '' */
  url: string;
  /** Its `provided_transcript` property, or '' */
  provided: string;
  /** The transcript an earlier run left in the note (folded section, older property, or both), or '' */
  written: string;
}

export type OriginChange = 'link' | 'transcript';

const sameText = (a: string, b: string) =>
  a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim();

/**
 * What changed that the result must not be written over. A link taken out counts: the note may be
 * about something else now. A transcript that was only removed is no loss.
 */
export function originChange(before: NoteOrigin, now: NoteOrigin): OriginChange | null {
  if (before.url && !now.url) return 'link';
  if (before.url && now.url) {
    const was = canonicalSourceIdentity({ url: before.url }) || before.url;
    const is = canonicalSourceIdentity({ url: now.url }) || now.url;
    if (was !== is) return 'link';
  }
  const edited = (then: string, current: string) => !!current.trim() && !sameText(then, current);
  if (edited(before.provided, now.provided) || edited(before.written, now.written)) {
    return 'transcript';
  }
  return null;
}

/** Whether a transcript property is the text a run was given; YAML may have changed its spacing. */
export function usedTranscript(provided: unknown, used: string | undefined): boolean {
  if (typeof provided !== 'string' || !used?.trim()) return false;
  const words = (text: string) => text.replace(/\s+/g, ' ').trim();
  return words(provided) === words(used);
}

export class NoteOriginChangedError extends Error {
  constructor(readonly change: OriginChange) {
    super(
      change === 'link'
        ? tr(
            '这篇笔记的链接换了或删了，结果没有写进去。要写入，先把链接改回来；要处理新链接，从笔记重新运行。',
            'The link in this note was changed or removed, so the result was not written into it. To write it, put the old link back; for the new link, run the note again.',
            'このノートのリンクが変更または削除されたため、結果は書き込んでいません。書き込むにはリンクを元に戻し、新しいリンクはノートからもう一度実行してください。',
          )
        : tr(
            '处理期间笔记里的文稿改过，所以没有自动写入。可以手动写入，你改的文稿会保留；要按新文稿重写，从笔记重新运行。',
            'The transcript in this note was edited meanwhile, so the result was not written automatically. Writing it by hand keeps your transcript; to summarise the edited one, run the note again.',
            '処理中にノートの文字起こしが編集されたため、自動では書き込んでいません。手動で書き込んでも、編集した文字起こしは残ります。編集後の内容で要約するには、ノートからもう一度実行してください。',
          ),
    );
    this.name = 'NoteOriginChangedError';
  }
}
