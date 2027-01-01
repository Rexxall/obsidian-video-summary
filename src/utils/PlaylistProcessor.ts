import { formatTimestamp } from '../core/KnowledgeModel';
import { asArray, asRecord, isRecord, type JsonRecord } from './json';

export type PlaylistPlatform = 'youtube' | 'bilibili';
export type PlaylistSourceType = 'playlist' | 'collection' | 'favorites';

export interface PlaylistItem {
  platform: PlaylistPlatform;
  videoId: string;
  canonicalKey: string;
  canonicalUrl: string;
  title: string;
  author: string;
  duration?: string;
  position: number;
  /** Kept as a read-only compatibility alias for older callers. */
  url: string;
  /** Present for Bilibili items only. */
  bvid?: string;
}

interface PlaylistSource {
  platform: PlaylistPlatform;
  sourceType: PlaylistSourceType;
  sourceId: string;
  canonicalSourceUrl: string;
  originalUrl: string;
}

export interface PlaylistInfo extends PlaylistSource {
  title: string;
  description?: string;
  itemCount: number;
  items: PlaylistItem[];
  fetchedPages: number;
  truncated: boolean;
}

export interface PlaylistRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  contentType?: string;
}

export interface PlaylistResponse {
  status: number;
  text: string;
  json?: unknown;
}

export type PlaylistRequester = (request: PlaylistRequest) => Promise<PlaylistResponse>;

interface PlaylistProcessorOptions {
  requester?: PlaylistRequester;
  maxItems?: number;
  pageSize?: number;
  maxPages?: number;
}

const YOUTUBE_CLIENT_VERSION_FALLBACK = '2.20260701.00.00';
const BVID = /^BV[a-zA-Z0-9]{10}$/;

/**
 * Fetches bounded public playlist metadata without a CORS proxy. In Obsidian it
 * uses requestUrl; tests and alternate runtimes can inject the same small
 * requester contract.
 */
export class PlaylistProcessor {
  private readonly requester: PlaylistRequester;
  private readonly maxItems: number;
  private readonly pageSize: number;
  private readonly maxPages: number;

  private constructor(options: PlaylistProcessorOptions) {
    this.requester = options.requester ?? obsidianRequester;
    this.maxItems = boundedInteger(options.maxItems, 500, 2_000);
    this.pageSize = boundedInteger(options.pageSize, 50, 100);
    this.maxPages = boundedInteger(options.maxPages, 20, 100);
  }

  static isPlaylistUrl(url: string): boolean {
    try {
      parsePlaylistUrl(url);
      return true;
    } catch {
      return false;
    }
  }

  static async extract(url: string, options: PlaylistProcessorOptions = {}): Promise<PlaylistInfo> {
    const { source, idParam } = parsePlaylistUrl(url);
    const processor = new PlaylistProcessor(options);
    return source.platform === 'youtube'
      ? processor.extractYouTube(source)
      : processor.extractBilibili(source, idParam);
  }

