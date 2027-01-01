import type { DataAdapter } from 'obsidian';
import { onHost } from './Platform';
import { isCopyArtifactId } from './RecordOwnership';
import type {
  RelatedNoteSuggestion,
  UserHighlight,
  VideoKnowledgeArtifact,
  VideoSegment,
} from '../types';
import { errorMessage } from '../utils/errors';
import { asArray, asRecord, isRecord } from '../utils/json';
import type { JsonRecord } from '../utils/json';

/**
 * Machine-readable knowledge artifacts live beside the plugin's other sidecars,
 * never in data.json. Callers should pass the plugin data directory as rootPath,
 * for example `${plugin.manifest.dir}/data/knowledge-artifacts`.
 */
export const VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION = 3;

const ARTIFACT_FILE_SUFFIX = '.json';
const SAFE_ARTIFACT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$/;
const HASH_VALUE = /^[a-f0-9]{8,128}$/;
const TIMING_QUALITY = new Set<unknown>(['exact', 'aligned', 'estimated', 'none']);
const NOTE_RELATIONS = new Set(['supplements', 'repeats', 'conflicts', 'updates', 'related']);
const ARRAY_FIELDS = [
  'segments',
  'claims',
  'visual_evidence',
  'related_notes',
  'highlights',
  'course_ids',
];

export type ArtifactStoreAdapter = Pick<
  DataAdapter,
  'exists' | 'list' | 'read' | 'write' | 'mkdir' | 'remove' | 'rename'
> & {
  /**
   * Obsidian's current adapter exposes process() as an atomic read-modify-write.
   * It is optional here so older adapters and pure tests can use rename fallback.
   */
  process?: DataAdapter['process'];
};

export interface ArtifactStoreOptions {
  /** Migrate and rewrite old sidecars when they are read. Defaults to true. */
  migrateOnLoad?: boolean;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
  /** Told about every artifact once it is saved, e.g. to keep the note ↔ artifact map current. */
  onSaved?: (artifact: VideoKnowledgeArtifact) => void;
}

/** A replacement list, or a function that makes it from the current one. */
type Updater<T> = readonly T[] | ((current: readonly T[]) => readonly T[]);

interface ArtifactMigrationResult {
  artifact: VideoKnowledgeArtifact;
  migratedFrom?: number;
  changed: boolean;
}

interface ArtifactValidationIssue {
  path: string;
  message: string;
}

export class ArtifactValidationError extends Error {
  constructor(readonly issues: ArtifactValidationIssue[]) {
    super(
      `Video knowledge artifact validation failed: ${issues
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join('; ')}`,
    );
    this.name = 'ArtifactValidationError';
  }
}

function invalid(path: string, message: string): ArtifactValidationError {
  return new ArtifactValidationError([{ path, message }]);
}

export class ArtifactNotFoundError extends Error {
  constructor(artifactId: string) {
    super(`Video knowledge artifact not found: ${artifactId}`);
    this.name = 'ArtifactNotFoundError';
  }
}

/**
 * Versioned, local sidecar store for rich video knowledge.
 *
 * The store is content-addressed by a stable source hash. Saving the same
 * YouTube/Bilibili video through equivalent URL shapes resolves to the same
 * artifact id. Existing artifacts are updated atomically with adapter.process;
 * new files use a same-directory temporary file followed by rename.
 */
export class ArtifactStore {
  private readonly rootPath: string;
  private readonly migrateOnLoad: boolean;
  private readonly now: () => Date;
  private readonly onSaved?: (artifact: VideoKnowledgeArtifact) => void;
  private readonly locks = new Map<string, Promise<unknown>>();
  private tempSequence = 0;

  constructor(
    private readonly adapter: ArtifactStoreAdapter,
    rootPath: string,
    options: ArtifactStoreOptions = {},
  ) {
    this.rootPath = normalizeAdapterPath(rootPath);
    if (!this.rootPath) {
      throw new Error('ArtifactStore rootPath must not be empty');
    }
    this.migrateOnLoad = options.migrateOnLoad !== false;
    this.now = options.now || (() => new Date());
    this.onSaved = options.onSaved;
  }

  /**
   * Save an artifact after canonicalizing its source identity, hashes and id.
   * The input object is never mutated.
   */
  async save(input: VideoKnowledgeArtifact): Promise<VideoKnowledgeArtifact> {
    const saved = await this.saveOnce(input);
    try {
      this.onSaved?.(cloneJson(saved));
    } catch (error) {
      console.warn('[ArtifactStore] onSaved listener failed', error);
    }
    return saved;
  }

