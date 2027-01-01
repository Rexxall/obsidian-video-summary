import { canonicalizeVideoUrl } from '../shared';
import type {
  ProcessingBackend,
  ProcessingDepth,
  ProcessingMode,
  RequestedContentType,
  SupportedLanguage,
  VideoInput,
} from '../types';
import { isRecord } from '../utils/json';
import { normalizeTranscriptForHash } from './ArtifactStore';

const ARTIFACT_FINGERPRINT_VERSION = 2;
const ARTIFACT_FINGERPRINT_PREFIX = 'video-summary:fingerprint:v2';

export type VisualFingerprintMode = 'off' | 'keyframes' | 'deep';

interface ArtifactFingerprintRequest {
  input: VideoInput;
  mode: ProcessingMode;
  language: SupportedLanguage;
  model: string;
  backend: ProcessingBackend;
  schemaVersion: number;
  processingDepth: ProcessingDepth;
  requestedContentType: RequestedContentType;
  autoRoute: boolean;
  visual: VisualFingerprintMode;
  attention: boolean;
  learning: boolean;
  promptVersion: string;
  /**
   * Optional content digests for local files, keyed by the normalized slash-separated
   * path. Without one, the path identity is hashed.
   */
  localFileHashes?: Readonly<Record<string, string>>;
}

export interface ArtifactFingerprint {
  version: typeof ARTIFACT_FINGERPRINT_VERSION;
  key: string;
  digest: string;
  source: {
    url_hash: string | null;
    local_hash: string | null;
    local_sources: { position: number; path_hash: string; content_hash: string | null }[];
    transcript_hash: string | null;
    source_hash: string;
  };
  run: {
    mode: ProcessingMode;
    language: SupportedLanguage;
    model: string;
    backend: ProcessingBackend;
    schema_version: number;
    processing_depth: ProcessingDepth;
    requested_content_type: RequestedContentType;
    auto_route: boolean;
    visual: VisualFingerprintMode;
    attention: boolean;
    learning: boolean;
    prompt_version: string;
  };
  run_hash: string;
}

/**
 * Build the complete identity of one generated artifact.
 *
 * Raw transcript text and local paths never enter the serialized fingerprint;
 * only their digests do. This keeps cache/index material compact and avoids
 * leaking source content while still invalidating when an input changes.
 */
export function buildArtifactFingerprint(request: ArtifactFingerprintRequest): ArtifactFingerprint {
  const { input } = request;
  if (!Number.isInteger(request.schemaVersion) || request.schemaVersion < 1) {
    throw new Error('Artifact schemaVersion must be a positive integer.');
  }

  const url = (input.sourceUrl || input.url)?.trim();
  const canonicalUrl =
    url && canonicalizeVideoUrl(url, { keepP: true, keepTimestamp: false }).trim();
  const transcript = normalizeTranscriptForHash(String(input.transcript ?? ''));
  const localSources = localPaths(input).map((path, position) => {
    const providedHash = request.localFileHashes?.[path];
    return {
      position,
      path_hash: sha256Hex(path),
      content_hash: providedHash ? normalizeProvidedHash(providedHash) : null,
    };
  });
  const identity = {
    url_hash: canonicalUrl ? sha256Hex(canonicalUrl) : null,
    local_hash: localSources.length > 0 ? sha256Hex(stableSerialize(localSources)) : null,
    transcript_hash: transcript ? sha256Hex(transcript) : null,
  };
  if (!identity.url_hash && !identity.local_hash && !identity.transcript_hash) {
    throw new Error('Artifact fingerprint requires a URL, local file, or transcript.');
  }

  const source = {
    ...identity,
    local_sources: localSources,
    source_hash: sha256Hex(stableSerialize(identity)),
  };
  const run = {
    mode: request.mode,
    language: request.language,
    model: request.model.trim() || 'unspecified',
    backend: request.backend,
    schema_version: request.schemaVersion,
    processing_depth: request.processingDepth,
    requested_content_type: request.requestedContentType,
    auto_route: request.autoRoute === true,
    visual: request.visual,
    attention: request.attention === true,
    learning: request.learning === true,
    prompt_version: request.promptVersion.trim() || 'unversioned',
  };
  const digest = sha256Hex(
    stableSerialize({ fingerprint_version: ARTIFACT_FINGERPRINT_VERSION, source, run }),
  );
  return {
    version: ARTIFACT_FINGERPRINT_VERSION,
    key: `${ARTIFACT_FINGERPRINT_PREFIX}:${digest}`,
    digest,
    source,
    run,
    run_hash: sha256Hex(stableSerialize(run)),
  };
}

/**
 * JSON with object keys sorted recursively; array order is preserved because
 * local-file/merge order can change the output.
 */
export function stableSerialize(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    isRecord(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
}

/** Synchronous, dependency-free SHA-256 for browser, mobile, and desktop builds. */
export function sha256Hex(value: string): string {
  const bytes = new TextEncoder().encode(value);
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setBigUint64(padded.length - 8, BigInt(bytes.length) * 8n);

  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  // Typed arrays keep every sum to 32 bits.
  const words = new Uint32Array(64);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      words[index] = view.getUint32(offset + index * 4);
    }
    for (let index = 16; index < 64; index += 1) {
      const early = words[index - 15];
      const late = words[index - 2];
      const s0 = rotateRight(early, 7) ^ rotateRight(early, 18) ^ (early >>> 3);
      const s1 = rotateRight(late, 17) ^ rotateRight(late, 19) ^ (late >>> 10);
      words[index] = words[index - 16] + s0 + words[index - 7] + s1;
    }

    let [a, b, c, d, e, f, g, h] = state;
    for (let index = 0; index < 64; index += 1) {
      const sigma1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choose = (e & f) ^ (~e & g);
      const temp1 = h + sigma1 + choose + SHA256_CONSTANTS[index] + words[index];
      const sigma0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      [h, g, f, e] = [g, f, e, (d + temp1) >>> 0];
      [d, c, b, a] = [c, b, a, (temp1 + sigma0 + majority) >>> 0];
    }
    [a, b, c, d, e, f, g, h].forEach((word, index) => (state[index] += word));
  }

  return Array.from(state, (word) => word.toString(16).padStart(8, '0')).join('');
}

function localPaths(input: VideoInput): string[] {
  const paths = [input.localFile, ...(input.localFiles ?? [])]
    .filter((path): path is string => typeof path === 'string' && path.trim().length > 0)
    .map((path) => path.trim().replace(/[\\/]+/g, '/'));
  return [...new Set(paths)];
}

function normalizeProvidedHash(value: string): string {
  const trimmed = value.trim();
  const sha = trimmed.match(/^(?:sha256:)?([a-fA-F0-9]{64})$/);
  return sha ? sha[1].toLowerCase() : `external:${trimmed}`;
}

function rotateRight(value: number, shift: number): number {
  return (value >>> shift) | (value << (32 - shift));
}

const SHA256_CONSTANTS = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