  private async extractYouTube(source: PlaylistSource): Promise<PlaylistInfo> {
    const page = await this.request({
      url: source.canonicalSourceUrl,
      headers: {
        Accept: 'text/html',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });
    const { initialData, apiKey, context, clientVersion } = parseYouTubeBootstrap(page.text);
    const items: PlaylistItem[] = [];
    const usedContinuations = new Set<string>();
    let pageData: unknown = initialData;
    let pages = 0;
    let truncated = false;

    for (;;) {
      pages += 1;
      appendYouTubeItems(pageData, items, this.maxItems);
      const continuation = continuationToken(pageData);
      if (!continuation) break;
      if (usedContinuations.has(continuation)) {
        throw new Error('YouTube 返回了重复分页令牌，已停止以避免循环');
      }
      usedContinuations.add(continuation);
      if (!apiKey || !context || pages >= this.maxPages || items.length >= this.maxItems) {
        truncated = true;
        break;
      }
      const next = await this.request({
        url: `https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(apiKey)}`,
        method: 'POST',
        contentType: 'application/json',
        headers: {
          'Content-Type': 'application/json',
          'X-Youtube-Client-Name': '1',
          'X-Youtube-Client-Version': clientVersion || YOUTUBE_CLIENT_VERSION_FALLBACK,
        },
        body: JSON.stringify({ context, continuation }),
      });
      pageData = next.json ?? parseJson(next.text, 'YouTube continuation');
    }

    if (items.length === 0) {
      throw new Error(
        'YouTube 播放列表没有可读取的公开视频：来源可能为空、私密，或公开页面结构已变化',
      );
    }
    const [metadata] = recordsAtKey(initialData, 'playlistMetadataRenderer');
    const [owner] = recordsAtKey(initialData, 'videoOwnerRenderer');
    return {
      ...source,
      title: stringField(metadata, 'title') || `YouTube 播放列表 ${source.sourceId}`,
      description: stringField(metadata, 'description') || textFromRenderer(owner),
      itemCount: items.length,
      items,
      fetchedPages: pages,
      truncated: truncated || items.length >= this.maxItems,
    };
  }

  private async extractBilibili(source: PlaylistSource, idParam: string): Promise<PlaylistInfo> {
    const id = source.sourceId;
    const favorites = source.sourceType === 'favorites';
    const info = favorites
      ? await this.bilibiliData(`v3/fav/folder/info?${idParam}=${id}`, '获取收藏夹信息')
      : await this.bilibiliData(`v1/medialist/info?${idParam}=${id}`, '获取合集信息');
    const items: PlaylistItem[] = [];
    let page = 1;
    let offset = 0;

    while (
      page <= this.maxPages &&
      items.length < this.maxItems &&
      (!favorites || page === 1 || items.length > 0)
    ) {
      const data = favorites
        ? await this.bilibiliData(
            `v3/fav/resource/list?${idParam}=${id}&pn=${page}&ps=${this.pageSize}&order=mtime&type=0&tid=0`,
            '获取收藏夹视频',
          )
        : await this.bilibiliData(
            `v1/medialist/resource/list?type=3&biz_id=${id}&offset_index=${offset}&from=web&first_page=${page === 1}&ps=${this.pageSize}`,
            '获取合集视频',
          );
      const media = asArray(data[favorites ? 'medias' : 'mediaList']);
      appendBilibiliItems(media, items, this.maxItems);
      const hasMore =
        booleanField(data, 'has_more') ??
        (favorites
          ? page * this.pageSize < (numberField(asRecord(data.info), 'media_count') ?? 0)
          : booleanField(data, 'hasMore'));
      if (!hasMore || media.length === 0) break;
      offset += media.length;
      page += 1;
    }

    return {
      ...source,
      title: stringField(info, 'title') || `B站${favorites ? '收藏夹' : '合集'} ${id}`,
      description: stringField(info, 'intro'),
      itemCount: items.length,
      items,
      fetchedPages: Math.min(page, this.maxPages),
      truncated: page > this.maxPages || items.length >= this.maxItems,
    };
  }

  /** The `data` of one Bilibili answer; `action` names the step in the error when it failed. */
  private async bilibiliData(path: string, action: string): Promise<JsonRecord> {
    const url = `https://api.bilibili.com/x/${path}`;
    const response = await this.request({
      url,
      headers: { Accept: 'application/json', Referer: 'https://www.bilibili.com/' },
    });
    const reply = response.json ?? parseJson(response.text, url);
    if (!isRecord(reply)) throw new Error(`${action}返回格式无效`);
    const code = numberField(reply, 'code');
    if (code !== 0) {
      throw new Error(`${action}失败: ${stringField(reply, 'message') || `code ${String(code)}`}`);
    }
    return asRecord(reply.data);
  }

  private async request(request: PlaylistRequest): Promise<PlaylistResponse> {
    const response = await this.requester(request);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`播放列表请求失败: HTTP ${response.status}`);
    }
    return response;
  }
}

interface VideoIdentity {
  platform: PlaylistPlatform;
  videoId: string;
  canonicalKey: string;
  canonicalUrl: string;
}

function videoIdentity(platform: PlaylistPlatform, rawId: string): VideoIdentity {
  let videoId = rawId.trim();
  if (platform === 'youtube') {
    if (!/^[a-zA-Z0-9_-]{6,}$/.test(videoId)) throw new Error('无效的 YouTube 视频 ID');
  } else {
    videoId = videoId.replace(/^bv/, 'BV');
    if (!BVID.test(videoId)) throw new Error('无效的 B站 BV 号');
  }
  return {
    platform,
    videoId,
    canonicalKey: `${platform}:${videoId}`,
    canonicalUrl:
      platform === 'youtube'
        ? `https://www.youtube.com/watch?v=${videoId}`
        : `https://www.bilibili.com/video/${videoId}`,
  };
}