  private async saveOnce(input: VideoKnowledgeArtifact): Promise<VideoKnowledgeArtifact> {
    const now = this.now();
    const { artifact } = await migrateVideoKnowledgeArtifact(cloneJson(input), now);
    artifact.updated_at = now.toISOString();
    validateVideoKnowledgeArtifact(artifact);
    const path = this.pathFor(artifact.artifact_id);
    return this.withLock(path, async () => {
      await this.ensureRoot();
      if (await this.adapter.exists(path)) {
        return this.modify(
          path,
          `save did not produce a result: ${artifact.artifact_id}`,
          (current) => mergeLatestUserOwnedState(artifact, current),
        );
      }
      await this.atomicWrite(path, serializeArtifact(artifact));
      return cloneJson(artifact);
    });
  }

  /**
   * Load one artifact. Old schemas are migrated and, by default, rewritten to
   * the canonical current id only after the new sidecar has been saved safely.
   */
  async load(artifactId: string): Promise<VideoKnowledgeArtifact> {
    const path = this.pathFor(artifactId);
    await this.assertExists(path, artifactId);
    return this.withLock(path, async () => cloneJson(await this.loadUnlocked(path)));
  }

  /**
   * List valid artifacts, most recently updated first. Temporary files and
   * unrelated JSON files are ignored. By default corrupt entries are skipped with a
   * warning, and named to `onUnreadable`, so one broken sidecar does not hide the rest
   * of the library. Strict mode fails on the first error.
   */
  async list(
    options: {
      strict?: boolean;
      onUnreadable?: (artifactId: string, error: unknown) => void;
    } = {},
  ): Promise<VideoKnowledgeArtifact[]> {
    if (!(await this.adapter.exists(this.rootPath))) return [];
    const prefix = `${this.rootPath}/`;
    const artifactIds = (await this.adapter.list(this.rootPath)).files
      .filter((path) => path.startsWith(prefix) && path.endsWith(ARTIFACT_FILE_SUFFIX))
      .map((path) => path.slice(prefix.length, -ARTIFACT_FILE_SUFFIX.length))
      .filter((id) => SAFE_ARTIFACT_ID.test(id))
      .sort();
    const artifacts: VideoKnowledgeArtifact[] = [];

    for (const artifactId of artifactIds) {
      try {
        artifacts.push(await this.load(artifactId));
      } catch (error) {
        if (options.strict) throw error;
        options.onUnreadable?.(artifactId, error);
        console.warn(`[ArtifactStore] 跳过损坏的工件 ${artifactId}`, error);
      }
    }

    return artifacts.sort((left, right) => {
      const byTime = Date.parse(right.updated_at) - Date.parse(left.updated_at);
      return byTime || left.artifact_id.localeCompare(right.artifact_id);
    });
  }

  /**
   * Atomically replace or transform user highlights while preserving every
   * other field written by a newer processor. Highlight ids and segment
   * references are validated before the write commits.
   */
  updateHighlights(
    artifactId: string,
    updater: Updater<UserHighlight>,
  ): Promise<VideoKnowledgeArtifact> {
    return this.update(artifactId, 'highlight', ({ highlights }) => ({
      highlights: normalizeHighlights(applyUpdater(updater, highlights)),
    }));
  }

  /**
   * Atomically replace or transform reviewed cross-video relations.
   *
   * Search and relationship engines only produce suggestions. They must never
   * call this method until the user has explicitly confirmed a suggestion.
   * The atomic read-modify-write preserves highlights and any fields written by
   * a newer processor while the review UI is open.
   */
  updateRelatedNotes(
    artifactId: string,
    updater: Updater<RelatedNoteSuggestion>,
  ): Promise<VideoKnowledgeArtifact> {
    return this.update(artifactId, 'relation', ({ related_notes }) => ({
      related_notes: normalizeRelatedNotes(applyUpdater(updater, related_notes)),
    }));
  }

  /**
   * Compute the canonical source hash used by artifact ids. The hash describes
   * source identity, not the generated summary, so it survives reprocessing.
   */
  static sourceHash(source: VideoKnowledgeArtifact['source']): Promise<string> {
    return stableSourceHash(source);
  }

  static artifactId(sourceHash: string): string {
    return stableArtifactId(sourceHash);
  }

