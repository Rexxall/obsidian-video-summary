import { App, requestUrl, TAbstractFile, TFile } from 'obsidian';
import { LOCAL_FILE_FIELDS, VideoUtils } from '../utils/VideoUtils';
import { safeInlineRasterDataUrl, safeRemoteImageUrl } from '../utils/SafeExternalUrl';
import { asText, type JsonRecord } from '../utils/json';
import { youtubeCandidate } from './ArtifactStore';
import { detectPlatform, jobSourceLabel, onHost, platformLabel } from './Platform';

export interface VideoNoteEntry {
  path: string;
  basename: string;
  /** 归一化后的状态：pending / running / success / error */
  status: string;
  /** 是否已有真实摘要/转录产物；用于识别重启后残留的 running。 */
  hasGeneratedOutput?: boolean;
  link?: string;
  platform?: string;
  title?: string;
  /** 封面图（frontmatter cover / image / thumbnail），缺失时界面用占位斜纹 */
  cover?: string;
  /** 视频时长文本，例如 42:17 */
  duration?: string;
  /** Made from a local file (the local_file property). */
  localFile?: boolean;
  /** 机器可读 sidecar id；存在时可在插件内重新打开同步陪读器。 */
  artifactId?: string;
  ctime: number;
  mtime: number;
}

const BODY_SCAN_CHUNK = 60;
const REMOTE_COVER_CONCURRENCY = 2;
const REMOTE_COVER_TIMEOUT_MS = 8000;
const REMOTE_COVER_RETRY_MS = 30 * 60 * 1000;
const PLATFORM_COVER_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PLATFORM_COVER_CACHE_LIMIT = 500;
const PLATFORM_COVER_CACHE_SAVE_DELAY_MS = 1000;

/**
 * Notes without video properties, checked once for an older video note in their text. Kept in
 * the plugin folder by path and modification time, so a start-up reads only notes that are new
 * or changed since, not the whole vault.
 */
interface LegacyScanCache {
  version: 1;
  checked: Record<string, number>;
  legacy: Record<string, VideoNoteEntry>;
}

interface PlatformCoverCacheItem {
  url: string;
  updatedAt: number;
}

/**
 * 视频笔记索引。
 *
 * 旧视图每次渲染都 getMarkdownFiles() 全量遍历，frontmatter 认不出来就 vault.read() 读正文，
 * 库一大就明显卡。这里改成：启动时先用 metadataCache 做一次快速 frontmatter 扫描立即可用，
 * 正文兜底扫描分片放到空闲时做，之后靠 vault / metadataCache 事件增量维护。
 */
export class NoteIndex {
  private entries = new Map<string, VideoNoteEntry>();
  private listeners = new Set<() => void>();
  private bodyScanQueue: TFile[] = [];
  private bodyScanTimer: number | null = null;
  private bodyScanDone = false;
  /** 平台封面单独缓存，不改写用户笔记。 */
  private platformCoverCache = new Map<string, PlatformCoverCacheItem>();
  private platformCoverRetryAfter = new Map<string, number>();
  private platformCoverQueue: string[] = [];
  private activeCoverRequests = 0;
  private coverEmitTimer: number | null = null;
  private coverCacheLoaded = false;
  private coverCacheSaveTimer: number | null = null;
  /** 缓存文件读完前请求的封面，读完再决定要不要联网。 */
  private pendingCoverLinks = new Set<string>();

  private readonly scanCachePath?: string;
  private scanCache: LegacyScanCache = { version: 1, checked: {}, legacy: {} };
  private readonly scanCacheReady: Promise<void>;

  constructor(
    private readonly app: App,
    /** B站封面缓存文件，放在插件目录里，不进 data.json。 */
    private readonly coverCachePath?: string,
    /** The record id of a note that no longer carries video_artifact_id. */
    private readonly artifactFor?: (path: string) => string | undefined,
  ) {
    this.scanCachePath = coverCachePath
      ? `${coverCachePath.slice(0, coverCachePath.lastIndexOf('/'))}/legacy-scan.json`
      : undefined;
    this.scanCacheReady = this.loadScanCache();
    void this.loadPlatformCoverCache();
  }