export function canonicalizeVideoUrl(url: string): VideoIdentity {
  const { parsed, host } = readUrl(url);
  let platform: PlaylistPlatform = 'youtube';
  let videoId: string | null | undefined;
  if (host === 'youtu.be') {
    videoId = parsed.pathname.split('/').find(Boolean);
  } else if (host.endsWith('youtube.com')) {
    videoId = parsed.searchParams.get('v') ?? parsed.pathname.match(/^\/shorts\/([^/]*)/)?.[1];
  } else if (host.endsWith('bilibili.com')) {
    platform = 'bilibili';
    videoId = parsed.pathname.match(/\/video\/(BV[a-zA-Z0-9]{10})/i)?.[1];
  } else {
    throw new Error('不支持的视频链接');
  }
  if (!videoId) throw new Error('链接中缺少视频 ID');
  return videoIdentity(platform, videoId);
}

/** The list a link points to, and the query parameter Bilibili's API takes its ID in. */
function parsePlaylistUrl(url: string): { source: PlaylistSource; idParam: string } {
  const { parsed, host } = readUrl(url);
  const originalUrl = parsed.toString();
  if (host === 'youtu.be' || host.endsWith('youtube.com')) {
    const sourceId = parsed.searchParams.get('list')?.trim() ?? '';
    if (!/^[a-zA-Z0-9_-]{6,}$/.test(sourceId)) {
      throw new Error('YouTube 链接中缺少有效的 list 参数');
    }
    const canonicalSourceUrl = `https://www.youtube.com/playlist?list=${sourceId}`;
    return {
      source: {
        platform: 'youtube',
        sourceType: 'playlist',
        sourceId,
        canonicalSourceUrl,
        originalUrl,
      },
      idParam: '',
    };
  }
  if (!host.endsWith('bilibili.com')) {
    throw new Error('目前支持 YouTube 播放列表与 B站合集/收藏夹');
  }

  const bilibili = (
    idParam: string,
    sourceType: PlaylistSourceType,
    sourceId: string,
    canonicalSourceUrl: string,
  ) => ({
    source: {
      platform: 'bilibili' as const,
      sourceType,
      sourceId,
      canonicalSourceUrl,
      originalUrl,
    },
    idParam,
  });
  const isId = (value: string | null | undefined): value is string => /^\d+$/.test(value ?? '');

  const fid = parsed.searchParams.get('fid');
  if (isId(fid)) {
    const owner = host === 'space.bilibili.com' ? parsed.pathname.split('/')[1] : '';
    const space = `https://space.bilibili.com/${isId(owner) ? owner : '0'}`;
    return bilibili('fid', 'favorites', fid, `${space}/favlist?fid=${fid}`);
  }
  const play = 'https://www.bilibili.com/medialist/play/';
  const mediaId = parsed.searchParams.get('media_id');
  if (isId(mediaId)) {
    return /fav/i.test(parsed.pathname)
      ? bilibili(
          'media_id',
          'favorites',
          mediaId,
          `https://www.bilibili.com/medialist/detail/ml${mediaId}`,
        )
      : bilibili('media_id', 'collection', mediaId, play + mediaId);
  }
  const sid =
    parsed.searchParams.get('sid') ?? parsed.pathname.match(/\/medialist\/play\/(\d+)/)?.[1];
  if (isId(sid)) return bilibili('sid', 'collection', sid, play + sid);
  throw new Error('无法从 B站链接识别合集或收藏夹 ID');
}

function readUrl(url: string): { parsed: URL; host: string } {
  const value = url.trim();
  if (!value) throw new Error('链接不能为空');
  try {
    const parsed = new URL(value);
    return { parsed, host: parsed.hostname.toLowerCase().replace(/^www\./, '') };
  } catch {
    throw new Error('链接格式无效');
  }
}

async function obsidianRequester(request: PlaylistRequest): Promise<PlaylistResponse> {
  const { requestUrl } = await import('obsidian');
  const response = await requestUrl({ ...request, throw: false });
  return { status: response.status, text: response.text, json: response.json };
}