  private async update(
    artifactId: string,
    what: string,
    change: (current: VideoKnowledgeArtifact) => Partial<VideoKnowledgeArtifact>,
  ): Promise<VideoKnowledgeArtifact> {
    const path = this.pathFor(artifactId);
    return this.withLock(path, async () => {
      await this.assertExists(path, artifactId);
      // Bring legacy data to v3 before entering the synchronous process callback.
      const loaded = await this.loadUnlocked(path);
      if (this.pathFor(loaded.artifact_id) !== path) {
        return this.update(loaded.artifact_id, what, change);
      }
      return this.modify(
        path,
        `${what} update did not produce a result: ${artifactId}`,
        (current) => ({ ...current, ...change(current), updated_at: this.now().toISOString() }),
      );
    });
  }

  /** Rewrites an existing sidecar from what is in it at that moment. */
  private async modify(
    path: string,
    failure: string,
    change: (current: VideoKnowledgeArtifact) => VideoKnowledgeArtifact,
  ): Promise<VideoKnowledgeArtifact> {
    let changed: VideoKnowledgeArtifact | undefined;
    const apply = (currentText: string): string => {
      const current = parseJson(currentText);
      validateVideoKnowledgeArtifact(current);
      changed = change(current);
      validateVideoKnowledgeArtifact(changed);
      return serializeArtifact(changed);
    };
    if (this.adapter.process) {
      await this.adapter.process(path, apply);
    } else {
      await this.atomicWrite(path, apply(await this.adapter.read(path)));
    }
    if (!changed) throw new Error(`Artifact ${failure}`);
    return cloneJson(changed);
  }

  private async loadUnlocked(path: string): Promise<VideoKnowledgeArtifact> {
    const raw = parseJson(await this.adapter.read(path));
    const { artifact, changed } = await migrateVideoKnowledgeArtifact(raw, this.now());
    validateVideoKnowledgeArtifact(artifact);
    if (!this.migrateOnLoad || !changed) return artifact;

    const targetPath = this.pathFor(artifact.artifact_id);
    await this.atomicWrite(targetPath, serializeArtifact(artifact));
    if (targetPath !== path) await this.removeIfExists(path);
    return artifact;
  }

  private async assertExists(path: string, artifactId: string): Promise<void> {
    if (!(await this.adapter.exists(path))) throw new ArtifactNotFoundError(artifactId);
  }

  private pathFor(artifactId: string): string {
    if (!SAFE_ARTIFACT_ID.test(artifactId)) {
      throw invalid('$.artifact_id', 'contains unsupported characters or has an invalid length');
    }
    return `${this.rootPath}/${artifactId}${ARTIFACT_FILE_SUFFIX}`;
  }

  private async ensureRoot(): Promise<void> {
    let current = '';
    for (const part of this.rootPath.split('/')) {
      current = current ? `${current}/${part}` : part;
      if (await this.adapter.exists(current)) continue;
      try {
        await this.adapter.mkdir(current);
      } catch (error) {
        if (!(await this.adapter.exists(current))) throw error;
      }
    }
  }

  private async atomicWrite(path: string, data: string): Promise<void> {
    if (await this.adapter.exists(path)) return this.replace(path, data);

    const tempPath = this.tempPath(path);
    try {
      await this.adapter.write(tempPath, data);
      await this.adapter.rename(tempPath, path);
    } catch (error) {
      await this.removeIfExists(tempPath);
      // Another writer may have won between exists() and rename().
      if (!(await this.adapter.exists(path))) throw error;
      await this.replace(path, data);
    }
  }

  private async replace(path: string, data: string): Promise<void> {
    if (this.adapter.process) {
      await this.adapter.process(path, () => data);
      return;
    }
    const tempPath = this.tempPath(path);
    const backupPath = `${path}.bak`;
    await this.removeIfExists(tempPath);
    await this.removeIfExists(backupPath);
    await this.adapter.write(tempPath, data);

    let backedUp = false;
    try {
      if (await this.adapter.exists(path)) {
        await this.adapter.rename(path, backupPath);
        backedUp = true;
      }
      await this.adapter.rename(tempPath, path);
      if (backedUp) await this.removeIfExists(backupPath);
    } catch (error) {
      await this.removeIfExists(tempPath);
      if (
        backedUp &&
        !(await this.adapter.exists(path)) &&
        (await this.adapter.exists(backupPath))
      ) {
        await this.adapter.rename(backupPath, path);
      }
      throw error;
    }
  }

  private tempPath(path: string): string {
    this.tempSequence += 1;
    return `${path}.tmp-${Date.now().toString(36)}-${this.tempSequence.toString(36)}`;
  }

  private async removeIfExists(path: string): Promise<void> {
    if (await this.adapter.exists(path)) await this.adapter.remove(path);
  }