  private async loadScanCache(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!this.scanCachePath || !(await adapter.exists(this.scanCachePath))) return;
      const data = JSON.parse(await adapter.read(this.scanCachePath)) as Partial<LegacyScanCache>;
      if (data?.version !== 1 || typeof data.checked !== 'object' || !data.checked) return;
      this.scanCache = {
        version: 1,
        checked: data.checked,
        legacy: typeof data.legacy === 'object' && data.legacy ? data.legacy : {},
      };
    } catch {
      // A broken cache only means one full scan.
    }
  }

  private async writeScanCache(): Promise<void> {
    if (!this.scanCachePath) return;
    const checked = Object.fromEntries(
      Object.entries(this.scanCache.checked).filter(([path]) => this.scanPresent.has(path)),
    );
    const legacy = Object.fromEntries(
      Object.entries(this.scanCache.legacy).filter(([path]) => checked[path]),
    );
    this.scanCache = { version: 1, checked, legacy };
    await this.writeCache(this.scanCachePath, this.scanCache, '旧笔记扫描缓存写入失败');
  }

  /** Neither cache is needed to work: a failed write only costs reading or fetching again. */
  private async writeCache(path: string, data: unknown, failure: string): Promise<void> {
    try {
      const { adapter } = this.app.vault;
      const dir = path.slice(0, path.lastIndexOf('/'));
      if (dir && !(await adapter.exists(dir))) await adapter.mkdir(dir);
      await adapter.write(path, JSON.stringify(data));
    } catch (error) {
      console.debug(`[NoteIndex] ${failure}`, error);
    }
  }

  /** The note ↔ record map changed: fill in record ids the notes themselves do not carry. */
  refreshArtifactIds(): void {
    if (!this.artifactFor) return;
    let changed = false;
    for (const entry of this.entries.values()) {
      const id = this.artifactFor(entry.path);
      if (id && entry.artifactId !== id) {
        entry.artifactId = id;
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  /** 插件卸载时把还没落盘的封面写进缓存文件。 */
  flush(): void {
    if (this.coverCacheSaveTimer === null) return;
    window.clearTimeout(this.coverCacheSaveTimer);
    this.coverCacheSaveTimer = null;
    void this.writePlatformCoverCache();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch (error) {
        console.error('[NoteIndex] listener failed', error);
      }
    });
  }

  /** 正文兜底扫描是否还在跑（界面据此显示"仍在建索引"） */
  isScanning(): boolean {
    return !this.bodyScanDone;
  }

  getAll(): VideoNoteEntry[] {
    return Array.from(this.entries.values());
  }

  get(path: string): VideoNoteEntry | undefined {
    return this.entries.get(path);
  }

  /**
   * 为当前真正显示到屏幕附近的条目补平台封面。
   * YouTube 在建索引时即可由视频 ID 推导；B站需要一次轻量元数据请求，因此走限流队列。
   */
  ensureCover(path: string): void {
    const entry = this.entries.get(path);
    if (!entry || entry.cover || !entry.link) return;

    const immediate = this.coverForUrl(entry.link);
    if (immediate) {
      entry.cover = immediate;
      this.emit();
      return;
    }
    this.ensureCoverForUrl(entry.link);
  }

  /** 供任务卡/历史详情读取已推导或已缓存的平台封面。 */
  coverForUrl(link?: string): string | undefined {
    if (!link) return undefined;
    return derivePlatformCover(link) ?? this.cachedCover(link);
  }

  private cachedCover(link: string): string | undefined {
    return this.platformCoverCache.get(remoteCoverKey(link) ?? '')?.url;
  }

  /** 任务卡没有对应笔记路径时，也可按同一套规则触发 B站封面读取。 */
  ensureCoverForUrl(link?: string): void {
    if (!link || derivePlatformCover(link)) return;
    const key = remoteCoverKey(link);
    if (!key) return;
    if (!this.coverCacheLoaded) {
      this.pendingCoverLinks.add(link);
      return;
    }
    if (this.platformCoverCache.has(key)) return;
    if ((this.platformCoverRetryAfter.get(key) ?? 0) > Date.now()) return;

    this.platformCoverRetryAfter.set(key, Date.now() + REMOTE_COVER_RETRY_MS);
    this.platformCoverQueue.push(key);
    this.pumpCoverQueue();
  }

  build() {
    this.entries.clear();
    this.bodyScanQueue = [];
    this.bodyScanDone = false;
    void this.scanCacheReady.then(() => this.buildNow());
  }

  private scanPresent = new Set<string>();

  private buildNow() {
    this.scanPresent = new Set();
    const { checked, legacy } = this.scanCache;
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (isIgnoredPath(file.path)) continue;
      const frontmatter = this.frontmatterOf(file);
      if (VideoUtils.isExplicitlyNonVideoFromFrontmatter(frontmatter)) continue;
      if (VideoUtils.isVideoNoteFromFrontmatter(frontmatter)) {
        this.entries.set(file.path, this.entryFromFrontmatter(file, frontmatter));
        continue;
      }
      this.scanPresent.add(file.path);
      if (checked[file.path] === file.stat.mtime) {
        // Checked before and unchanged since: no need to read it again.
        const known = legacy[file.path];
        if (known)
          this.entries.set(file.path, { ...known, path: file.path, basename: file.basename });
      } else {
        // New or changed since the last check: read its text when the vault is idle.
        this.bodyScanQueue.push(file);
      }
    }
    this.emit();
    this.scheduleBodyScan();
  }

  private scheduleBodyScan() {
    if (this.bodyScanTimer !== null) return;
    if (this.bodyScanQueue.length === 0) {
      const wasDone = this.bodyScanDone;
      this.bodyScanDone = true;
      this.emit();
      if (!wasDone) void this.writeScanCache();
      return;
    }
    this.bodyScanTimer = window.setTimeout(() => {
      this.bodyScanTimer = null;
      void this.runBodyScanChunk();
    }, 50);
  }

  private async runBodyScanChunk() {
    const chunk = this.bodyScanQueue.splice(0, BODY_SCAN_CHUNK);
    let changed = false;
    for (const file of chunk) {
      if (this.entries.has(file.path)) continue;
      try {
        const content = await this.app.vault.cachedRead(file);
        this.scanCache.checked[file.path] = file.stat.mtime;
        if (isLegacyVideoNote(file, content, this.frontmatterOf(file))) {
          const entry = this.entryFromContent(file, content);
          this.entries.set(file.path, entry);
          this.scanCache.legacy[file.path] = entry;
          changed = true;
        } else {
          delete this.scanCache.legacy[file.path];
        }
      } catch (error) {
        console.error(`[NoteIndex] 读取失败: ${file.path}`, error);
      }
    }
    if (changed) this.emit();
    this.scheduleBodyScan();
  }

  /**
   * metadataCache 变化后刷新单个文件。这在任何笔记打字停顿时都会触发，所以只有这条记录
   * 真的变了才通知侧栏重画。
   */
  async refreshFile(file: TFile) {
    const before = this.entries.get(file.path);
    const next = await this.entryFor(file);
    if (next) this.entries.set(file.path, next);
    else this.entries.delete(file.path);
    if (!sameEntry(before, next)) this.emit();
  }

  private async entryFor(file: TFile): Promise<VideoNoteEntry | undefined> {
    if (isIgnoredPath(file.path)) return undefined;
    const frontmatter = this.frontmatterOf(file);
    if (VideoUtils.isExplicitlyNonVideoFromFrontmatter(frontmatter)) return undefined;
    if (VideoUtils.isVideoNoteFromFrontmatter(frontmatter)) {
      return this.entryFromFrontmatter(file, frontmatter);
    }
    // Only a note already known as an older video note has its text read again; any other
    // note without video properties is not one, and reading it on every edit cost a read
    // each time typing paused.
    if (!this.entries.has(file.path)) return undefined;
    try {
      const content = await this.app.vault.cachedRead(file);
      return isLegacyVideoNote(file, content, frontmatter)
        ? this.entryFromContent(file, content)
        : undefined;
    } catch {
      return undefined;
    }
  }

  private frontmatterOf(file: TFile): JsonRecord | undefined {
    return this.app.metadataCache.getFileCache(file)?.frontmatter;
  }

  handleDelete(file: TAbstractFile) {
    if (this.entries.delete(file.path)) this.emit();
  }

  handleRename(file: TAbstractFile, oldPath: string) {
    const existing = this.entries.get(oldPath);
    this.entries.delete(oldPath);
    if (existing && file instanceof TFile) {
      this.entries.set(file.path, {
        ...existing,
        path: file.path,
        basename: file.basename,
        mtime: file.stat.mtime,
      });
    }
    this.emit();
  }

  private entryFromFrontmatter(file: TFile, frontmatter: JsonRecord | undefined): VideoNoteEntry {
    return {
      ...this.entry(
        file,
        VideoUtils.getProcessingStatusFromFrontmatter(frontmatter),
        VideoUtils.hasGeneratedOutputFromFrontmatter(frontmatter),
        readLink(frontmatter),
        COVER_FIELDS.map((field) => readString(frontmatter?.[field])).find(Boolean),
      ),
      title: typeof frontmatter?.video_title === 'string' ? frontmatter.video_title : undefined,
      duration: readString(frontmatter?.video_duration),
      localFile: LOCAL_FILE_FIELDS.some((field) => !!readString(frontmatter?.[field])),
    };
  }

  private entryFromContent(file: TFile, content: string): VideoNoteEntry {
    return this.entry(
      file,
      VideoUtils.getProcessingStatus(content),
      VideoUtils.hasGeneratedOutput(content),
      VideoUtils.extractVideoUrl(content) || undefined,
      readCoverFromContent(content),
    );
  }

  private entry(
    file: TFile,
    status: string | null,
    hasGeneratedOutput: boolean,
    link: string | undefined,
    cover: string | undefined,
  ): VideoNoteEntry {
    const normalized = VideoUtils.normalizeStatus(status || 'pending');
    return {
      path: file.path,
      basename: file.basename,
      status: normalized === 'other' ? 'pending' : normalized,
      hasGeneratedOutput,
      link,
      platform: link ? detectPlatform(link) : undefined,
      cover: this.resolveCover(cover, file) ?? this.coverForUrl(link),
      // The record this note owns, as NoteRecords decides (an older id property only when the
      // record agrees; a plain copy keeps the property but not the record).
      artifactId: this.artifactFor?.(file.path),
      ctime: file.stat.ctime,
      mtime: file.stat.mtime,
    };
  }

  /** 封面：受信平台外链或安全 raster data URL；库内图片转成 app:// 资源地址。 */
  private resolveCover(raw: string | undefined, file: TFile): string | undefined {
    if (!raw) return undefined;
    const external = normalizeRemoteCoverUrl(raw) ?? safeInlineRasterDataUrl(raw);
    if (external) return external;

    const linkpath = raw
      .replace(/^!?\[\[/, '')
      .replace(/\]\]$/, '')
      .split('|')[0]
      .trim();
    if (!linkpath) return undefined;
    const target = this.app.metadataCache.getFirstLinkpathDest(linkpath, file.path);
    try {
      return target ? this.app.vault.getResourcePath(target) : undefined;
    } catch {
      return undefined;
    }
  }

  private pumpCoverQueue(): void {
    while (this.activeCoverRequests < REMOTE_COVER_CONCURRENCY) {
      const key = this.platformCoverQueue.shift();
      if (!key) return;
      this.activeCoverRequests += 1;
      void this.loadRemoteCover(key);
    }
  }

  private async loadRemoteCover(key: string): Promise<void> {
    try {
      const cover = await fetchBilibiliCover(key);
      if (!cover) return;

      this.platformCoverCache.set(key, { url: cover, updatedAt: Date.now() });
      this.platformCoverRetryAfter.delete(key);
      this.persistPlatformCoverCache();
      const changed = this.applyPlatformCovers();
      if (changed || this.listeners.size > 0) this.scheduleCoverEmit();
    } catch (error) {
      // 封面只是增强信息：平台限流或视频失效时安静退回本地占位，不影响笔记索引。
      console.debug('[NoteIndex] 平台封面读取失败', error);
    } finally {
      this.activeCoverRequests -= 1;
      this.pumpCoverQueue();
    }
  }

  /** 合并同一批返回的封面，避免两张图同时到达时连续重画整个面板。 */
  private scheduleCoverEmit(): void {
    if (this.coverEmitTimer !== null) return;
    this.coverEmitTimer = window.setTimeout(() => {
      this.coverEmitTimer = null;
      this.emit();
    }, 80);
  }

  /** 给还没封面的条目填上已缓存的平台封面，返回是否有变化。 */
  private applyPlatformCovers(): boolean {
    let changed = false;
    for (const entry of this.entries.values()) {
      if (entry.cover || !entry.link) continue;
      const cover = this.cachedCover(entry.link);
      if (cover) {
        entry.cover = cover;
        changed = true;
      }
    }
    return changed;
  }

  private async loadPlatformCoverCache(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!this.coverCachePath || !(await adapter.exists(this.coverCachePath))) return;
      const items = JSON.parse(await adapter.read(this.coverCachePath)) as unknown;
      if (!Array.isArray(items)) return;
      const cutoff = Date.now() - PLATFORM_COVER_CACHE_TTL_MS;
      for (const row of items.slice(0, PLATFORM_COVER_CACHE_LIMIT)) {
        if (!Array.isArray(row) || row.length < 2) continue;
        const [key, item] = row as [unknown, Partial<PlatformCoverCacheItem>];
        if (
          typeof key !== 'string' ||
          !key.startsWith('bilibili:') ||
          typeof item?.url !== 'string' ||
          typeof item?.updatedAt !== 'number' ||
          item.updatedAt < cutoff
        ) {
          continue;
        }
        const url = normalizeBilibiliCoverUrl(item.url);
        if (url) this.platformCoverCache.set(key, { url, updatedAt: item.updatedAt });
      }
    } catch {
      // 缓存损坏时忽略；下一次成功读取会覆盖它。
    } finally {
      this.coverCacheLoaded = true;
      if (this.applyPlatformCovers()) this.scheduleCoverEmit();
      const pending = Array.from(this.pendingCoverLinks);
      this.pendingCoverLinks.clear();
      for (const link of pending) this.ensureCoverForUrl(link);
    }
  }

  /** 封面常常一批批到，合并成一次写盘。 */
  private persistPlatformCoverCache(): void {
    if (!this.coverCachePath || this.coverCacheSaveTimer !== null) return;
    this.coverCacheSaveTimer = window.setTimeout(() => {
      this.coverCacheSaveTimer = null;
      void this.writePlatformCoverCache();
    }, PLATFORM_COVER_CACHE_SAVE_DELAY_MS);
  }

  /** 写不进去时退化为会话缓存，不影响封面显示。 */
  private async writePlatformCoverCache(): Promise<void> {
    if (!this.coverCachePath) return;
    const items = [...this.platformCoverCache]
      .sort((left, right) => right[1].updatedAt - left[1].updatedAt)
      .slice(0, PLATFORM_COVER_CACHE_LIMIT);
    await this.writeCache(this.coverCachePath, items, '封面缓存写入失败');
  }
}

