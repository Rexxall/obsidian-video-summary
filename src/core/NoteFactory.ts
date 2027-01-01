import { App, TFile } from 'obsidian';
import { ProcessingMode, ProcessingResult, SupportedLanguage, VideoInput } from '../types';
import { fileTitle } from '../utils/fileTitle';
import { tr } from '../utils/i18n';
import { isRecord } from '../utils/json';
import { JobDraft, titleForUrl } from './InputParser';
import {
  buildRichFrontmatterFields,
  escapeUntrustedMarkdownInline,
  renderAttentionMarkdown,
  renderEvidenceMarkdown,
  renderLearningMarkdown,
  SafeFrontmatterScalar,
  serializeScalarFrontmatter,
  sanitizeGeneratedMarkdownActiveResources,
  writeManagedKnowledgeMarkdown,
} from './KnowledgeMarkdown';
import { dropTimestamps } from './NoteStyle';
import { rerunCopyFrontmatter } from './RerunCopy';

export interface NoteFactoryOptions {
  outputFolder: string;
  successStatusValue: string;
}

/**
 * 建笔记相关的纯操作，从旧视图的 createNoteForPart / createNoteFromWebhookResult 移出来，
 * 保留 YAML 和文件名冲突处理；待处理状态只保存在属性中，不写空白正文模板。
 */
export class NoteFactory {
  constructor(private readonly app: App) {}

  /** 为一个待处理任务创建占位笔记 */
  async createStubNote(draft: JobDraft, options: NoteFactoryOptions): Promise<TFile | null> {
    const filePath = await this.newNotePath(options, draft.title);
    const { url, localFile, transcript, article, question } = draft.input;
    const lines = [
      '---',
      url && `link: ${yamlEscape(url)}`,
      'video_summary: true',
      // A pasted article or transcript without a link is not a video.
      `source_type: ${article || !(url || localFile) ? 'article' : 'video'}`,
      'video_summary_status: pending',
      'status: pending',
      `video_title: ${yamlEscape(draft.title)}`,
      `date: ${formatDateTime(new Date())}`,
      transcript && `provided_transcript: |\n  ${transcript.replace(/\n/g, '\n  ')}`,
      localFile && `local_file: ${yamlEscape(localFile)}`,
      // Only jobs that will answer it still carry a question here (JobService.submit drops the rest).
      question?.trim() && `video_question: ${JSON.stringify(question.trim())}`,
      '---\n',
    ];
    try {
      return await this.app.vault.create(filePath, lines.filter(Boolean).join('\n'));
    } catch (error) {
      console.error('[NoteFactory] 创建笔记失败', error);
      return null;
    }
  }

  /** 直接把一份 webhook 结果落成新笔记 */
  async createNoteFromResult(
    entry: {
      result: ProcessingResult;
      input: VideoInput;
      mode: ProcessingMode;
      language: SupportedLanguage;
      timestamp: number;
    },
    options: NoteFactoryOptions,
  ): Promise<TFile | null> {
    const { result, timestamp } = entry;
    const { url } = entry.input;
    const title =
      result.video_title || (url ? titleForUrl(url) : tr('Webhook结果', 'Webhook result'));
    const filePath = await this.newNotePath(options, title, `_${timestamp}`);

    const date = new Date(timestamp).toISOString();
    const fm: Record<string, SafeFrontmatterScalar> = {
      video_summary: true,
      source_type: 'video',
      video_summary_status: 'success',
      status: options.successStatusValue || 'success',
      date,
      ...buildRichFrontmatterFields(result),
    };
    if (url) fm.link = url;
    if (result.learning?.flashcards?.length || result.learning?.questions?.length) {
      fm.video_review_due = date;
    }
    const body = writeManagedKnowledgeMarkdown('', withoutGuessedTimes(result), url).trim();
    const content = `---\n${serializeScalarFrontmatter(fm)}\n---\n${body ? `${body}\n` : ''}`;
    try {
      return await this.app.vault.create(filePath, content);
    } catch (error) {
      console.error('[NoteFactory] 从结果创建笔记失败', error);
      return null;
    }
  }

  /** Where a new note goes: the output folder, made when missing, else the open note's folder. */
  private async newNotePath(
    options: NoteFactoryOptions,
    title: string,
    suffix = '',
  ): Promise<string> {
    const folder = options.outputFolder || folderOf(this.app.workspace.getActiveFile());
    await this.ensureFolder(folder);
    return this.uniquePath(folder, `${sanitizeFileName(title)}${suffix}`);
  }

