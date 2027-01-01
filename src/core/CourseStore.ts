import type { DataAdapter } from 'obsidian';
import { isRecord } from '../utils/json';
import type {
  PlaylistInfo,
  PlaylistPlatform,
  PlaylistSourceType,
} from '../utils/PlaylistProcessor';
import { stableHash } from './KnowledgeModel';
import { clone, type SidecarAdapter, SidecarFiles } from './SidecarFiles';

export const COURSE_MANIFEST_SCHEMA_VERSION = 1;

/** From least to most advanced. */
const PROGRESS_STATUSES = ['pending', 'error', 'queued', 'processing', 'complete'] as const;

export type CourseProgressStatus = (typeof PROGRESS_STATUSES)[number];

interface CourseItemProgress {
  status: CourseProgressStatus;
  percent: number;
  note_path?: string;
  artifact_id?: string;
  updated_at: string;
}

export interface CourseManifestItem {
  item_id: string;
  platform: PlaylistPlatform;
  video_id: string;
  canonical_key: string;
  canonical_url: string;
  title: string;
  author: string;
  duration?: string;
  original_position: number;
  recommended_position: number;
  prerequisites: string[];
  progress: CourseItemProgress;
  duplicate_of?: string;
  missing_concepts: string[];
  removed_from_source: boolean;
}

export interface CourseDuplicate {
  canonical_key: string;
  kept_position: number;
  duplicate_positions: number[];
}

export interface CourseManifest {
  schema_version: typeof COURSE_MANIFEST_SCHEMA_VERSION;
  course_id: string;
  source: {
    platform: PlaylistPlatform;
    source_type: PlaylistSourceType;
    source_id: string;
    canonical_url: string;
    original_url: string;
  };
  title: string;
  description?: string;
  created_at: string;
  updated_at: string;
  import_count: number;
  index_note_path?: string;
  original_order: string[];
  recommended_order: string[];
  prerequisite_dependencies: Record<string, string[]>;
  progress: Record<CourseProgressStatus | 'removed', number>;
  duplicates: CourseDuplicate[];
  missing_concepts: string[];
  items: CourseManifestItem[];
}

export type CourseStoreAdapter = SidecarAdapter & Pick<DataAdapter, 'list'>;

export class CourseStore {
  private readonly files: SidecarFiles;
  private readonly now: () => Date;

  constructor(
    private readonly adapter: CourseStoreAdapter,
    root: string,
    options: { now?: () => Date } = {},
  ) {
    this.files = new SidecarFiles(adapter, root);
    this.now = options.now ?? (() => new Date());
  }

  async save(manifest: CourseManifest): Promise<CourseManifest> {
    validateCourseManifest(manifest);
    const candidate = clone(manifest);
    return this.files.withLock(candidate.course_id, async () => {
      const stored = await this.load(candidate.course_id);
      return this.write(stored ? mergeCourseSave(candidate, stored) : candidate);
    });
  }

  async load(courseId: string): Promise<CourseManifest | null> {
    const path = this.pathFor(courseId);
    return (await this.adapter.exists(path)) ? this.read(path) : null;
  }

  /**
   * Read-modify-write one course while holding the same course lock. Callers
   * updating different lessons concurrently cannot overwrite each other's
   * progress with stale manifest snapshots.
   */
  async update(
    courseId: string,
    transform: (manifest: CourseManifest) => CourseManifest | void | Promise<CourseManifest | void>,
  ): Promise<CourseManifest | null> {
    assertCourseId(courseId);
    return this.files.withLock(courseId, async () => {
      const draft = await this.load(courseId);
      if (!draft) return null;
      const changed = (await transform(draft)) || draft;
      validateCourseManifest(changed);
      return this.write(changed);
    });
  }

  async loadForPlaylist(playlist: PlaylistInfo): Promise<CourseManifest | null> {
    return this.load(stableCourseId(playlist));
  }

  async list(): Promise<CourseManifest[]> {
    const { root } = this.files;
    if (!(await this.adapter.exists(root))) return [];
    const { files } = await this.adapter.list(root);
    const manifests: CourseManifest[] = [];
    for (const path of files.filter((file) => file.endsWith('.json')).sort()) {
      try {
        manifests.push(await this.read(path));
      } catch (error) {
        console.warn('[CourseStore] skipped invalid manifest', path, error);
      }
    }
    return manifests;
  }

  private pathFor(courseId: string): string {
    assertCourseId(courseId);
    return `${this.files.root}/${courseId}.json`;
  }

  private async read(path: string): Promise<CourseManifest> {
    const text = await this.adapter.read(path);
    let manifest: unknown;
    try {
      manifest = JSON.parse(text);
    } catch {
      throw new Error(`Invalid course manifest JSON: ${path}`);
    }
    validateCourseManifest(manifest);
    return manifest;
  }