/** 封面允许几种常见字段名，外链和库内图片都收，解析在 NoteIndex.resolveCover */
const COVER_FIELDS = [
  'video_cover',
  'thumbnail_url',
  'thumbnailUrl',
  'thumbnail',
  'cover',
  'image',
];

function readString(value: unknown): string | undefined {
  return asText(value)?.trim() || undefined;
}

function readLink(frontmatter: JsonRecord | undefined): string | undefined {
  return ['link', 'video_url', 'audio_source', 'source_url', 'url']
    .flatMap((field) => frontmatter?.[field])
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .find((value) => VideoUtils.isValidVideoUrl(value));
}

/**
 * 旧笔记仍允许靠正文中的单个视频链接进入索引，但 README / MOC / 索引页以及
 * 含多个不同视频的聚合页不再混入。已有视频 frontmatter/插件标记者走上面的快速路径。
 */
function isLegacyVideoNote(file: TFile, content: string, frontmatter?: JsonRecord): boolean {
  if (!VideoUtils.isVideoNote(content) || isIndexLikeFile(file)) return false;
  const videoUrls = VideoUtils.extractVideoUrls(content);
  if (videoUrls.length > 1) return false;
  if (VideoUtils.hasDirectVideoEvidence(content)) return true;
  if (videoUrls.length === 1 && detectPlatform(videoUrls[0]) === 'xiaohongshu') return false;
  return (
    VideoUtils.hasLegacyMediaInputFromFrontmatter(frontmatter) ||
    /video|youtube|b站|视频|影片|录像|录屏|时间轴/i.test(file.basename)
  );
}