  private async withLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) || Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    this.locks.set(key, current);
    try {
      return await current;
    } finally {
      if (this.locks.get(key) === current) this.locks.delete(key);
    }
  }
}

export async function stableSourceHash(source: VideoKnowledgeArtifact['source']): Promise<string> {
  const existing = readHash(source.source_hash);
  const identity = canonicalSourceIdentity(source);
  // A note path is a locator, not immutable content identity. Once a note-only
  // artifact has a valid source hash, retain it across ordinary Vault renames.
  if (existing && (!identity || identity.startsWith('note:'))) return existing;
  if (!identity) {
    throw invalid('$.source', 'requires url, local_file, note_path, or an existing source_hash');
  }
  return sha256Hex(identity);
}

export function stableArtifactId(sourceHash: string): string {
  const normalized = readHash(sourceHash);
  if (!normalized) throw invalid('$.source.source_hash', 'must be a lowercase hexadecimal hash');
  return `vka-${normalized.slice(0, 32)}`;
}

export function canonicalSourceIdentity(
  source: Partial<VideoKnowledgeArtifact['source']> | null | undefined,
): string {
  if (!source) return '';
  const url = trimmedText(source.url);
  if (url) return canonicalUrlIdentity(url);
  const localFile = normalizeLocalPath(source.local_file);
  if (localFile) return `local:${localFile}`;
  const transcriptHash = readHash(source.transcript_hash);
  if (transcriptHash) return `transcript:${transcriptHash}`;
  const notePath = normalizeLocalPath(source.note_path);
  return notePath && `note:${notePath}`;
}

export async function sha256Hex(value: string): Promise<string> {
  const subtle = typeof crypto === 'undefined' ? undefined : crypto.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SHA-256 is unavailable in this Obsidian runtime');
  }
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** Where each field of a v1 record may be; the first name with a value wins. */
const V1_FIELD_NAMES: Record<string, string[]> = {
  artifact_id: ['artifact_id', 'id'],
  transcript: ['transcript', 'video_transcript'],
  segments: ['segments', 'video_segments', 'transcript_segments'],
  claims: ['claims', 'evidence_claims'],
  visual_evidence: ['visual_evidence', 'visual_observations', 'keyframes'],
  provenance: ['provenance', 'artifact'],
};

/**
 * Accept v1/v2 legacy shapes plus current v3, then return one canonical v3
 * artifact. Unknown future schemas fail closed instead of being overwritten.
 */
