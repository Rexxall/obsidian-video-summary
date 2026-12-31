import { UnreadablePropertiesError, frontmatterBlock } from '../core/FrontmatterBlock';
import { tr } from './i18n';
import { hasPluginQuestionBlock } from '../core/RerunCopy';
import { bodyTitle, fileTitle } from './fileTitle';
import { namedByPerson } from './noteName';
import { TFile, Vault, parseYaml, stringifyYaml } from 'obsidian';
import { ProcessingResult, NoteMetadata, VideoInput, ProcessingMode } from '../types';
import { SUPPORTED_PLATFORMS } from '../constants';
import {
  buildRichFrontmatterFields,
  videoInfoOf,
  managedWriteOptionsForMode,
  writeManagedKnowledgeMarkdown,
} from '../core/KnowledgeMarkdown';

import { errorMessage } from './errors';
import { isRecord, type JsonRecord } from './json';
import { withCssClass } from './noteCssClass';
import {
  applyDefaultProperties,
  parseDefaultProperties,
  defaultsForSource,
  isArticleNote,
} from './noteProperties';
import { writePluginStatus } from './successStatus';
import { addDoneStamp, markNoteBody, readExistingMarks } from './themeMarks';
import { unlinkMissingNotes } from './wikiLinks';
import { readTranscriptFold, withoutTranscript, writeOpenTranscript } from './NoteOutput';
import { parseTranscriptSegments } from '../core/KnowledgeModel';
import { readableTranscript } from '../core/LiteTier';
import { replaceManagedBlocks } from './managedBlock';
import {
  closeCjkBold,
  linkTimestamps,
  dropTimestamps,
  quietInlineQueries,
  separateTables,
} from '../core/NoteStyle';
import { markReadingView } from '../core/ReadingViewRule';
import {
  type NoteOrigin,
  NoteOriginChangedError,
  originChange,
  usedTranscript,
} from '../core/NoteOrigin';

/** Written into properties by older versions; kept in the plugin's own records since. */
const INTERNAL_PROPERTIES = [
  'video_transcript',
  'video_artifact_id',
  'video_content_type',
  'video_attention_action',
  'video_processing_depth',
  // Where the extension found Bilibili frames; used once to save the pictures.
  'video_frames',
  'video_frame_files',
];
export interface NoteWritePrefs {
  /** 成功时写进 status 的文字 */
  successText: string;
  /** 写完的笔记加 obsidianUIMode: preview，用阅读视图打开 */
  readingView?: boolean;
  /** “新笔记默认属性”设置的原文 */
  defaultProperties: string;
  /** 给了就把指向不存在笔记的 [[双链]] 改成纯文字；参数是链接路径和这篇笔记的路径 */
  linkExists?: (linkpath: string, sourcePath: string) => boolean;
  /** 主题标记：副题、红笔圈、✅ 印章（见 themeMarks.ts） */
  themeMarks?: boolean;
  /** 粘贴的文章或文稿用的标签，代替默认属性里的 tags */
  articleTags?: string;
}

export class NoteProcessor {
  private vault: Vault;
  private cssClass: () => string;
  private prefs: () => NoteWritePrefs;

  constructor(
    vault: Vault,
    cssClass: () => string = () => '',
    prefs: () => NoteWritePrefs = () => ({ successText: 'success', defaultProperties: '' }),
  ) {
    this.vault = vault;
    this.cssClass = cssClass;
    this.prefs = prefs;
  }

  /**
   * 解析 frontmatter 与正文
   */
  private parseFrontmatter(content: string): {
    fm: JsonRecord;
    body: string;
    unreadable: false | 'nonMapping' | 'syntax';
  } {
    const block = frontmatterBlock(content);
    if (!block) return { fm: {}, body: content, unreadable: false };
    try {
      const fm: unknown = parseYaml(block.yaml);
      if (isRecord(fm)) return { fm, body: block.body, unreadable: false };
      // A comment-only block and an explicit YAML null can both parse as null.
      const empty = block.yaml
        .split('\n')
        .every((line) => !line.trim() || line.trimStart().startsWith('#'));
      return { fm: {}, body: block.body, unreadable: empty ? false : 'nonMapping' };
    } catch {
      return { fm: {}, body: block.body, unreadable: 'syntax' };
    }
  }

