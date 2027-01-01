import type {
  EvidenceClaim,
  ProcessingBackend,
  ProcessingDepth,
  VideoSegment,
  VisualEvidence,
} from '../types';
import {
  canonicalSourceIdentity,
  sha256Hex,
  stableArtifactId,
  stableSourceHash,
} from './ArtifactStore';

const REPRODUCIBILITY_MANIFEST_VERSION = 1;

const KIND = 'video-summary-reprocess';
const SHA256 = /^[a-f0-9]{64}$/;

export interface ReproducibilitySource {
  url?: string;
  local_file?: string;
  note_path?: string;
  transcript_hash?: string;
  source_hash?: string;
}

interface ProcessingInfo {
  backend: ProcessingBackend;
  model: string;
  /** Effective prompt text or stable prompt profile identifier. */
  prompt: string;
  /** Prompt/workflow version paired with prompt. */
  version: string;
  depth: ProcessingDepth;
}

export interface ReproducibilityManifestInput extends ProcessingInfo {
  source: ReproducibilitySource;
  artifact_id?: string;
  transcript: string;
  segments?: VideoSegment[];
  evidence_claims?: EvidenceClaim[];
  visual_evidence?: VisualEvidence[];
  generated_at?: string;
}

interface RawEvidence {
  segments: VideoSegment[];
  evidence_claims: EvidenceClaim[];
  visual_evidence: VisualEvidence[];
}

export interface ReproducibilityManifest extends ProcessingInfo {
  schema_version: number;
  kind: typeof KIND;
  artifact_id: string;
  source: ReproducibilitySource;
  source_identity?: string;
  source_hash: string;
  transcript_hash: string;
  evidence_hash: string;
  can_reprocess_without_source_fetch: true;
  raw: RawEvidence & { transcript: string };
  generated_at: string;
  warnings: string[];
}

export interface RestoredReprocessPayload {
  artifact_id: string;
  source: ReproducibilitySource;
  source_hash: string;
  transcript: string;
  video_segments: VideoSegment[];
  evidence_claims: EvidenceClaim[];
  visual_evidence: VisualEvidence[];
  processing: ProcessingInfo;
  skip_source_fetch: true;
}

export class ReproducibilityManifestError extends Error {
  constructor(message: string) {
    super(`Reproducibility manifest: ${message}`);
    this.name = 'ReproducibilityManifestError';
  }
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ReproducibilityManifestError(message);
}

/**
 * Snapshot the raw transcript and evidence needed to run a new prompt/model
 * without downloading or transcribing the source video again.
 */
export async function createReproducibilityManifest(
  input: ReproducibilityManifestInput,
): Promise<ReproducibilityManifest> {
  check(input && typeof input === 'object', 'input must be an object');
  check(
    input.transcript?.trim(),
    'raw transcript is required for reprocessing without source fetch',
  );
  checkProcessing(input, 'model, prompt and version are required');

  const sourceIdentity = canonicalSourceIdentity(input.source);
  const existingHash = cleanOptional(input.source.source_hash)?.toLowerCase();
  check(
    !existingHash || SHA256.test(existingHash),
    'source_hash must be a lowercase SHA-256 value',
  );
  const sourceHash = sourceIdentity
    ? await stableSourceHash({ ...input.source, source_hash: existingHash || '' })
    : existingHash;
  check(sourceHash, 'source requires identity fields or source_hash');
  check(
    !existingHash || existingHash === sourceHash,
    'provided source_hash does not match source identity',
  );

  const raw = clone({
    transcript: input.transcript,
    segments: input.segments || [],
    evidence_claims: input.evidence_claims || [],
    visual_evidence: input.visual_evidence || [],
  });
  const generatedAt = input.generated_at ? Date.parse(input.generated_at) : Date.now();
  const transcriptHash = await sha256Hex(raw.transcript);
  const evidenceHash = await hashEvidence(raw);
  const warnings = evidenceWarnings(raw);
  check(Number.isFinite(generatedAt), 'generated_at must be a valid date');
  return {
    schema_version: REPRODUCIBILITY_MANIFEST_VERSION,
    kind: KIND,
    artifact_id: input.artifact_id?.trim() || stableArtifactId(sourceHash),
    source: {
      url: cleanOptional(input.source.url),
      local_file: cleanOptional(input.source.local_file),
      note_path: cleanOptional(input.source.note_path),
      transcript_hash: cleanOptional(input.source.transcript_hash),
      source_hash: sourceHash,
    },
    source_identity: sourceIdentity || undefined,
    source_hash: sourceHash,
    transcript_hash: transcriptHash,
    evidence_hash: evidenceHash,
    backend: input.backend,
    model: input.model.trim(),
    prompt: input.prompt,
    version: input.version.trim(),
    depth: input.depth,
    can_reprocess_without_source_fetch: true,
    raw,
    generated_at: new Date(generatedAt).toISOString(),
    warnings,
  };
}

