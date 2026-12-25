import { findManagedBlocks, replaceManagedBlocks } from './managedBlock';

/** Remove only the plugin's exact empty scaffold, never sections containing user text. */
export function cleanVideoScaffold(body: string): string {
  const normalized = body.replace(/\r\n/g, '\n');
  return normalized.replace(
    /^\s*# [^\n]+\n+## 基本信息\n- \*\*视频链接\*\*: [^\n]*\n- \*\*创建时间\*\*: [^\n]*\n- \*\*处理状态\*\*: 待处理\n+(?:## 视频内容\n<!-- 视频总结将在这里生成 -->\n+)?## 笔记\n<!-- 个人笔记将在这里生成 -->\n+## 文稿\n<!-- 视频文稿将在这里生成 -->\s*/,
    '',
  );
}

/** Remove the capture inbox's placeholder (heading, inbox callout, source link) once the note is written. */
export function cleanCaptureScaffold(body: string): string {
  return body
    .replace(/\r\n/g, '\n')
    .replace(
      /^\s*# [^\n]+\n+> \[!info\] Video Summary Inbox\n> [^\n]*\n+(?:\[打开原视频\]\([^\n]*\)|本地文件：`[^\n]*`)[ \t]*\n*/,
      '',
    );
}

/** The title of the transcript fold, in the language the note itself is written in. */
export function transcriptFoldTitle(note: string | undefined): string {
  // Count words only: callout types, tags, links and code are English whatever the note is.
  const text = (note || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<[^>]+>|\[![\w-]+\][+-]?|\]\([^)]*\)|https?:\/\/\S+|<!--[\s\S]*?-->/g, '');
  const kana = (text.match(/[\u3040-\u30ff]/g) || []).length;
  const han = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (latin && latin > (han + kana) * 4) return 'Transcript';
  if (kana && kana * 10 >= han) return '文字起こし';
  return '原始文稿';
}

/** A single folded source section; keep the source text, not a fabricated evidence claim. */
export function renderTranscriptFold(transcript: string, title = '原始文稿'): string {
  if (!transcript.trim()) return '';
  const lines = transcript
    .trim()
    .replace(/\r\n/g, '\n')
    .replace(/([^\n])(?=\[(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?\])/g, '$1\n');
  return (
    `> [!quote]- ${title}\n` +
    lines
      .split('\n')
      .map((line) => '> ' + line)
      .join('\n')
  );
}

/** The transcript in the folded callout at the end of a note, or null. */
export function readTranscriptFold(content: string): string | null {
  const start = '<!-- video-summary-transcript:start -->';
  const end = '<!-- video-summary-transcript:end -->';
  const match = findManagedBlocks(content, start, end)
    .map(({ from, to }) =>
      content
        .slice(from + start.length, to - end.length)
        .match(/^\s*\n> \[!quote\]-[^\n]*\n([\s\S]*)\n$/),
    )
    .find(Boolean);
  if (!match) return null;
  const text = match[1]
    .split('\n')
    .map((line) => line.replace(/^> ?/, ''))
    .join('\n')
    .trim();
  return text || null;
}

/** Replace only plugin-owned blocks; keep prose and annotations outside them intact. */
export function writeCleanVideoBody(
  body: string,
  result: { note?: string; summary?: string; video_transcript?: string },
  updateSummary = true,
): string {
  const replace = (text: string, kind: string, value: string) => {
    const start = `<!-- video-summary-${kind}:start -->`;
    const end = `<!-- video-summary-${kind}:end -->`;
    const block = value.trim() ? `${start}\n${value.trim()}\n${end}` : '';
    const replaced = replaceManagedBlocks(text, start, end, block);
    if (replaced !== null) return replaced;
    return block ? `${text.trimEnd()}\n\n${block}`.trimStart() : text;
  };
  let next = cleanCaptureScaffold(cleanVideoScaffold(body));
  // These diagnostics remain in the artifact/reader, not in the default note.
  next = replace(next, 'evidence', '');
  next = replace(next, 'attention', '');
  if (updateSummary && (result.note || result.summary)) {
    next = replace(next, 'generated', result.note || result.summary || '');
  }
  if (result.video_transcript?.trim()) {
    next = replace(
      next,
      'transcript',
      renderTranscriptFold(
        result.video_transcript,
        // With only a new transcript, the note already in the body tells the language.
        transcriptFoldTitle(result.note || result.summary || next),
      ),
    );
  }
  return next.trim() + '\n';
}

/** Automatic rename and user rename must update all live task links together. */
export function relinkVideoJobs(
  store: {
    getAll(): { id: string; notePath?: string }[];
    update(id: string, patch: { notePath: string; title: string }): void;
  },
  oldPath: string,
  file: { path: string; basename: string },
) {
  if (oldPath === file.path) return;
  for (const job of store.getAll()) {
    if (job.notePath === oldPath)
      store.update(job.id, { notePath: file.path, title: file.basename });
  }
}