export async function migrateVideoKnowledgeArtifact(
  raw: unknown,
  now = new Date(),
): Promise<ArtifactMigrationResult> {
  if (!isRecord(raw)) throw invalid('$', 'must be an object');

  const declaredVersion = Math.floor(Number(raw.schema_version));
  const version = declaredVersion >= 1 && declaredVersion < Infinity ? declaredVersion : 1;
  if (version > VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION) {
    throw invalid('$.schema_version', `unsupported future schema ${version}`);
  }

  const working: JsonRecord = { ...raw };
  if (version === 1) {
    for (const [field, names] of Object.entries(V1_FIELD_NAMES)) {
      working[field] = names.map((name) => raw[name]).find(Boolean);
    }
    working.source_url = raw.source_url || raw.video_url || raw.link;
    delete working.transcript_hash;
  }

  const sourceRaw: JsonRecord = isRecord(working.source)
    ? working.source
    : {
        url: working.source_url,
        local_file: working.local_file,
        note_path: working.note_path,
        transcript_hash: working.transcript_hash,
        source_hash: working.source_hash,
      };
  const provenanceRaw =
    version === VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION && !isRecord(working.provenance)
      ? asRecord(working.artifact)
      : asRecord(working.provenance);
  const transcript = readOptionalString(working.transcript);
  const notePath = readOptionalString(sourceRaw.note_path);
  const locators = {
    url: readOptionalString(sourceRaw.url),
    local_file: readOptionalString(sourceRaw.local_file),
    note_path: notePath,
  };
  const transcriptHash = transcript
    ? await sha256Hex(normalizeTranscriptForHash(transcript))
    : readOptionalString(sourceRaw.transcript_hash) ||
      readOptionalString(provenanceRaw.transcript_hash);
  const source = {
    ...locators,
    note_created: notePath ? finiteNumber(sourceRaw.note_created) : undefined,
    // Only a record without a note can be marked as left behind by a deleted note.
    note_removed_at: notePath ? undefined : validIso(sourceRaw.note_removed_at),
    transcript_hash: transcriptHash,
    source_hash: await stableSourceHash({
      ...locators,
      transcript_hash: transcriptHash,
      source_hash: readString(sourceRaw.source_hash),
    }),
  };
  // A record's id comes from its video. A copy of the same video keeps the id made for it from
  // that one (see RecordOwnership), so it stays a separate record.
  const videoId = stableArtifactId(source.source_hash);
  const declaredId = readString(working.artifact_id);
  const artifactId = isCopyArtifactId(declaredId, videoId) ? declaredId : videoId;
  const createdAt = validIso(working.created_at) || now.toISOString();

  const artifact: VideoKnowledgeArtifact = {
    schema_version: VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION,
    artifact_id: artifactId,
    source,
    title: readOptionalString(working.title),
    author: readOptionalString(working.author),
    platform: readOptionalString(working.platform),
    duration: readOptionalString(working.duration),
    cover: readOptionalString(working.cover),
    content_type: working.content_type as VideoKnowledgeArtifact['content_type'],
    timing_quality: TIMING_QUALITY.has(working.timing_quality)
      ? (working.timing_quality as VideoKnowledgeArtifact['timing_quality'])
      : 'none',
    transcript,
    segments: asArray(working.segments) as VideoKnowledgeArtifact['segments'],
    claims: asArray(working.claims) as VideoKnowledgeArtifact['claims'],
    visual_evidence: asArray(working.visual_evidence) as VideoKnowledgeArtifact['visual_evidence'],
    attention: isRecord(working.attention)
      ? (working.attention as unknown as VideoKnowledgeArtifact['attention'])
      : undefined,
    learning: isRecord(working.learning) ? working.learning : undefined,
    related_notes: asArray(working.related_notes) as VideoKnowledgeArtifact['related_notes'],
    highlights: normalizeHighlights(asArray(working.highlights) as UserHighlight[]),
    course_ids: uniqueStrings(working.course_ids),
    provenance: {
      ...(provenanceRaw as unknown as VideoKnowledgeArtifact['provenance']),
      schema_version: VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION,
      artifact_id: artifactId,
      source_url: source.url,
      source_hash: source.source_hash,
      transcript_hash: transcriptHash,
      generated_at: validIso(provenanceRaw.generated_at) || createdAt,
    },
    created_at: createdAt,
    updated_at: validIso(working.updated_at) || createdAt,
  };

  stripUndefined(artifact);
  return {
    artifact,
    migratedFrom: version < VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION ? version : undefined,
    changed: JSON.stringify(raw) !== JSON.stringify(artifact),
  };
}

export function validateVideoKnowledgeArtifact(
  value: unknown,
): asserts value is VideoKnowledgeArtifact {
  if (!isRecord(value)) throw invalid('$', 'must be an object');
  const issues: ArtifactValidationIssue[] = [];
  const report: Report = (path, message) => issues.push({ path, message });
  const { source, provenance } = value;

  requireSchemaVersion(report, '$.schema_version', value.schema_version);
  requireString(report, '$.artifact_id', value.artifact_id, SAFE_ARTIFACT_ID);
  if (isRecord(source)) {
    requireString(report, '$.source.source_hash', source.source_hash, HASH_VALUE);
    if (source.transcript_hash !== undefined && !isHash(source.transcript_hash)) {
      report('$.source.transcript_hash', 'must be a lowercase hexadecimal hash');
    }
    if (!canonicalSourceIdentity(source) && !isHash(source.source_hash)) {
      report('$.source', 'requires a source locator or valid source_hash');
    }
  } else {
    report('$.source', 'must be an object');
  }
  requireString(report, '$.timing_quality', value.timing_quality);
  if (typeof value.timing_quality === 'string' && !TIMING_QUALITY.has(value.timing_quality)) {
    report('$.timing_quality', 'has an unsupported value');
  }
  requireIso(report, '$.created_at', value.created_at);
  requireIso(report, '$.updated_at', value.updated_at);
  for (const field of ARRAY_FIELDS) requireArray(report, `$.${field}`, value[field]);
  if (!isRecord(provenance)) report('$.provenance', 'must be an object');

  const segmentIds = validateSegments(report, value.segments);
  validateClaims(report, value.claims, segmentIds);
  validateVisualEvidence(report, value.visual_evidence);
  validateRelatedNotes(report, value.related_notes);
  validateHighlights(report, value.highlights, segmentIds);
  validateCourseIds(report, value.course_ids);

  if (isRecord(provenance)) {
    requireSchemaVersion(report, '$.provenance.schema_version', provenance.schema_version);
    if (
      typeof provenance.source_hash === 'string' &&
      isRecord(source) &&
      provenance.source_hash !== source.source_hash
    ) {
      report('$.provenance.source_hash', 'must match source.source_hash');
    }
  }

  if (issues.length > 0) throw new ArtifactValidationError(issues);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw invalid('$', `invalid JSON (${errorMessage(error)})`);
  }
}

