import { canonicalSourceIdentity, sha256Hex, stableArtifactId } from './ArtifactStore';
import { vaultFolder } from './SafeFiles';

type CaptureInboxAction = 'capture-only' | 'capture-and-process';

export interface CaptureInboxInput {
  url?: string;
  local_file?: string;
  title?: string;
  action: CaptureInboxAction;
  output_folder?: string;
}

export interface CanonicalCaptureSource {
  identity: string;
  source_hash: string;
  artifact_id: string;
  source_type: 'video';
  platform: 'youtube' | 'bilibili' | 'web' | 'local';
  canonical_url?: string;
  local_file?: string;
  source_id?: string;
}

type CapturePropertyValue = string | boolean | null | string[];

export interface CaptureNoteDraft {
  source: CanonicalCaptureSource;
  path: string;
  title: string;
  properties: Record<string, CapturePropertyValue>;
  content: string;
}

export interface CaptureInboxEntry {
  path: string;
  source_hash: string;
  source_identity: string;
  status?: string;
}

export interface CaptureInboxRepositoryResult {
  created: boolean;
  entry: CaptureInboxEntry;
}

/**
 * Implementations must perform source_hash lookup and creation as one logical
 * operation. This lets capture callers avoid duplicate notes even when two
 * capture requests arrive together.
 */
export interface CaptureInboxRepository {
  putIfAbsent(sourceHash: string, draft: CaptureNoteDraft): Promise<CaptureInboxRepositoryResult>;
}

export interface CaptureInboxResult {
  status: 'created' | 'existing';
  action: CaptureInboxAction;
  entry: CaptureInboxEntry;
  draft: CaptureNoteDraft;
  should_process: boolean;
}

class CaptureInboxError extends Error {
  constructor(message: string) {
    super(`Capture Inbox: ${message}`);
    this.name = 'CaptureInboxError';
  }
}

/**
 * Offline capture coordinator. Canonicalization, dedupe and note generation do
 * not fetch the source URL; network processing is a separate, explicit action.
 */
export class CaptureInbox {
  constructor(private readonly repository: CaptureInboxRepository) {}

  async capture(input: CaptureInboxInput): Promise<CaptureInboxResult> {
    const draft = await createCaptureNoteDraft(input);
    const { source_hash, identity } = draft.source;
    const { created, entry } = await this.repository.putIfAbsent(source_hash, draft);
    if (!entry.path.trim()) throw new CaptureInboxError('repository 结果缺少笔记路径');
    if (entry.source_hash !== source_hash || entry.source_identity !== identity) {
      throw new CaptureInboxError('repository 返回的来源身份与请求不一致');
    }
    return {
      status: created ? 'created' : 'existing',
      action: input.action,
      entry: { ...entry },
      draft,
      should_process: input.action === 'capture-and-process',
    };
  }
}

export async function createCaptureNoteDraft(input: CaptureInboxInput): Promise<CaptureNoteDraft> {
  const source = await canonicalizeCaptureSource(input);
  const title = captureTitle(input.title, source);
  // Only what a person can use. Which note holds which video is kept in CapturedNotes.
  const properties: Record<string, CapturePropertyValue> = {
    video_summary: true,
    source_type: 'video',
    // Capture succeeds before a backend job exists. JobService changes the status only once a
    // queued job really starts, so an offline backend cannot leave this note permanently
    // claiming it is processing.
    video_summary_status: 'inbox',
    video_review_due: null,
    video_title: title,
    video_platform: source.platform,
    link: source.canonical_url || '',
    local_file: source.local_file || null,
    tags: ['video-summary/inbox'],
  };
  const folder = vaultFolder(input.output_folder || 'Video Inbox');
  if (!folder || folder.split('/').some((part) => !part.trim())) {
    throw new CaptureInboxError('output_folder 必须是安全的 vault 相对路径');
  }
  const shortHash = source.source_hash.slice(0, 10);
  const filename = sanitizeFilename(`${title} - ${source.source_id || shortHash}`);
  return {
    source,
    path: `${folder}/${filename || `video-${shortHash}`}.md`,
    title,
    properties,
    content: buildCaptureNoteContent(title, properties, source),
  };
}