/**
 * Verify hashes before restoring raw inputs. A caller can submit `transcript`
 * directly as provided_transcript and keep skip_source_fetch=true.
 */
export async function restoreReprocessPayload(
  manifest: ReproducibilityManifest,
): Promise<RestoredReprocessPayload> {
  validateManifestShape(manifest);
  const { raw, source, source_hash } = manifest;
  check(
    (await sha256Hex(raw.transcript)) === manifest.transcript_hash,
    'transcript_hash mismatch; raw transcript was changed',
  );
  check(
    (await hashEvidence(raw)) === manifest.evidence_hash,
    'evidence_hash mismatch; raw evidence was changed',
  );
  check(
    !canonicalSourceIdentity(source) ||
      (await stableSourceHash({ ...source, source_hash })) === source_hash,
    'source_hash mismatch; source identity was changed',
  );
  const { backend, model, prompt, version, depth } = manifest;
  return {
    artifact_id: manifest.artifact_id,
    source: clone(source),
    source_hash,
    transcript: raw.transcript,
    video_segments: clone(raw.segments),
    evidence_claims: clone(raw.evidence_claims),
    visual_evidence: clone(raw.visual_evidence),
    processing: { backend, model, prompt, version, depth },
    skip_source_fetch: true,
  };
}

export function serializeReproducibilityManifest(manifest: ReproducibilityManifest): string {
  validateManifestShape(manifest);
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** A manifest read from disk may be anything. */
function validateManifestShape(manifest: ReproducibilityManifest): void {
  check(manifest && typeof manifest === 'object', 'manifest must be an object');
  check(
    manifest.schema_version === REPRODUCIBILITY_MANIFEST_VERSION && manifest.kind === KIND,
    'unsupported schema or kind',
  );
  check(manifest.artifact_id?.trim(), 'artifact_id is required');
  check(
    [manifest.source_hash, manifest.transcript_hash, manifest.evidence_hash].every((hash) =>
      SHA256.test(hash),
    ),
    'hash fields must be lowercase SHA-256 values',
  );
  const { raw } = manifest;
  check(
    raw &&
      typeof raw.transcript === 'string' &&
      [raw.segments, raw.evidence_claims, raw.visual_evidence].every(Array.isArray),
    'raw transcript/evidence snapshot is incomplete',
  );
  check(
    manifest.can_reprocess_without_source_fetch === true,
    'manifest must explicitly permit raw-input reprocessing',
  );
  checkProcessing(manifest, 'backend metadata is incomplete');
  check(
    Number.isFinite(Date.parse(manifest.generated_at)),
    'generated_at must be an ISO date',
  );
}

function checkProcessing(info: ProcessingInfo, incomplete: string): void {
  check(
    ['n8n', 'codex-worker', 'lite'].includes(info.backend),
    `unsupported backend ${String(info.backend)}`,
  );
  check(
    ['quick', 'evidence', 'deep-visual'].includes(info.depth),
    `unsupported depth ${String(info.depth)}`,
  );
  check(info.model?.trim() && info.prompt?.trim() && info.version?.trim(), incomplete);
}

function hashEvidence({ segments, evidence_claims, visual_evidence }: RawEvidence) {
  return sha256Hex(stableStringify({ segments, evidence_claims, visual_evidence }));
}

function evidenceWarnings({ segments, evidence_claims }: RawEvidence): string[] {
  const known = new Set(segments.map((segment) => segment.id));
  const missing = new Set(
    evidence_claims
      .flatMap((claim) => claim.evidence.map((reference) => reference.segment_id))
      .filter((id) => !known.has(id)),
  );
  return missing.size > 0
    ? [`${missing.size} 个 claim evidence 引用了快照中不存在的 segment；保留原样供人工复核。`]
    : [];
}

function cleanOptional(value: string | undefined): string | undefined {
  const normalized = String(value || '').trim();
  return normalized || undefined;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