function applyUpdater<T>(updater: Updater<T>, current: readonly T[]): readonly T[] {
  return typeof updater === 'function' ? updater(current) : updater;
}

function normalizeHighlights(highlights: readonly UserHighlight[]): UserHighlight[] {
  return highlights
    .map((highlight) => ({
      id: trimmedText(highlight?.id),
      segment_id: trimmedText(highlight?.segment_id),
      note: readOptionalString(highlight?.note),
      created_at: validIso(highlight?.created_at) || '',
      original_segment_id: readOptionalString(highlight?.original_segment_id),
      needs_review: highlight?.needs_review === true ? true : undefined,
    }))
    .sort(
      (left, right) =>
        left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id),
    );
}

function mergeLatestUserOwnedState(
  generated: VideoKnowledgeArtifact,
  current: VideoKnowledgeArtifact,
): VideoKnowledgeArtifact {
  return {
    ...generated,
    highlights: rebaseHighlightsForSegments(
      current.highlights,
      current.segments,
      generated.segments,
    ),
    related_notes: current.related_notes,
    course_ids: uniqueStrings([...current.course_ids, ...generated.course_ids]),
    created_at: current.created_at,
  };
}

/**
 * Preserve user highlights across a processor changing segment ids. Exact ids
 * stay exact; safe time/text matches are retained but flagged for review; an
 * unmatched highlight remains as an explicit review item instead of blocking
 * the whole artifact save or being silently dropped.
 */
export function rebaseHighlightsForSegments(
  highlights: readonly UserHighlight[],
  previousSegments: readonly VideoSegment[],
  nextSegments: readonly VideoSegment[],
): UserHighlight[] {
  const nextIds = new Set(nextSegments.map((segment) => segment.id));
  const previousById = new Map(previousSegments.map((segment) => [segment.id, segment] as const));
  return highlights.map((highlight) => {
    if (nextIds.has(highlight.segment_id)) return { ...highlight };
    const previous = previousById.get(highlight.segment_id);
    const replacement = previous ? closestReplacementSegment(previous, nextSegments) : undefined;
    return {
      ...highlight,
      segment_id: replacement?.id || highlight.segment_id,
      original_segment_id: highlight.original_segment_id || highlight.segment_id,
      needs_review: true,
    };
  });
}

function closestReplacementSegment(
  previous: VideoSegment,
  candidates: readonly VideoSegment[],
): VideoSegment | undefined {
  if (previous.start !== null) {
    const timed = candidates
      .filter((candidate) => candidate.start !== null)
      .map((candidate) => ({
        candidate,
        distance: Math.abs((candidate.start as number) - (previous.start as number)),
      }))
      .sort((left, right) => left.distance - right.distance);
    if (timed[0]?.distance <= 5) return timed[0].candidate;
  }
  const previousWords = words(previous.text);
  if (previousWords.size === 0) return undefined;
  const textual = candidates
    .map((candidate) => {
      const candidateWords = words(candidate.text);
      const shared = [...previousWords].filter((word) => candidateWords.has(word)).length;
      return { candidate, score: shared / Math.max(previousWords.size, candidateWords.size) };
    })
    .sort((left, right) => right.score - left.score);
  return textual[0]?.score >= 0.6 ? textual[0].candidate : undefined;
}

function words(value: string): Set<string> {
  return new Set(
    value
      .toLocaleLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean),
  );
}

function normalizeRelatedNotes(
  relatedNotes: readonly RelatedNoteSuggestion[],
): RelatedNoteSuggestion[] {
  const unique = new Map<string, RelatedNoteSuggestion>();
  for (const suggestion of relatedNotes) {
    const note_path = trimmedText(suggestion?.note_path);
    const relation = suggestion?.relation;
    const confidence = finiteNumber(suggestion?.confidence);
    unique.set(`${note_path}\u0000${relation}`, {
      note_path,
      note_created: finiteNumber(suggestion?.note_created),
      relation,
      reason: trimmedText(suggestion?.reason),
      confidence: confidence === undefined ? undefined : Math.max(0, Math.min(1, confidence)),
    });
  }
  return [...unique.values()].sort(
    (left, right) =>
      left.note_path.localeCompare(right.note_path) || left.relation.localeCompare(right.relation),
  );
}

type Report = (path: string, message: string) => void;