export async function canonicalizeCaptureSource(
  input: Pick<CaptureInboxInput, 'url' | 'local_file'>,
): Promise<CanonicalCaptureSource> {
  const url = (input.url || '').trim();
  const localFile = (input.local_file || '')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/\/$/, '');
  if (url && localFile) {
    throw new CaptureInboxError('一次只能捕获 URL 或本地文件，不能同时提供');
  }
  if (!url && !localFile) throw new CaptureInboxError('需要 URL 或本地文件');
  if (localFile && !/^(?:\/|[A-Za-z]:\/)/.test(localFile)) {
    throw new CaptureInboxError('本地文件必须使用绝对路径');
  }

  const identity = canonicalSourceIdentity(
    localFile ? { local_file: localFile } : { url: httpUrl(url) },
  );
  const sourceHash = await sha256Hex(identity);
  return {
    identity,
    source_hash: sourceHash,
    artifact_id: stableArtifactId(sourceHash),
    source_type: 'video',
    ...(localFile
      ? { platform: 'local', local_file: localFile, source_id: sourceHash.slice(0, 10) }
      : urlDetails(identity)),
  };
}

function httpUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CaptureInboxError('URL 必须是完整的 http/https 链接');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new CaptureInboxError('只允许 http/https 链接');
  }
  return url.toString();
}

export function buildCaptureNoteContent(
  title: string,
  properties: Record<string, CapturePropertyValue>,
  source: CanonicalCaptureSource,
): string {
  const url = source.canonical_url?.replace(/</g, '%3C').replace(/>/g, '%3E');
  return [
    '---',
    // JSON values are YAML values.
    ...Object.entries(properties).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
    '---',
    '',
    `# ${title.replace(/([\\`*_{}[\]<>()#+\-.!|])/g, '\\$1')}`,
    '',
    '> [!info] Video Summary Inbox',
    '> 已离线捕获来源；处理、转写和写回会作为后续显式任务执行。',
    '',
    url
      ? `[打开原视频](${url})`
      : `本地文件：\`${(source.local_file || '').replace(/`/g, '\\`')}\``,
    '',
  ].join('\n');
}

function urlDetails(
  identity: string,
): Pick<CanonicalCaptureSource, 'platform' | 'canonical_url' | 'source_id'> {
  const rest = identity.slice(identity.indexOf(':') + 1);
  if (identity.startsWith('youtube:')) {
    return {
      platform: 'youtube',
      canonical_url: `https://www.youtube.com/watch?v=${encodeURIComponent(rest)}`,
      source_id: rest,
    };
  }
  if (identity.startsWith('bilibili:')) {
    const match = rest.match(/^(BV[0-9A-Za-z]{10}):p(\d+)$/);
    if (!match) throw new CaptureInboxError('B站来源身份格式无效');
    const [, video, part] = match;
    return {
      platform: 'bilibili',
      canonical_url: `https://www.bilibili.com/video/${video}${part === '1' ? '' : `?p=${part}`}`,
      source_id: part === '1' ? video : `${video}-p${part}`,
    };
  }
  return { platform: 'web', canonical_url: rest };
}

function captureTitle(value: string | undefined, source: CanonicalCaptureSource): string {
  const title = (value || '').replace(/\s+/g, ' ').trim();
  if (title) return title.slice(0, 160);
  switch (source.platform) {
    case 'youtube':
      return `YouTube ${source.source_id}`;
    case 'bilibili':
      return `Bilibili ${source.source_id}`;
    case 'local':
      return source.local_file?.split('/').pop()?.trim() || `本地视频 ${source.source_id}`;
    case 'web':
      return `视频链接 ${source.source_hash.slice(0, 10)}`;
  }
}

function sanitizeFilename(value: string): string {
  return value
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, 120)
    .trim();
}

/**
 * What an obsidian://video-summary link asks for. Obsidian overwrites the link's `action`
 * parameter with the handler's name ("video-summary"), so processing is asked with
 * `process=1`; an `action` that did survive (other callers of the handler) still counts.
 */
export function protocolCaptureAction(params: Record<string, string>): CaptureInboxAction {
  const wants = (value = '') =>
    ['capture-and-process', 'process', 'process-now', '1', 'true', 'yes'].includes(
      value.trim().toLowerCase(),
    );
  return wants(params.process) || wants(params.action) ? 'capture-and-process' : 'capture-only';
}