  /**
   * The properties for a write. Properties that cannot be read (an unclosed list, a stray quote)
   * are never written over: the note keeps them and the job says what to fix.
   */
  private propertiesForWrite(content: string): { fm: JsonRecord; body: string } {
    const parsed = this.parseFrontmatter(content);
    if (parsed.unreadable === 'nonMapping') {
      throw new UnreadablePropertiesError(
        tr(
          '笔记开头的 --- 被当成了属性块，这次没有改动笔记',
          'The opening --- was read as a properties block, so the note was left unchanged.',
          'ノート冒頭の --- がプロパティとして扱われたため、今回はノートを変更していません。',
        ),
      );
    }
    if (parsed.unreadable) {
      throw new UnreadablePropertiesError(
        tr(
          '这篇笔记的属性有格式错误，插件没有改它。修好属性（比如没闭合的方括号、引号）后再处理。',
          "This note's properties have a formatting error, so the plugin left the note alone. Fix them (an unclosed bracket or quote, for example) and process it again.",
          'このノートのプロパティに書式の誤りがあるため、プラグインは変更していません。閉じていない括弧や引用符などを直してから、もう一度処理してください。',
        ),
      );
    }
    return parsed;
  }

  /**
   * 构建包含 frontmatter 的内容
   */
  private buildContent(fm: JsonRecord, body: string): string {
    const fmText = stringifyYaml(fm);
    return `---\n${(fmText || '').trim()}\n---\n${body}`;
  }