function isIndexLikeFile(file: TFile): boolean {
  return /(?:^|[\s_.-])(?:readme|index|moc|目录|索引|导航)(?:$|[\s_.-])|^map of contents?$/i.test(
    file.basename.trim(),
  );
}

function isIgnoredPath(path: string): boolean {
  return /(?:^|\/)(?:node_modules|vendor)(?:\/|$)/i.test(path);
}

function readCoverFromContent(content: string): string | undefined {
  const wikiEmbed = content.match(/!\[\[([^\]|]+\.(?:png|jpe?g|webp|gif|avif))(?:\|[^\]]*)?\]\]/i);
  if (wikiEmbed?.[1]) return wikiEmbed[1].trim();

  const markdownImage = content.match(
    /!\[[^\]]*\]\((https?:\/\/[^)\s]+|[^)\s]+\.(?:png|jpe?g|webp|gif|avif))\)/i,
  );
  return markdownImage?.[1]?.trim();
}

/** 无需 API key 的 YouTube 封面；链接无明确视频 ID 时不猜测。 */
function derivePlatformCover(link: string): string | undefined {
  const url = httpUrl(link);
  const youtubeId = (url && youtubeCandidate(url)) ?? '';
  return /^[A-Za-z0-9_-]{11}$/.test(youtubeId)
    ? `https://i.ytimg.com/vi/${youtubeId}/mqdefault.jpg`
    : undefined;
}

