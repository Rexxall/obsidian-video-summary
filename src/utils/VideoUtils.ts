import { canonicalizeVideoUrl, isVideoUrl, normalizeStatus } from '../shared';
import { isRecord, scalarText, type JsonRecord } from './json';

/**
 * The transcript now lives in this block at the end of the note, not in a property. An open one
 * (`[!quote]+`) is shown before there is a result.
 */
const FINISHED_TRANSCRIPT = /<!-- video-summary-transcript:start -->(?!\r?\n> \[!quote\]\+)/;
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
const URL_IN_TEXT = /https?:\/\/[^\s<>"{}|\\^`[\]]+/g;
const LOCAL_MEDIA = /\.(?:mp4|mkv|mov|avi|flv|webm|mp3|m4a|wav|aac|flac|ogg)$/i;
/** Every field the plugin has used for a local file. */
export const LOCAL_FILE_FIELDS = [
  'local_file',
  'localFileName',
  'localFile',
  'source_file',
  'audio_source',
  'video_file',
  'media_file',
];
const VIDEO_STATUS_FIELDS = [
  'video_summary_status',
  'video_processing_status',
  'video_status',
] as const;
const YAML_BLOCK_MARKERS = new Set(['|', '|-', '|+', '>', '>-', '>+']);
const EMPTY_OUTPUT_VALUES = new Set([
  '',
  'null',
  'undefined',
  'n/a',
  'none',
  '（无）',
  '暂无',
  '待生成',
]);
const NON_VIDEO_CONTENT_TYPES = new Set([
  'image',
  'images',
  'article',
  'text',
  'note',
  'document',
  'pdf',
  'webpage',
  'supplemental_handoff',
  'system-design',
]);

/** Reads one property as text; undefined when the note does not have it. */
type FieldReader = (field: string) => string | undefined;

/**
 * 视频处理工具类
 * 包含通用的视频URL处理、状态解析等逻辑
 */
export class VideoUtils {
  /** 平台列表统一来自 shared（单一数据源），避免检测与处理逻辑漂移。 */
  static isValidVideoUrl(url: string): boolean {
    return isVideoUrl(url);
  }

  /**
   * 从内容中提取视频URL：frontmatter 的 link（数组或单行）优先，其次正文
   */
  static extractVideoUrl(content: string): string | null {
    const fmText = content.match(FRONTMATTER)?.[1] ?? '';
    const list = fmText.match(/^link:\s*\n((?:\s*-\s*https?:\/\/[^\n]+\n?)+)/m)?.[1] ?? '';
    const [listed] = videoUrlsIn(list, /https?:\/\/\S+/g);
    if (listed) return listed;
    // 浏览器扩展写入的 link 可能是带引号的 YAML 标量（link: "https://..."），先剥掉引号
    const link = stripYamlQuotes(fmText.match(/^link:\s*(.+)$/m)?.[1].trim() ?? '');
    if (isVideoUrl(link)) return link;
    return videoUrlsIn(content, URL_IN_TEXT)[0] ?? null;
  }

  /**
   * 提取正文中的所有视频链接，供旧笔记兜底索引判断是否是多链接聚合页。
   * 同一视频的时间戳链接会折叠，但 B 站分 P 会保留为不同链接。
   */
  static extractVideoUrls(content: string): string[] {
    const unique = new Map<string, string>();
    for (const url of videoUrlsIn(content, URL_IN_TEXT)) {
      const canonical = this.cleanVideoUrlKeepP(url);
      if (!unique.has(canonical)) unique.set(canonical, url);
    }
    return [...unique.values()];
  }

  /**
   * Whether a note holds a finished result, judged the same way the library list does: the
   * status the note says, or for older notes without the plugin's fields, the summary or
   * transcript they already contain. `statusText` is the user's own success text.
   */
  static isFinishedNote(content: string, statusText = 'success'): boolean {
    const status = this.getProcessingStatus(content);
    if (status === 'success') return true;
    if (status === 'running' && this.hasGeneratedOutput(content)) return true;
    const read = yamlReader(content.match(FRONTMATTER)?.[1] ?? '');
    const text = statusText.trim();
    return !!text && [read('video_summary_status'), read('status')].includes(text);
  }

  static getProcessingStatus(content: string): string | null {
    const fmText = content.match(FRONTMATTER)?.[1];
    if (fmText === undefined) return 'pending';
    return resolveProcessingStatus(yamlReader(fmText), this.hasGeneratedOutput(content));
  }

  /**
   * 检查是否为视频笔记
   * 如果status中有 '⛔️' 标志，则排除
   */
  static isVideoNote(content: string): boolean {
    const fmText = content.match(FRONTMATTER)?.[1];
    if (fmText === undefined) return !!this.extractVideoUrl(content);

    const read = yamlReader(fmText);
    if (isExplicitlyNonVideo(read)) return false;
    return (
      hasExplicitVideoMarker(read) ||
      !!this.extractVideoUrl(content) ||
      (content.startsWith('---\n') && hasProvidedTranscript(fmText)) ||
      LOCAL_MEDIA.test(this.extractLocalFileName(content)?.trim() ?? '') ||
      hasMeaningfulYamlField(fmText, 'video_transcript')
    );
  }

  /**
   * 从内容中提取本地文件名
   */
  static extractLocalFileName(content: string): string | null {
    const fmText = content.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
    const name = fmText.match(/^(?:local_file|localFileName|localFile):\s*(.+)$/m)?.[1];
    return (name && unquoteYamlScalar(name)) || null;
  }

  /**
   * 基于 frontmatter 判断是否为视频笔记（无需读取正文）
   */
  static isVideoNoteFromFrontmatter(frontmatter: unknown): boolean {
    if (!isRecord(frontmatter)) return false;
    const read = propertyReader(frontmatter);
    if (isExplicitlyNonVideo(read)) return false;
    if (hasExplicitVideoMarker(read)) return true;

    // 多个不同视频的 link 数组更像聚合页；若同时有文稿/产物，下面仍会纳入。
    const { link, provided_transcript, video_title } = frontmatter;
    const links = (Array.isArray(link) ? (link as unknown[]) : [link]).filter(
      (url): url is string => typeof url === 'string' && isVideoUrl(url),
    );
    if (new Set(links.map((url) => this.cleanVideoUrlKeepP(url))).size === 1) return true;

    return (
      (typeof provided_transcript === 'string' && !!provided_transcript.trim()) ||
      this.hasLegacyMediaInputFromFrontmatter(frontmatter) ||
      isMeaningfulOutputValue(frontmatter.video_transcript) ||
      (typeof video_title === 'string' &&
        !!video_title.trim() &&
        isMeaningfulOutputValue(frontmatter.summary))
    );
  }

  /**
   * 明确声明为非视频的来源优先于链接/正文兜底，避免图片和文章采集笔记混入媒体库。
   */
  static isExplicitlyNonVideoFromFrontmatter(frontmatter: unknown): boolean {
    return isRecord(frontmatter) && isExplicitlyNonVideo(propertyReader(frontmatter));
  }

  /**
   * 基于 frontmatter 获取处理状态
   */
  static getProcessingStatusFromFrontmatter(frontmatter: unknown): string | null {
    if (!isRecord(frontmatter)) return 'pending';
    return resolveProcessingStatus(
      propertyReader(frontmatter),
      this.hasGeneratedOutputFromFrontmatter(frontmatter),
    );
  }

  static hasGeneratedOutputFromFrontmatter(frontmatter: unknown): boolean {
    return (
      isRecord(frontmatter) &&
      (isMeaningfulOutputValue(frontmatter.summary) ||
        isMeaningfulOutputValue(frontmatter.video_transcript))
    );
  }

  static hasGeneratedOutput(content: string): boolean {
    const fmText = content.match(FRONTMATTER)?.[1];
    return (
      fmText !== undefined &&
      (hasMeaningfulYamlField(fmText, 'summary') ||
        hasMeaningfulYamlField(fmText, 'video_transcript') ||
        FINISHED_TRANSCRIPT.test(content))
    );
  }

  /**
   * 小红书详情 URL 本身不能区分图文与视频；旧笔记必须有真实媒体证据才进入视频库。
   */
  static hasDirectVideoEvidence(content: string): boolean {
    return (
      /<video\b/i.test(content) ||
      /(?:https?:\/\/|!?\[\[)[^\s\]<>"']+\.(?:mp4|m4v|mov|webm)(?:[?#][^\s\]<>"']*)?/i.test(content)
    );
  }

  static hasLegacyMediaInputFromFrontmatter(frontmatter: unknown): boolean {
    if (!isRecord(frontmatter)) return false;
    return LOCAL_FILE_FIELDS.some((field) => {
      const value = frontmatter[field];
      return typeof value === 'string' && LOCAL_MEDIA.test(value.trim());
    });
  }

  /** 清理视频URL，去除多余参数 */
  static cleanVideoUrl(url: string): string {
    return canonicalizeVideoUrl(url);
  }

  /** 清理视频URL，但保留 B 站分 P (?p=) / YouTube index 参数（用于单个链接模式） */
  static cleanVideoUrlKeepP(url: string): string {
    return canonicalizeVideoUrl(url, { keepP: true });
  }

  /** 从URL中提取当前P数 */
  static extractCurrentPFromUrl(url: string): number | null {
    const part = url.match(/[?&]p=(\d+)/)?.[1];
    return part ? parseInt(part) : null;
  }

  /** 生成分P链接；其他平台没有分P，原样返回 */
  static generatePartUrl(originalUrl: string, videoId: string, partIndex: number): string {
    return originalUrl.includes('bilibili.com')
      ? `https://www.bilibili.com/video/${videoId}?p=${partIndex}`
      : originalUrl;
  }

  static normalizeStatus(status: string): ReturnType<typeof normalizeStatus> {
    return normalizeStatus(status);
  }
}

function videoUrlsIn(text: string, pattern: RegExp): string[] {
  return (text.match(pattern) ?? [])
    .map((url) => url.replace(/[),.;:!?，。；：！？）】》]+$/g, ''))
    .filter((url) => isVideoUrl(url));
}

/** 剥掉 YAML 标量外层的成对引号（link: "https://..." / link: 'https://...'） */
function stripYamlQuotes(value: string): string {
  return /^(["'])[\s\S]*\1$/.test(value) ? value.slice(1, -1).trim() : value;
}

/** A single-line YAML value as written: 'a ''b''' and "a \"b\"" lose their quotes. */
function unquoteYamlScalar(raw: string): string {
  const value = raw.trim();
  if (/^'.*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'");
  if (!/^".*"$/.test(value)) return value;
  try {
    return String(JSON.parse(value));
  } catch {
    // not valid JSON escaping; fall back to the inner text
    return value.slice(1, -1);
  }
}

function hasProvidedTranscript(fmText: string): boolean {
  // 多行文本块持续的条件：空行 或者 以缩进（至少一个空格/Tab）开头的行
  const block = fmText.match(
    /^provided_transcript:\s*(?:[|>][+-]?)?[ \t]*\n((?:^[ \t]*(?:\n|$)|^[ \t]+.*(?:\n|$))*)/m,
  );
  if (block?.[1].trim()) return true;
  // 防止把多行标记符号或空引号当做内容
  const inline = fmText.match(/^provided_transcript:\s*(.+)$/m)?.[1].trim();
  return !!inline && inline !== "''" && inline !== '""' && !YAML_BLOCK_MARKERS.has(inline);
}

function yamlField(fmText: string, field: string): RegExpMatchArray | null {
  return fmText.match(new RegExp(`^${field}:\\s*(.*)$`, 'm'));
}

/** Reads the properties of a note's text, line by line. */
function yamlReader(fmText: string): FieldReader {
  return (field) => {
    const match = yamlField(fmText, field);
    return match ? stripYamlQuotes(match[1].trim()) : undefined;
  };
}

/** Reads the properties Obsidian parsed. */
function propertyReader(frontmatter: JsonRecord): FieldReader {
  return (field) => (field in frontmatter ? scalarText(frontmatter[field]).trim() : undefined);
}

function pluginStatus(read: FieldReader): string | undefined {
  return VIDEO_STATUS_FIELDS.map(read).find((value) => value !== undefined);
}

function resolveProcessingStatus(read: FieldReader, hasGeneratedOutput: boolean): string {
  // 专用字段存在时不再借用通用 status；未知/空值只能由真实产物推断。
  const dedicated = pluginStatus(read);
  const status = normalizeStatus(dedicated ?? read('status') ?? '');
  if (status === 'other') return hasGeneratedOutput ? 'success' : 'pending';
  const failureUnexplained =
    dedicated === undefined &&
    status === 'error' &&
    hasGeneratedOutput &&
    !isMeaningfulOutputValue(read('processing_error'));
  return failureUnexplained ? 'success' : status;
}

function hasExplicitVideoMarker(read: FieldReader): boolean {
  const isOneOf = (field: string, values: string[]) =>
    values.includes(read(field)?.toLowerCase() ?? '');
  return (
    pluginStatus(read) !== undefined ||
    ['video_summary', 'video_summary_plugin', 'video_summary_managed'].some((field) =>
      isOneOf(field, ['true', 'yes', 'managed', 'video']),
    ) ||
    isOneOf('source', ['video-summary', 'video_summary', 'obsidian-video-summary']) ||
    isOneOf('source_type', ['video', 'audio', 'media'])
  );
}

function isExplicitlyNonVideo(read: FieldReader): boolean {
  const lower = (field: string) => read(field)?.toLowerCase() ?? '';
  return (
    normalizeStatus(pluginStatus(read) ?? read('status') ?? '') === 'excluded' ||
    lower('video_summary') === 'false' ||
    ['source_type', 'content_type', 'type'].some((field) =>
      NON_VIDEO_CONTENT_TYPES.has(lower(field)),
    ) ||
    ['not-applicable', 'not_applicable'].includes(lower('video_transcript_status'))
  );
}

function hasMeaningfulYamlField(fmText: string, field: string): boolean {
  const match = yamlField(fmText, field);
  if (!match) return false;
  const inlineValue = stripYamlQuotes(match[1].trim());
  if (!YAML_BLOCK_MARKERS.has(inlineValue)) return isMeaningfulOutputValue(inlineValue);

  const lines = fmText
    .slice((match.index ?? 0) + match[0].length)
    .replace(/^\r?\n/, '')
    .split(/\r?\n/);
  const end = lines.findIndex((line) => line.trim() && !/^[ \t]/.test(line));
  return isMeaningfulOutputValue(lines.slice(0, end < 0 ? undefined : end).join('\n'));
}

function isMeaningfulOutputValue(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const normalized = value.trim();
  return !EMPTY_OUTPUT_VALUES.has(normalized.toLowerCase()) && !/^<!--[\s\S]*-->$/.test(normalized);
}
