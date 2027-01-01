import { UnreadablePropertiesError, frontmatterBlock } from '../core/FrontmatterBlock';
import { tr } from './i18n';
import { hasPluginQuestionBlock } from '../core/RerunCopy';
import { bodyTitle, fileTitle } from './fileTitle';
import { namedByPerson } from './noteName';
import { TFile, Vault, parseYaml, stringifyYaml } from 'obsidian';
import { ProcessingResult, VideoInput, ProcessingMode } from '../types';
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
  propertyText,
} from './noteProperties';
import { writePluginStatus, type PluginStatus } from './successStatus';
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
const ERROR_START = '<!-- video-summary-error:start -->';
const ERROR_END = '<!-- video-summary-error:end -->';

type ConflictStrategy = 'skip' | 'append-number' | 'append-date';

interface NoteWritePrefs {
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
  constructor(
    private readonly vault: Vault,
    private readonly cssClass: () => string = () => '',
    private readonly prefs: () => NoteWritePrefs = () => ({
      successText: 'success',
      defaultProperties: '',
    }),
  ) {}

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
    if (parsed.unreadable) {
      throw new UnreadablePropertiesError(
        parsed.unreadable === 'nonMapping'
          ? tr(
              '笔记开头的 --- 被当成了属性块，这次没有改动笔记',
              'The opening --- was read as a properties block, so the note was left unchanged.',
              'ノート冒頭の --- がプロパティとして扱われたため、今回はノートを変更していません。',
            )
          : tr(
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
    return `---\n${(stringifyYaml(fm) || '').trim()}\n---\n${body}`;
  }

  /** Writes what was made from `content`, unless the note has changed since that was read. */
  private async writeUnlessChanged(file: TFile, content: string, next: string): Promise<void> {
    await this.vault.process(file, (current) => {
      if (current !== content) throw new Error('笔记在处理期间已变化，请重试；你的修改已保留。');
      return next;
    });
  }

  /**
   * 从笔记内容中提取视频链接：frontmatter 优先，其次正文
   */
  extractVideoUrl(content: string): string | null {
    const { fm, body } = this.parseFrontmatter(content);
    const links = (Array.isArray(fm.link) ? (fm.link as unknown[]) : [fm.link]).filter(
      (link): link is string => typeof link === 'string',
    );
    const inText = withoutTranscript(body).match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/g) ?? [];
    return (
      [...links, ...inText].find((url) =>
        SUPPORTED_PLATFORMS.some((platform) => url.includes(platform)),
      ) ?? null
    );
  }

  extractProvidedTranscript(content: string): string | null {
    const { fm } = this.parseFrontmatter(content);
    return (
      propertyText(fm.provided_transcript) ||
      // Notes written before the transcript moved to the end of the note keep it in a property.
      propertyText(fm.video_transcript) ||
      readTranscriptFold(content)
    );
  }

  /** The link and transcripts the note has now, to compare with when its result comes back. */
  readOrigin(content: string): NoteOrigin {
    const { fm } = this.parseFrontmatter(content);
    const link = propertyText(fm.link);
    return {
      url: this.extractVideoUrl(content) || (/^https?:\/\//i.test(link) ? link : ''),
      provided: propertyText(fm.provided_transcript),
      written: [propertyText(fm.video_transcript), readTranscriptFold(content)]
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
    return propertyText(fm.local_file) || null;
  }

  /**
   * 检查笔记是否已经包含基础视频信息（用于 info-only 批量补全）
   * 这里的「info」主要指：视频标题 / 作者 / 时长 等基础字段
   */
  hasBasicVideoInfo(content: string): boolean {
    const { fm } = this.parseFrontmatter(content);
    return [fm.video_title, fm.video_author, fm.video_duration].some(
      (value) => typeof value === 'string' && value !== '',
    );
  }

  /** The model's note as it is written: times linked, dead links undone, tables and bold repaired. */
  private noteText(result: ProcessingResult, link: string | undefined, path: string): string {
    const { linkExists } = this.prefs();
    const written = result.note || '';
    const note = linkExists
      ? unlinkMissingNotes(written, (linkpath) => linkExists(linkpath, path))
      : written;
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
      conflictStrategy?: ConflictStrategy;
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
    if (!fm.source_type || (article && fm.source_type === 'video')) {
      fm.source_type = article ? 'article' : 'video';
    }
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

    const newBody = writeManagedKnowledgeMarkdown(
      withoutErrorBlock(body),
      result,
      typeof fm.link === 'string' ? fm.link : '',
      managedWriteOptionsForMode(mode),
    );

    // The plugin's answer block was replaced by a result without one: its question goes with it.
    // A run that keeps the body (info update, transcript only) keeps both.
    if (hasPluginQuestionBlock(body) && !hasPluginQuestionBlock(newBody)) delete fm.video_question;
    const newContent = this.buildContent(fm, newBody);
    await this.writeUnlessChanged(file, content, newContent);

    // 自动重命名（受开关控制）
    if (options?.autoRename && !ownName) {
      await this.renameFileToVideoTitle(
        file,
        result.video_title || (typeof fm.video_title === 'string' ? fm.video_title : ''),
        // The plugin's own markers and the transcript are no title.
        withoutTranscript(newBody).replace(/<!--[\s\S]*?-->/g, ''),
        options.conflictStrategy,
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
      conflictStrategy?: ConflictStrategy;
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
      const named = propertyText(fm.video_title);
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

  private async writeStatus(file: TFile, state: PluginStatus, displayText: string): Promise<void> {
    await this.editReadable(file, (fm, body) => {
      const { successText, readingView } = this.prefs();
      writePluginStatus(fm, state, displayText, successText);
      if (state === 'success' && readingView) markReadingView(fm);
      return body;
    });
  }

  /** `onBackend` false: the run never reached the backend, so its log has nothing to say. */
  async setProcessingError(file: TFile, error: unknown, onBackend = true): Promise<void> {
    const text = error instanceof Error ? error.message : error || '未知错误';
    const message = typeof text === 'string' ? text : '未知错误';
    await this.editReadable(file, (fm, body) => {
      writePluginStatus(fm, 'error', 'error', this.prefs().successText);
      fm.processing_error = message;
      fm.processing_error_at = new Date().toISOString();
      return `${withoutErrorBlock(body).trim()}\n\n${errorBlock(message, onBackend)}\n`;
    });
  }

  /** Properties that cannot be read are left alone; the job reports what went wrong. */
  private async editReadable(
    file: TFile,
    edit: (fm: JsonRecord, body: string) => string,
  ): Promise<void> {
    const content = await this.vault.read(file);
    const { fm, body, unreadable } = this.parseFrontmatter(content);
    if (unreadable) return;
    const newBody = edit(fm, body);
    await this.writeUnlessChanged(file, content, this.buildContent(fm, newBody));
  }

  /**
   * 构建视频输入对象
   */
  buildVideoInput(content: string): VideoInput {
    const input: VideoInput = {};
    const url = this.extractVideoUrl(content);
    if (url) input.url = url;
    const transcript = this.extractProvidedTranscript(content);
    if (transcript) input.transcript = transcript;

    // 多个本地文件名用逗号分隔
    const localFiles = (this.extractLocalFileName(content) ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    if (localFiles.length > 0) input.localFile = localFiles.join(', '); // 保持兼容性
    if (localFiles.length > 1) {
      input.localFiles = localFiles;
      input.merge = true; // 默认开启合并
    }
    return input;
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
    const { fm } = this.parseFrontmatter(content);
    const status = [fm.video_summary_status, fm.status].find(
      (value) => typeof value === 'string' && value !== '',
    );
    return (status as string | undefined) ?? null;
  }

  /**
   * 根据video_title重命名文件；没有时用正文标题，都没有就不改名
   */
  private async renameFileToVideoTitle(
    file: TFile,
    videoTitle: string,
    body: string,
    strategy: ConflictStrategy = 'append-number',
  ): Promise<void> {
    try {
      const title = fileTitle(videoTitle.trim() || bodyTitle(body) || '');
      if (!title) return;
      const folder = file.parent && file.parent.path !== '' ? `${file.parent.path}/` : '';
      const named = (suffix = '') => `${folder}${title}${suffix}.md`;
      const exists = (path: string) => !!this.vault.getAbstractFileByPath(path);

      let targetPath = named();
      if (targetPath === file.path) return;
      if (exists(targetPath)) {
        if (strategy === 'skip') return;
        if (strategy === 'append-date') {
          targetPath = named(` ${new Date().toISOString().slice(0, 10)}`);
        }
        if (exists(targetPath)) {
          // The note's own name counts as free: a copy "X (1)" renamed to X stays "X (1)".
          let index = 1;
          while (exists(named(` (${index})`)) && named(` (${index})`) !== file.path) index++;
          targetPath = named(` (${index})`);
        }
      }
      await this.vault.rename(file, targetPath);
    } catch (error) {
      console.error(`重命名文件失败: ${errorMessage(error)}`);
    }
  }
}

function errorBlock(message: string, onBackend: boolean): string {
  const lines = message
    .replace(/\r\n?/g, '\n')
    .trim()
    .split('\n')
    .map((line) => `> ${line}`);
  return [
    ERROR_START,
    '## 处理错误',
    '> [!failure] 视频处理失败',
    ...lines,
    ...(onBackend
      ? [
          '>',
          '> 出错的步骤可以在 n8n 的 Executions 页面查看：http://127.0.0.1:5678/home/executions',
        ]
      : []),
    ERROR_END,
  ].join('\n');
}

function withoutErrorBlock(body: string): string {
  return (replaceManagedBlocks(body, ERROR_START, ERROR_END, '\n') ?? body).replace(
    /\n{3,}/g,
    '\n\n',
  );
}

const STATUS_WORDS: [PluginStatus, string[]][] = [
  ['pending', ['pending', '📺', '待处理']],
  ['running', ['running', '⏳', '处理中']],
  ['error', ['error', '❌', '处理失败']],
  ['excluded', ['excluded', '非视频笔记']],
];

function canonicalPluginStatus(value: string): PluginStatus {
  const status = value.trim().toLowerCase();
  if (status.includes('⛔')) return 'excluded';
  // 这个入口的其他值来自“成功状态文本”设置；插件自己的真值仍保持 canonical。
  return STATUS_WORDS.find(([, words]) => words.includes(status))?.[0] ?? 'success';
}