/** 只有明确指向单个 B站视频的链接才允许进入远程封面队列。 */
export function canLoadRemoteCover(url?: string): boolean {
  return !!url && remoteCoverKey(url) !== undefined;
}

function httpUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url : undefined;
  } catch {
    return undefined;
  }
}

/** `bilibili:bvid:<id>` or `bilibili:aid:<id>`, for a link to one Bilibili video. */
function remoteCoverKey(link: string): string | undefined {
  const url = httpUrl(link);
  if (!url || !onHost(url.hostname, 'bilibili.com')) return undefined;
  const queryBvid = url.searchParams.get('bvid') ?? '';
  const id = /^BV[0-9A-Za-z]{10}$/i.test(queryBvid)
    ? queryBvid
    : url.pathname.match(/\/video\/(BV[0-9A-Za-z]{10}|av\d+)(?:$|\/)/i)?.[1];
  if (!id) return undefined;
  return /^BV/i.test(id) ? `bilibili:bvid:BV${id.slice(2)}` : `bilibili:aid:${id.slice(2)}`;
}

async function fetchBilibiliCover(key: string): Promise<string | undefined> {
  const [, type, id] = key.split(':');
  const response = await withTimeout(
    requestUrl({
      url: `https://api.bilibili.com/x/web-interface/view?${type}=${id}`,
      headers: {
        Accept: 'application/json',
        Referer: 'https://www.bilibili.com/',
      },
      throw: false,
    }),
    REMOTE_COVER_TIMEOUT_MS,
  );
  if (response.status < 200 || response.status >= 300) return undefined;
  const payload = response.json as { code?: number; data?: { pic?: unknown } } | undefined;
  const cover = payload?.code === 0 ? payload.data?.pic : undefined;
  return typeof cover === 'string' ? normalizeBilibiliCoverUrl(cover) : undefined;
}

export function normalizeRemoteCoverUrl(value: string): string | undefined {
  return safeRemoteImageUrl(value.trim().replace(/^(?:http:)?\/\//i, 'https://'));
}

function normalizeBilibiliCoverUrl(value: string): string | undefined {
  const normalized = normalizeRemoteCoverUrl(value);
  if (!normalized) return undefined;
  const { hostname } = new URL(normalized);
  return onHost(hostname, 'hdslb.com') || onHost(hostname, 'biliimg.com') ? normalized : undefined;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer = 0;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => reject(new Error('平台封面请求超时')), timeoutMs);
  });
  try {
    return await Promise.race([promise, expired]);
  } finally {
    window.clearTimeout(timer);
  }
}

export { detectPlatform, jobSourceLabel, platformLabel };

function sameEntry(a: VideoNoteEntry | undefined, b: VideoNoteEntry | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  // mtime moves on every keystroke pause in that note; the list's "edited x ago" can wait for
  // the next redraw rather than redraw the whole library while someone types.
  return JSON.stringify({ ...a, mtime: 0 }) === JSON.stringify({ ...b, mtime: 0 });
}