  /**
   * 从笔记内容中提取视频链接
   */
  extractVideoUrl(content: string): string | null {
    const { fm, body } = this.parseFrontmatter(content);
    // frontmatter 优先
    const linkField = fm.link;
    if (Array.isArray(linkField)) {
      for (const l of linkField) {
        if (typeof l === 'string' && this.isValidVideoUrl(l)) return l;
      }
    } else if (typeof linkField === 'string') {
      if (this.isValidVideoUrl(linkField)) return linkField;
    }
    // 正文回退
    const urlRegex = /https?:\/\/[^\s<>"{}|\\^`[\]]+/g;
    const urls = withoutTranscript(body).match(urlRegex);
    if (urls) {
      for (const url of urls) {
        if (this.isValidVideoUrl(url)) return url;
      }
    }
    return null;
  }

  /**
   * 从笔记内容中提取现有文稿
   */
  extractExistingTranscript(content: string): string | null {
    const { fm } = this.parseFrontmatter(content);
    const v = fm.video_transcript;
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  }

  extractProvidedTranscript(content: string): string | null {
    const { fm } = this.parseFrontmatter(content);
    const provided = fm.provided_transcript;
    if (typeof provided === 'string' && provided.trim()) {
      return provided.trim();
    }
    // Notes written before the transcript moved to the end of the note keep it in a property.
    const existing = fm.video_transcript;
    if (typeof existing === 'string' && existing.trim()) {
      return existing.trim();
    }
    return readTranscriptFold(content);
  }

  /** The link and transcripts the note has now, to compare with when its result comes back. */
  readOrigin(content: string): NoteOrigin {
    const { fm } = this.parseFrontmatter(content);
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
    const link = text(fm.link);
    return {
      url: this.extractVideoUrl(content) || (/^https?:\/\//i.test(link) ? link : ''),
      provided: text(fm.provided_transcript),
      written: [text(fm.video_transcript), readTranscriptFold(content)]
        .filter(Boolean)
        .join('\n\n'),
    };
  }

  /**
   * Throws when the note is no longer about what this run was started for. With
   * `keepEditedTranscript` (the person chose to write it) an edited transcript is not a reason to
   * stop, the caller keeps it; nor is a link that was taken out, only a different one.
   * An info update never touches transcripts, so only its link counts.
   */
  private checkOrigin(
    content: string,
    mode: ProcessingMode,
    origin: NoteOrigin | undefined,
    keepEditedTranscript = false,
  ): boolean {
    if (!origin) return false;
    const now = this.readOrigin(content);
    const before = keepEditedTranscript && !now.url ? { ...origin, url: '' } : origin;
    const change = originChange(before, now);
    if (change === 'link') throw new NoteOriginChangedError(change);
    if (change !== 'transcript' || mode === 'info-only') return false;
    if (!keepEditedTranscript) throw new NoteOriginChangedError(change);
    return true;
  }

  async assertOrigin(
    file: TFile,
    mode: ProcessingMode,
    origin: NoteOrigin | undefined,
    keepEditedTranscript = false,
  ): Promise<void> {
    if (!origin) return;
    this.checkOrigin(await this.vault.read(file), mode, origin, keepEditedTranscript);
  }

  /**
   * 从笔记内容中提取本地文件名
   */
  extractLocalFileName(content: string): string | null {
    const { fm } = this.parseFrontmatter(content);
    const v = fm.local_file;
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  }

  /**
   * 从笔记内容中提取多个本地文件名（逗号分隔）
   */
  extractLocalFileNames(content: string): string[] {
    const raw = this.extractLocalFileName(content);
    if (!raw) return [];
    return raw
      .split(',')
      .map((f) => f.trim())
      .filter((f) => f.length > 0);
  }

  /**
   * 从笔记内容中提取元数据
   */
  extractMetadata(content: string): NoteMetadata {
    const { fm } = this.parseFrontmatter(content);
    const md: NoteMetadata = {};
    const fields = md as Record<string, unknown>;
    const copy = (k: string) => {
      const v = fm[k];
      if (typeof v === 'string') fields[k] = v;
    };
    [
      'status',
      'video_summary_status',
      'link',
      'video_title',
      'video_author',
      'video_duration',
      'video_cover',
      'video_artifact_id',
      'video_content_type',
      'video_attention_action',
      'video_processing_depth',
      'video_review_due',
      'summary',
      'video_transcript',
      'date',
      'updated',
    ].forEach((k) => copy(k));
    return md;
  }

  /**
   * 检查笔记是否已经包含基础视频信息（用于 info-only 批量补全）
   * 这里的「info」主要指：视频标题 / 作者 / 时长 等基础字段
   */
  hasBasicVideoInfo(content: string): boolean {
    const metadata = this.extractMetadata(content);
    return !!(metadata.video_title || metadata.video_author || metadata.video_duration);
  }

  /** The model's note as it is written: times linked, dead links undone, tables and bold repaired. */
  private noteText(result: ProcessingResult, link: string | undefined, path: string): string {
    const { linkExists } = this.prefs();
    const note = linkExists
      ? unlinkMissingNotes(result.note || '', (linkpath) => linkExists(linkpath, path))
      : result.note || '';
    // [12:34] becomes a link to that second of the video. When the backend sent the transcript in
    // segments with no times (speech-to-text without timing), any [mm:ss] the writer put in is a
    // guess, so it stays out of the note. Plain transcripts and custom workflows keep their times.
    const timed = result.transcript_untimed ? dropTimestamps(note) : linkTimestamps(note, link);
    return closeCjkBold(quietInlineQueries(separateTables(timed)));
  }

  /** The body a result would get in a note, for reading before it is written. */
  previewText(result: ProcessingResult, link: string | undefined, path = ''): string {
    if (!result.note) return quietInlineQueries(result.summary || '');
    const note = this.noteText(result, link, path);
    return this.prefs().themeMarks ? markNoteBody(note, result.tldr, readExistingMarks('')) : note;
  }

  /**
   * 更新笔记内容
   */
  async updateNote(
    file: TFile,
    result: ProcessingResult,
    mode: ProcessingMode,
    options?: {
      /** true keeps a name the person gave the note; 'always' is for a command that says rename. */
      autoRename?: boolean | 'always';
      conflictStrategy?: 'skip' | 'append-number' | 'append-date';
      /** What the note's source was when the run started; a note that changed since is not written. */
      origin?: NoteOrigin;
      /** The transcript this run was given: only that one is taken out of the properties. */
      usedTranscript?: string;
      /** The person chose to write it: their edited transcript stays, the rest is written. */
      keepEditedTranscript?: boolean;
    },
  ): Promise<NoteOrigin> {
    const content = await this.vault.read(file);
    const transcriptEdited = this.checkOrigin(
      content,
      mode,
      options?.origin,
      options?.keepEditedTranscript,
    );
    // An info update brings the title, author, length and cover. Some backends summarise as well;
    // none of that may replace what the note has.
    if (mode === 'info-only') result = videoInfoOf(result);
    const { fm, body } = this.propertiesForWrite(content);
    const ownName = options?.autoRename === true && namedByPerson(file.basename, fm, body);
    // A result can come back without a transcript: the note's own is then the only one there is.
    const keepsTranscript = transcriptEdited || !result.video_transcript?.trim();
    const keptProperty = keepsTranscript ? fm.video_transcript : undefined;
    if (transcriptEdited) result = { ...result, video_transcript: undefined };

    // 插件状态与用户自己的通用 status 分离；旧插件笔记仍由 setProcessingStatus 兼容。
    fm.video_summary = true;
    // A pasted article or transcript is not a video: say so, and use the article tags.
    const article = isArticleNote(fm);
    if (article && (!fm.source_type || fm.source_type === 'video')) fm.source_type = 'article';
    if (!fm.source_type) fm.source_type = 'video';
    withCssClass(fm, this.cssClass());
    const prefs = this.prefs();
    const defaults = defaultsForSource(
      parseDefaultProperties(prefs.defaultProperties),
      article,
      prefs.articleTags || '',
    );
    applyDefaultProperties(fm, defaults, {
      title: result.note_title,
      tldr: result.tldr,
      summary: result.summary,
      video_title: result.video_title,
      author: result.video_author,
    });
    const link = typeof fm.link === 'string' ? fm.link : undefined;
    if (result.note) result = { ...result, note: this.noteText(result, link, file.path) };
    if (prefs.themeMarks) {
      addDoneStamp(fm);
      if (result.note) {
        const takeaway = typeof fm.tldr === 'string' && fm.tldr.trim() ? fm.tldr : result.tldr;
        result = {
          ...result,
          note: markNoteBody(result.note, takeaway, readExistingMarks(body)),
        };
      }
    }

    // 复杂证据保存在 sidecar；frontmatter 只写可安全序列化的标量投影。
    // Older versions also wrote these; the plugin's own records hold them now.
    if (mode !== 'info-only') for (const key of INTERNAL_PROPERTIES) delete fm[key];
    if (keptProperty) fm.video_transcript = keptProperty;
    Object.assign(fm, buildRichFrontmatterFields(result));
    const learningItems =
      (result.learning?.flashcards?.length || 0) + (result.learning?.questions?.length || 0);
    if (learningItems > 0 && !fm.video_review_due) {
      fm.video_review_due = new Date().toISOString();
    }
    delete fm.processing_error;
    delete fm.processing_error_code;
    delete fm.processing_error_at;

    // The transcript this run used is in the folded section now; any other one is still unused.
    const used = options?.usedTranscript ?? result.video_transcript;
    if (mode !== 'info-only' && !keepsTranscript && usedTranscript(fm.provided_transcript, used)) {
      delete fm.provided_transcript;
    }
    // A note captured from outside leaves the inbox once it is written: no inbox tag, no empty fields.
    if (Array.isArray(fm.tags)) {
      fm.tags = (fm.tags as unknown[]).filter((tag) => tag !== 'video-summary/inbox');
      if ((fm.tags as unknown[]).length === 0) delete fm.tags;
    }
    for (const key of ['local_file', 'video_review_due']) {
      if (fm[key] === null || fm[key] === '') delete fm[key];
    }

    // 更新正文
    let newBody = body;
    newBody = this.removeProcessingErrorBlock(newBody);
    const sourceUrl = typeof fm.link === 'string' ? fm.link : '';
    newBody = writeManagedKnowledgeMarkdown(
      newBody,
      result,
      sourceUrl,
      managedWriteOptionsForMode(mode),
    );

    // The plugin's answer block was replaced by a result without one: its question goes with it.
    // A run that keeps the body (info update, transcript only) keeps both.
    if (hasPluginQuestionBlock(body) && !hasPluginQuestionBlock(newBody)) delete fm.video_question;
    const newContent = this.buildContent(fm, newBody);
    await this.vault.process(file, (current) => {
      if (current !== content) throw new Error('笔记在处理期间已变化，请重试；你的修改已保留。');
      return newContent;
    });

    // 自动重命名（受开关控制）
    if (options?.autoRename && !ownName) {
      await this.renameFileToVideoTitle(
        file,
        result.video_title || (typeof fm.video_title === 'string' ? fm.video_title : ''),
        // The plugin's own markers and the transcript are no title.
        withoutTranscript(newBody).replace(/<!--[\s\S]*?-->/g, ''),
        options.conflictStrategy || 'append-number',
      );
    }
    return this.readOrigin(newContent);
  }

  /**
   * Moves a transcript waiting in the properties into the note, open to read, before any summary
   * exists, and names the note after the video. Returns what the note said and says now, or null
   * when there was nothing to move.
   */
  async showTranscript(
    file: TFile,
    options: {
      autoRename?: boolean;
      conflictStrategy?: 'skip' | 'append-number' | 'append-date';
    } = {},
  ): Promise<{ was: NoteOrigin; now: NoteOrigin } | null> {
    let before = '';
    let moved: string | null = null;
    let title = '';
    await this.vault.process(file, (content) => {
      const { fm, body, unreadable } = this.parseFrontmatter(content);
      const provided = fm.provided_transcript;
      if (unreadable || typeof provided !== 'string' || !provided.trim()) return content;
      // A note that has a transcript section or an older transcript property keeps both as they are.
      if (fm.video_transcript || body.includes('<!-- video-summary-transcript:')) return content;
      const url = typeof fm.link === 'string' ? fm.link : '';
      const text = readableTranscript(provided, parseTranscriptSegments(provided, url));
      before = content;
      delete fm.provided_transcript;
      const named = typeof fm.video_title === 'string' ? fm.video_title.trim() : '';
      if (named && !namedByPerson(file.basename, fm, body)) title = named;
      moved = this.buildContent(fm, writeOpenTranscript(body, text, url));
      return moved;
    });
    if (moved === null) return null;
    if (options.autoRename && title) {
      await this.renameFileToVideoTitle(file, title, '', options.conflictStrategy);
    }
    return { was: this.readOrigin(before), now: this.readOrigin(moved) };
  }

  /**
   * 设置处理状态（待处理 / 处理中 / 排除）。成功请用 markProcessingSuccess。
   */
  async setProcessingStatus(file: TFile, status: string): Promise<void> {
    await this.writeStatus(file, canonicalPluginStatus(status), status);
  }

  /** 处理成功：插件真值写 success，status 写设置里的“成功状态值”（例如 ❌ 表示待人工整理）。 */
  async markProcessingSuccess(file: TFile, statusText: string): Promise<void> {
    await this.writeStatus(file, 'success', statusText || 'success');
  }

  private async writeStatus(
    file: TFile,
    state: ReturnType<typeof canonicalPluginStatus>,
    displayText: string,
  ): Promise<void> {
    const content = await this.vault.read(file);
    const { fm, body, unreadable } = this.parseFrontmatter(content);
    // Properties that cannot be read are left alone; the job reports what went wrong.
    if (unreadable) return;
    writePluginStatus(fm, state, displayText, this.prefs().successText);
    if (state === 'success' && this.prefs().readingView) markReadingView(fm);
    const newContent = this.buildContent(fm, body);
    await this.vault.process(file, (current) => {
      if (current !== content) throw new Error('笔记在处理期间已变化，请重试；你的修改已保留。');
      return newContent;
    });
  }

  /** `onBackend` false: the run never reached the backend, so its log has nothing to say. */
  async setProcessingError(file: TFile, error: unknown, onBackend = true): Promise<void> {
    const content = await this.vault.read(file);
    const { fm, body, unreadable } = this.parseFrontmatter(content);
    // Properties that cannot be read are left alone; the job reports what went wrong.
    if (unreadable) return;
    const errorMessage = this.normalizeErrorMessage(error);
    writePluginStatus(fm, 'error', 'error', this.prefs().successText);
    fm.processing_error = errorMessage;
    fm.processing_error_at = new Date().toISOString();
    const newBody = `${this.removeProcessingErrorBlock(body).trim()}\n\n${this.buildProcessingErrorBlock(errorMessage, onBackend)}\n`;
    const newContent = this.buildContent(fm, newBody);
    await this.vault.process(file, (current) => {
      if (current !== content) throw new Error('笔记在处理期间已变化，请重试；你的修改已保留。');
      return newContent;
    });
  }

  /**
   * 构建视频输入对象
   */
  buildVideoInput(content: string): VideoInput {
    const input: VideoInput = {};

    // 提取视频链接
    const url = this.extractVideoUrl(content);
    if (url) {
      input.url = url;
    }

    // 提取提供的文稿（provided_transcript）
    const providedTranscript = this.extractProvidedTranscript(content);
    if (providedTranscript) {
      input.transcript = providedTranscript;
    }

    // 提取本地文件名
    const localFiles = this.extractLocalFileNames(content);
    if (localFiles.length > 0) {
      if (localFiles.length === 1) {
        input.localFile = localFiles[0];
      } else {
        input.localFile = localFiles.join(', '); // 保持兼容性
        input.localFiles = localFiles;
        input.merge = true; // 默认开启合并
      }
    }

    return input;
  }

  /**
   * 检查是否为有效的视频URL
   */
  private isValidVideoUrl(url: string): boolean {
    return SUPPORTED_PLATFORMS.some((platform) => url.includes(platform));
  }

  /**
   * 更新或添加frontmatter字段
   */
  private updateOrAddField(fmText: string, field: string, value: string): string {
    const regex = new RegExp(`^${field}:.*$`, 'm');
    const newValue = `"${String(value).replace(/"/g, '\\"')}"`;
    const fieldLine = `${field}: ${newValue}`;

    if (regex.test(fmText)) {
      return fmText.replace(regex, fieldLine);
    } else {
      return `${fmText.trim()}\n${fieldLine}`;
    }
  }

  /**
   * 更新文稿字段（使用YAML block scalar格式）
   */
  private updateTranscriptField(fmText: string, transcript: string): string {
    const transcriptBlock = `|\n  ${transcript.replace(/\n/g, '\n  ')}`;
    const regex = /^video_transcript:[\s\S]*?(?=\n\w+:\s|$)/m;
    const fieldLine = `video_transcript: ${transcriptBlock}`;

    if (regex.test(fmText)) {
      return fmText.replace(regex, fieldLine);
    } else {
      return `${fmText}\n${fieldLine}`;
    }
  }

  /**
   * 移除frontmatter字段
   */
  private removeField(fmText: string, field: string): string {
    const regex = new RegExp(`^${field}:.*$\\n?`, 'gm');
    return fmText.replace(regex, '').replace(/\n\n+/g, '\n').trim();
  }

  private normalizeErrorMessage(error: unknown): string {
    if (error instanceof Error) return errorMessage(error);
    return typeof error === 'string' && error ? error : '未知错误';
  }

  private buildProcessingErrorBlock(errorMessage: string, onBackend: boolean): string {
    const lines = errorMessage
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    return [
      '<!-- video-summary-error:start -->',
      '## 处理错误',
      '> [!failure] 视频处理失败',
      lines || '> 未知错误',
      ...(onBackend
        ? [
            '>',
            '> 出错的步骤可以在 n8n 的 Executions 页面查看：http://127.0.0.1:5678/home/executions',
          ]
        : []),
      '<!-- video-summary-error:end -->',
    ].join('\n');
  }

  private removeProcessingErrorBlock(body: string): string {
    const start = '<!-- video-summary-error:start -->';
    const end = '<!-- video-summary-error:end -->';
    return (replaceManagedBlocks(body, start, end, '\n') ?? body).replace(/\n{3,}/g, '\n\n');
  }

  /**
   * 检查笔记是否包含视频内容
   */
  hasVideoContent(content: string): boolean {
    return (
      !!this.extractVideoUrl(content) ||
      !!this.extractProvidedTranscript(content) ||
      !!this.extractLocalFileName(content)
    );
  }

  /**
   * 获取笔记的处理状态
   */
  getProcessingStatus(content: string): string | null {
    const metadata = this.extractMetadata(content);
    return metadata.video_summary_status || metadata.status || null;
  }

  /**
   * 检查笔记是否需要处理
   */
  needsProcessing(content: string): boolean {
    const status = this.getProcessingStatus(content);
    return !status || status === 'error' || status === 'running';
  }

  /**
   * 从正文中提取标题
   */
  private extractBodyTitle(body: string): string | null {
    return bodyTitle(body);
  }

  /**
   * 根据video_title或正文标题重命名文件
   */
  private async renameFileToVideoTitle(
    file: TFile,
    videoTitle: string,
    body: string,
    strategy: 'skip' | 'append-number' | 'append-date' = 'append-number',
  ): Promise<void> {
    try {
      // 确定要使用的标题
      let titleToUse = '';

      // 规则1：如果YAML中有video_title字段且不为空，使用video_title
      if (videoTitle && videoTitle.trim()) {
        titleToUse = videoTitle.trim();
      } else {
        // 规则2：其他情况使用正文标题
        const bodyTitle = this.extractBodyTitle(body);
        if (bodyTitle && bodyTitle.trim()) {
          titleToUse = bodyTitle.trim();
        } else {
          // 如果都没有，不重命名
          return;
        }
      }

      // 清理文件名中的非法字符
      const cleanTitle = fileTitle(titleToUse);
      if (!cleanTitle) {
        return; // 如果清理后为空，不重命名
      }

      // 构建新文件名（保持原有路径）
      const newFileName = `${cleanTitle}.md`;

      // 如果文件在子文件夹中，保持原有路径
      if (file.parent && file.parent.path !== '') {
        const newPath = `${file.parent.path}/${newFileName}`;
        if (newPath === file.path) {
          return;
        }

        let targetPath = newPath;
        const exists = (p: string) => !!this.vault.getAbstractFileByPath(p);
        if (exists(targetPath)) {
          if (strategy === 'skip') {
            return;
          }
          if (strategy === 'append-date') {
            const date = new Date().toISOString().slice(0, 10);
            targetPath = `${file.parent.path}/${cleanTitle} ${date}.md`;
            if (exists(targetPath)) {
              strategy = 'append-number';
            }
          }
          if (strategy === 'append-number') {
            // The note's own name counts as free: a copy "X (1)" renamed to X stays "X (1)".
            const taken = (p: string) => exists(p) && p !== file.path;
            let index = 1;
            while (taken(`${file.parent.path}/${cleanTitle} (${index}).md`)) index++;
            targetPath = `${file.parent.path}/${cleanTitle} (${index}).md`;
          }
        }
        await this.vault.rename(file, targetPath);
      } else {
        // 文件在根目录
        let targetPath = newFileName;
        if (targetPath === file.path) {
          return;
        }
        const exists = (p: string) => !!this.vault.getAbstractFileByPath(p);
        if (exists(targetPath)) {
          if (strategy === 'skip') {
            return;
          }
          if (strategy === 'append-date') {
            const date = new Date().toISOString().slice(0, 10);
            targetPath = `${cleanTitle} ${date}.md`;
            if (exists(targetPath)) {
              strategy = 'append-number';
            }
          }
          if (strategy === 'append-number') {
            const taken = (p: string) => exists(p) && p !== file.path;
            let index = 1;
            while (taken(`${cleanTitle} (${index}).md`)) index++;
            targetPath = `${cleanTitle} (${index}).md`;
          }
        }
        await this.vault.rename(file, targetPath);
      }
    } catch (error) {
      console.error(`重命名文件失败: ${errorMessage(error)}`);
    }
  }
}

function canonicalPluginStatus(
  value: string,
): 'pending' | 'running' | 'success' | 'error' | 'excluded' {
  const status = String(value || '')
    .trim()
    .toLowerCase();
  if (status === 'pending' || status === '📺' || status === '待处理') return 'pending';
  if (status === 'running' || status === '⏳' || status === '处理中') return 'running';
  if (status === 'error' || status === '❌' || status === '处理失败') return 'error';
  if (status === 'excluded' || status.includes('⛔') || status === '非视频笔记') return 'excluded';
  // 这个入口的其他值来自“成功状态文本”设置；插件自己的真值仍保持 canonical。
  return 'success';
}