  private async ensureFolder(folder: string): Promise<void> {
    let current = '';
    for (const name of folder.split('/')) {
      const part = name.trim();
      if (!part) continue;
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  /**
   * A copy of a finished note for running it again, beside the original: the old note keeps
   * what it says. The copy starts out pending; the new run replaces its body. `perRun`: see
   * rerunCopyFrontmatter.
   */
  async copyForRerun(file: TFile, perRun: string[] = []): Promise<TFile> {
    const path = await this.uniquePath(folderOf(file), file.basename);
    const content = await this.app.vault.read(file);
    const copy = await this.app.vault.create(path, content);
    // The copy gets its own record and stays out of the original's course; an older note's record
    // id would point it back at the original's record. Its study progress starts empty, so the
    // original's review date does not apply; the first write sets the copy's own.
    await this.app.fileManager.processFrontMatter(copy, (fm: Record<string, unknown>) =>
      rerunCopyFrontmatter(fm, content, perRun),
    );
    return copy;
  }

  private async uniquePath(folder: string, baseName: string): Promise<string> {
    const start = folder ? `${folder}/${baseName}` : baseName;
    let path = `${start}.md`;
    for (let n = 1; await this.app.vault.adapter.exists(path); n += 1) path = `${start} (${n}).md`;
    return path;
  }
}

function folderOf(file: TFile | null): string {
  const path = file?.parent?.path;
  return path && path !== '/' ? path : '';
}

/** 把结果拼成可插入当前笔记的 Markdown 片段 */
export function buildInsertionContent(input: ProcessingResult): string {
  const result = withoutGuessedTimes(input);
  const fact = (label: string, value?: string) =>
    value ? [`- **${label}**: ${escapeUntrustedMarkdownInline(value)}`] : [];
  const section = (heading: string, text?: string) =>
    text ? ['', heading, sanitizeGeneratedMarkdownActiveResources(text)] : [];
  const url = result.artifact?.source_url;
  return [
    '---',
    tr('## 处理结果', '## Result'),
    ...fact(tr('标题', 'Title'), result.video_title),
    ...fact(tr('作者', 'Author'), result.video_author),
    ...fact(tr('时长', 'Duration'), result.video_duration),
    ...section(tr('### 总结', '### Summary'), result.summary),
    ...section(tr('### 大纲', '### Outline'), result.note),
    ...section(tr('### 文稿', '### Transcript'), result.video_transcript),
    ...(result.video_segments?.length || result.evidence_claims?.length
      ? ['', renderEvidenceMarkdown(result, url)]
      : []),
    ...(result.attention ? ['', renderAttentionMarkdown(result, url)] : []),
    ...(result.learning ? ['', renderLearningMarkdown(result, url)] : []),
    '---',
  ].join('\n');
}

/** 从任意 webhook payload 里尽力还原原始输入 */
export function extractVideoInputFromPayload(raw: unknown): VideoInput {
  const sources = (Array.isArray(raw) ? (raw as unknown[]) : [raw])
    .flatMap((item) => {
      if (!isRecord(item)) return [];
      const result = isRecord(item.result) ? item.result : {};
      return [
        item,
        item.metadata,
        item.input,
        item.artifact,
        result,
        result.input,
        result.artifact,
      ];
    })
    .filter(isRecord);
  const pick = (...keys: string[]) =>
    sources
      .flatMap((source) => keys.map((key) => source[key]))
      .find((value): value is string => typeof value === 'string' && !!value.trim())
      ?.trim();

  const url = pick('link', 'url', 'source_url');
  const transcript = pick('provided_transcript', 'transcript');
  return { ...(url && { url }), ...(transcript && { transcript }) };
}

export function sanitizeFileName(name: string): string {
  return fileTitle(name) || 'video_note';
}

function yamlEscape(value: string): string {
  const trimmed = value.trim();
  // A quote or a dash in front, or a backslash inside, would make the whole properties block unreadable.
  const needsQuotes = !trimmed || /^[-'"%~.]|[:[\]{}#,&*!?|<>=@`\\\p{Cc}]/u.test(trimmed);
  return needsQuotes ? JSON.stringify(trimmed) : trimmed;
}

/** Local time as `2026-01-02 03:04:05`. */
function formatDateTime(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 19).replace('T', ' ');
}

/** A transcript the backend sent without times: the note's [mm:ss] are guesses and are left out. */
function withoutGuessedTimes(result: ProcessingResult): ProcessingResult {
  return result.transcript_untimed && result.note
    ? { ...result, note: dropTimestamps(result.note) }
    : result;
}