/** Visits each object in a list and reports the entries that are not one. */
function eachRecord(
  report: Report,
  path: string,
  raw: unknown,
  visit: (item: JsonRecord, path: string) => void,
): void {
  asArray(raw).forEach((item, index) => {
    const itemPath = `${path}[${index}]`;
    if (isRecord(item)) visit(item, itemPath);
    else report(itemPath, 'must be an object');
  });
}

function requireUnique(report: Report, path: string, id: unknown, seen: Set<string>): void {
  if (typeof id !== 'string') return;
  if (seen.has(id)) report(path, 'must be unique');
  seen.add(id);
}

function validateSegments(report: Report, raw: unknown): Set<string> {
  const ids = new Set<string>();
  eachRecord(report, '$.segments', raw, ({ id, text, start, end }, path) => {
    requireString(report, `${path}.id`, id);
    requireString(report, `${path}.text`, text);
    requireUnique(report, `${path}.id`, id, ids);
    if (start !== null && !isNonNegativeNumber(start)) {
      report(`${path}.start`, 'must be null or a non-negative number');
    }
    if (
      end !== undefined &&
      end !== null &&
      (!isNonNegativeNumber(end) || (typeof start === 'number' && end < start))
    ) {
      report(`${path}.end`, 'must not precede start');
    }
  });
  return ids;
}

function validateClaims(report: Report, raw: unknown, segmentIds: Set<string>): void {
  const ids = new Set<string>();
  eachRecord(report, '$.claims', raw, ({ id, claim, evidence }, path) => {
    requireString(report, `${path}.id`, id);
    requireString(report, `${path}.claim`, claim);
    requireArray(report, `${path}.evidence`, evidence);
    requireUnique(report, `${path}.id`, id, ids);
    eachRecord(report, `${path}.evidence`, evidence, ({ segment_id }, evidencePath) => {
      requireString(report, `${evidencePath}.segment_id`, segment_id);
      if (typeof segment_id === 'string' && !segmentIds.has(segment_id)) {
        report(`${evidencePath}.segment_id`, 'must reference an existing segment');
      }
    });
  });
}

function validateRelatedNotes(report: Report, raw: unknown): void {
  const seen = new Set<string>();
  eachRecord(report, '$.related_notes', raw, (suggestion, path) => {
    const { note_path, relation, reason, confidence } = suggestion;
    requireString(report, `${path}.note_path`, note_path);
    requireString(report, `${path}.relation`, relation);
    requireString(report, `${path}.reason`, reason);
    if (typeof relation === 'string' && !NOTE_RELATIONS.has(relation)) {
      report(`${path}.relation`, 'has an unsupported value');
    }
    if (confidence !== undefined && (!isNonNegativeNumber(confidence) || confidence > 1)) {
      report(`${path}.confidence`, 'must be a number between 0 and 1');
    }
    if (typeof note_path === 'string' && typeof relation === 'string') {
      const key = `${note_path}\u0000${relation}`;
      if (seen.has(key)) report(path, 'duplicates an existing note_path/relation pair');
      seen.add(key);
    }
  });
}

function validateVisualEvidence(report: Report, raw: unknown): void {
  const ids = new Set<string>();
  eachRecord(report, '$.visual_evidence', raw, ({ id, description, start }, path) => {
    requireString(report, `${path}.id`, id);
    requireString(report, `${path}.description`, description);
    if (!isNonNegativeNumber(start)) report(`${path}.start`, 'must be a non-negative number');
    requireUnique(report, `${path}.id`, id, ids);
  });
}

function validateHighlights(report: Report, raw: unknown, segmentIds: Set<string>): void {
  const ids = new Set<string>();
  eachRecord(report, '$.highlights', raw, (highlight, path) => {
    const { id, segment_id, original_segment_id, needs_review } = highlight;
    requireString(report, `${path}.id`, id);
    requireString(report, `${path}.segment_id`, segment_id);
    requireIso(report, `${path}.created_at`, highlight.created_at);
    if (original_segment_id !== undefined) {
      requireString(report, `${path}.original_segment_id`, original_segment_id);
    }
    if (needs_review !== undefined && typeof needs_review !== 'boolean') {
      report(`${path}.needs_review`, 'must be a boolean');
    }
    requireUnique(report, `${path}.id`, id, ids);
    if (typeof segment_id === 'string' && !segmentIds.has(segment_id) && needs_review !== true) {
      report(
        `${path}.segment_id`,
        'must reference an existing segment unless needs_review is true',
      );
    }
  });
}