  private async write(manifest: CourseManifest): Promise<CourseManifest> {
    const saved = clone(manifest);
    saved.updated_at = this.now().toISOString();
    saved.progress = summarizeCourseProgress(saved.items);
    await this.files.write(this.pathFor(saved.course_id), saved);
    return saved;
  }
}

export function stableCourseId(
  playlist: Pick<PlaylistInfo, 'platform' | 'sourceType' | 'sourceId'>,
) {
  // Platform/type are enums; remote playlist ids are opaque and may be
  // case-sensitive (notably YouTube), so never case-fold the source id.
  const identity = `${playlist.platform.toLowerCase()}:${playlist.sourceType.toLowerCase()}:${playlist.sourceId.trim()}`;
  return `course-${stableHash(identity)}${secondHash(identity)}`;
}

export function emptyCourseProgress(updatedAt: string): CourseItemProgress {
  return { status: 'pending', percent: 0, updated_at: updatedAt };
}

export function summarizeCourseProgress(items: CourseManifestItem[]): CourseManifest['progress'] {
  const summary = { pending: 0, queued: 0, processing: 0, complete: 0, error: 0, removed: 0 };
  for (const item of items) {
    summary[item.removed_from_source ? 'removed' : item.progress.status] += 1;
  }
  return summary;
}

function validateCourseManifest(value: unknown): asserts value is CourseManifest {
  if (!isRecord(value)) throw new Error('Course manifest must be an object');
  if (value.schema_version !== COURSE_MANIFEST_SCHEMA_VERSION) {
    throw new Error(`Unsupported course schema: ${String(value.schema_version)}`);
  }
  assertCourseId(value.course_id);
  if (!isRecord(value.source)) throw new Error('Course manifest source is required');
  if (!Array.isArray(value.items)) throw new Error('Course manifest items must be an array');
  const keys = new Set<string>();
  for (const item of value.items) {
    if (!isRecord(item)) throw new Error('Course item must be an object');
    const key = requiredString(item, 'canonical_key');
    if (keys.has(key)) throw new Error(`Duplicate course item: ${key}`);
    keys.add(key);
    requiredString(item, 'item_id');
    requiredString(item, 'canonical_url');
    requiredString(item, 'title');
    if (!isRecord(item.progress)) throw new Error(`Course item ${key} progress is required`);
    const status = requiredString(item.progress, 'status');
    if (!PROGRESS_STATUSES.some((known) => known === status)) {
      throw new Error(`Course item ${key} has invalid progress status`);
    }
  }
}

/**
 * A playlist preview can remain open while a lesson finishes in another view.
 * Saving that old preview must not roll a newer per-item progress record back.
 */
function mergeCourseSave(incoming: CourseManifest, stored: CourseManifest): CourseManifest {
  if (incoming.course_id !== stored.course_id) return incoming;
  const incomingIsOlder =
    incoming.import_count < stored.import_count ||
    (incoming.import_count === stored.import_count &&
      (Date.parse(incoming.updated_at) || 0) < (Date.parse(stored.updated_at) || 0));
  // An older long-lived playlist preview must not delete lessons or reorder a
  // newer imported structure. Newer imports remain authoritative for
  // structure, while per-item progress is merged independently below.
  const merged = incomingIsOlder ? stored : incoming;
  const other = incomingIsOlder ? incoming : stored;
  const otherByKey = new Map(other.items.map((item) => [item.canonical_key, item]));
  for (const item of merged.items) {
    const current = otherByKey.get(item.canonical_key);
    if (!current) continue;
    const itemTime = Date.parse(item.progress.updated_at);
    const currentTime = Date.parse(current.progress.updated_at);
    const tiedButMoreAdvanced =
      currentTime === itemTime &&
      PROGRESS_STATUSES.indexOf(current.progress.status) >
        PROGRESS_STATUSES.indexOf(item.progress.status);
    if ((currentTime || 0) > (itemTime || 0) || tiedButMoreAdvanced) {
      item.progress = current.progress;
    }
  }
  merged.index_note_path ||= incoming.index_note_path || stored.index_note_path;
  return merged;
}

function assertCourseId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^course-[a-z0-9]{16}$/.test(value)) {
    throw new Error(`Invalid course id: ${String(value)}`);
  }
}

/** With stableHash, a 64-bit-looking id without Node-only crypto in the Obsidian renderer. */
function secondHash(value: string): string {
  let hash = 0x9e3779b9;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index) + index;
    hash = Math.imul(hash, 0x85ebca6b);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function requiredString(value: Record<string, unknown>, key: string): string {
  const result = value[key];
  if (typeof result !== 'string' || !result.trim()) {
    throw new Error(`Course manifest ${key} is required`);
  }
  return result;
}