function parseYouTubeBootstrap(html: string) {
  const initialData =
    jsonAfter(html, 'ytInitialData', 'ytInitialData') ??
    jsonAfter(html, '"ytInitialData"', '"ytInitialData"');
  if (!initialData) throw new Error('YouTube 页面没有可识别的公开播放列表数据');
  const setting = (key: string) => html.match(new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`))?.[1];
  const context = jsonAfter(html, '"INNERTUBE_CONTEXT"', 'INNERTUBE_CONTEXT');
  return {
    initialData,
    apiKey: setting('INNERTUBE_API_KEY'),
    context,
    clientVersion:
      stringField(asRecord(asRecord(context).client), 'clientVersion') ||
      setting('INNERTUBE_CLIENT_VERSION'),
  };
}

/** Adds one video to the list, unless the list already has it. */
function addItem(
  items: PlaylistItem[],
  platform: PlaylistPlatform,
  rawId: string,
  details: Pick<PlaylistItem, 'title' | 'author' | 'duration'>,
): void {
  const identity = videoIdentity(platform, rawId);
  if (items.some((item) => item.canonicalKey === identity.canonicalKey)) return;
  items.push({
    ...identity,
    ...(platform === 'bilibili' ? { bvid: identity.videoId } : {}),
    url: identity.canonicalUrl,
    ...details,
    position: items.length,
  });
}

function appendYouTubeItems(root: unknown, items: PlaylistItem[], maxItems: number): void {
  for (const renderer of recordsAtKey(root, 'playlistVideoRenderer')) {
    if (items.length >= maxItems) return;
    const videoId = stringField(renderer, 'videoId');
    if (!videoId) continue;
    addItem(items, 'youtube', videoId, {
      title: textFromRenderer(renderer.title) || `YouTube ${videoId}`,
      author:
        textFromRenderer(renderer.shortBylineText) || textFromRenderer(renderer.longBylineText),
      duration: textFromRenderer(renderer.lengthText) || undefined,
    });
  }
}

function appendBilibiliItems(records: unknown[], items: PlaylistItem[], maxItems: number): void {
  for (const value of records) {
    if (items.length >= maxItems || !isRecord(value)) return;
    const bvid = stringField(value, 'bvid');
    if (!BVID.test(bvid)) continue;
    const seconds = numberField(value, 'duration');
    addItem(items, 'bilibili', bvid, {
      title: stringField(value, 'title') || `B站视频 ${bvid}`,
      author:
        stringField(asRecord(value.owner), 'name') || stringField(asRecord(value.author), 'name'),
      duration: seconds === undefined ? undefined : formatTimestamp(Math.max(0, seconds)),
    });
  }
}

/** The value as a whole number from 1 to `maximum`. */
function boundedInteger(value: number | undefined, fallback: number, maximum: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(maximum, Math.floor(value)));
}

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} 返回了无效 JSON`);
  }
}

function stringField(record: JsonRecord | undefined, key: string): string {
  const value = record?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

function numberField(record: JsonRecord, key: string): number | undefined {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function booleanField(record: JsonRecord, key: string): boolean | undefined {
  const value = record[key];
  return typeof value === 'boolean' ? value : undefined;
}

function textFromRenderer(value: unknown): string {
  const renderer = asRecord(value);
  return (
    stringField(renderer, 'simpleText') ||
    asArray(renderer.runs)
      .map((run) => stringField(asRecord(run), 'text'))
      .join('')
  );
}

/** Calls `visit` for every object in a JSON tree, outer ones first. */
function eachRecord(
  value: unknown,
  visit: (record: JsonRecord, parent?: JsonRecord) => void,
  parent?: JsonRecord,
): void {
  if (Array.isArray(value)) {
    for (const item of value) eachRecord(item, visit, parent);
  } else if (isRecord(value)) {
    visit(value, parent);
    for (const child of Object.values(value)) eachRecord(child, visit, value);
  }
}

function recordsAtKey(root: unknown, key: string): JsonRecord[] {
  const results: JsonRecord[] = [];
  eachRecord(root, (record) => {
    const candidate = record[key];
    if (isRecord(candidate)) results.push(candidate);
  });
  return results;
}

/** The token that asks YouTube for the next page, or '' on the last one. */
function continuationToken(root: unknown): string {
  let found = '';
  eachRecord(root, (record, parent) => {
    if (found || typeof record.token !== 'string') return;
    if ('continuationCommand' in (parent ?? record)) found = record.token;
  });
  return found;
}

/** The first JSON object after `marker` in a page's source. */
function jsonAfter(html: string, marker: string, label: string): unknown {
  const index = html.indexOf(marker);
  const start = index < 0 ? -1 : html.indexOf('{', index + marker.length);
  const text = start < 0 ? undefined : balancedJsonObject(html, start);
  return text ? parseJson(text, label) : undefined;
}

function balancedJsonObject(text: string, start: number): string | undefined {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character === '{') depth += 1;
    else if (character === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return undefined;
}