function validateCourseIds(report: Report, raw: unknown): void {
  const seen = new Set<string>();
  asArray(raw).forEach((item, index) => {
    const path = `$.course_ids[${index}]`;
    requireString(report, path, item);
    if (readString(item)) requireUnique(report, path, item, seen);
  });
}

function canonicalUrlIdentity(value: string): string {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const youtubeId = youtubeCandidate(url) ?? '';
    if (/^[A-Za-z0-9_-]{6,20}$/.test(youtubeId)) return `youtube:${youtubeId}`;
    const bilibili = bilibiliIdentity(url, host);
    if (bilibili) return bilibili;

    // For an unknown site, `www.` can be a distinct host and keys such as
    // `feature` or `share_source` can be application state rather than
    // tracking. Preserve them instead of over-deduplicating unrelated pages.
    url.hostname = host;
    url.hash = '';
    const pairs: [string, string][] = [];
    url.searchParams.forEach((item, key) => pairs.push([key, item]));
    const kept = pairs
      .filter(([key]) => !/^utm_|^(?:fbclid|gclid)$/i.test(key))
      .sort(
        ([leftKey, leftValue], [rightKey, rightValue]) =>
          leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue),
      );
    url.search = '';
    for (const [key, item] of kept) url.searchParams.append(key, item);
    url.pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
    return `url:${url.toString()}`;
  } catch {
    return `url:${value.trim()}`;
  }
}

/** What stands where a YouTube link has its video id. */
export function youtubeCandidate(url: URL): string | undefined {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const [first, second] = url.pathname.split('/').filter(Boolean);
  if (host === 'youtu.be') return first;
  if (host !== 'youtube.com' && host !== 'm.youtube.com') return undefined;
  const watched = url.searchParams.get('v');
  return watched || (['embed', 'shorts', 'live'].includes(first) ? second : undefined);
}

function bilibiliIdentity(url: URL, host: string): string | undefined {
  if (!onHost(host, 'bilibili.com')) return undefined;
  const candidate =
    url.searchParams.get('bvid') ||
    url.pathname.match(/\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/i)?.[1] ||
    '';
  if (!/^BV[0-9A-Za-z]{10}$/i.test(candidate)) return undefined;
  const part = Number(url.searchParams.get('p') || 1);
  return `bilibili:BV${candidate.slice(2)}:p${Number.isInteger(part) && part > 0 ? part : 1}`;
}

function normalizeLocalPath(value: unknown): string {
  return trimmedText(value)
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/\/\.\//g, '/')
    .replace(/\/$/, '')
    .replace(/^[A-Z]:/, (drive) => drive.toLowerCase());
}

function normalizeAdapterPath(value: string): string {
  return value
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/');
}

export function normalizeTranscriptForHash(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

function serializeArtifact(artifact: VideoKnowledgeArtifact): string {
  return `${JSON.stringify(artifact, null, 2)}\n`;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stripUndefined(value: unknown): void {
  if (!isRecord(value)) return;
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) {
      delete value[key];
    } else if (isRecord(item)) {
      stripUndefined(item);
    }
  }
}

function uniqueStrings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map((item) => String(item || '').trim()).filter(Boolean))).sort();
}

function validIso(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim() || !Number.isFinite(Date.parse(raw))) {
    return undefined;
  }
  return new Date(raw).toISOString();
}

function readOptionalString(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

function readString(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

function trimmedText(raw: unknown): string {
  return String(raw || '').trim();
}

function finiteNumber(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
}

function isHash(raw: unknown): boolean {
  return HASH_VALUE.test(readString(raw));
}

/** The hash in lower case, or nothing when it is not one. */
function readHash(raw: unknown): string {
  const hash = trimmedText(raw).toLowerCase();
  return HASH_VALUE.test(hash) ? hash : '';
}

function requireArray(report: Report, path: string, raw: unknown): void {
  if (!Array.isArray(raw)) report(path, 'must be an array');
}

function requireString(report: Report, path: string, raw: unknown, pattern?: RegExp): void {
  if (typeof raw !== 'string' || !raw.trim()) report(path, 'must be a non-empty string');
  else if (pattern && !pattern.test(raw)) report(path, 'has an invalid format');
}

function requireIso(report: Report, path: string, raw: unknown): void {
  if (!validIso(raw)) report(path, 'must be an ISO date-time string');
}

function requireSchemaVersion(report: Report, path: string, actual: unknown): void {
  const expected = VIDEO_KNOWLEDGE_ARTIFACT_SCHEMA_VERSION;
  if (actual !== expected) report(path, `must equal ${expected}`);
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
