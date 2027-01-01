import type { DataAdapter } from 'obsidian';
import { errorMessage } from '../utils/errors';
import {
  restoreReprocessPayload,
  serializeReproducibilityManifest,
} from './ReproducibilityManifest';
import type { ReproducibilityManifest } from './ReproducibilityManifest';
import { ensureFolders, hasUnsafePart, SAFE_ARTIFACT_ID, SidecarWriter } from './SafeFiles';

export type ReproducibilityStoreAdapter = Pick<
  DataAdapter,
  'exists' | 'list' | 'read' | 'write' | 'mkdir' | 'remove' | 'rename'
> & {
  process?: DataAdapter['process'];
};

export class ReproducibilityManifestNotFoundError extends Error {
  constructor(artifactId: string) {
    super(`Reproducibility manifest not found: ${artifactId}`);
    this.name = 'ReproducibilityManifestNotFoundError';
  }
}

export class ReproducibilityStoreValidationError extends Error {
  constructor(message: string) {
    super(`Reproducibility store: ${message}`);
    this.name = 'ReproducibilityStoreValidationError';
  }
}

/**
 * Versioned local sidecars for raw-input reprocessing. Each manifest is addressed by artifact_id
 * and is integrity-checked (restoreReprocessPayload recomputes every hash) both before it is
 * written and after it is read.
 */
export class ReproducibilityStore {
  private readonly rootPath: string;
  private readonly files: SidecarWriter;

  constructor(
    private readonly adapter: ReproducibilityStoreAdapter,
    rootPath: string,
  ) {
    this.rootPath = normalizeRootPath(rootPath);
    this.files = new SidecarWriter(adapter);
  }

  async save(manifest: ReproducibilityManifest): Promise<ReproducibilityManifest> {
    const path = this.pathFor(manifest?.artifact_id);
    await restoreReprocessPayload(manifest);
    const serialized = serializeReproducibilityManifest(manifest);
    return this.files.withLock(path, async () => {
      await ensureFolders(this.adapter, this.rootPath);
      await this.files.write(path, serialized);
      return JSON.parse(serialized) as ReproducibilityManifest;
    });
  }

  async load(artifactId: string): Promise<ReproducibilityManifest> {
    const path = this.pathFor(artifactId);
    if (!(await this.adapter.exists(path))) {
      throw new ReproducibilityManifestNotFoundError(artifactId);
    }
    return this.files.withLock(path, async () => {
      let manifest: ReproducibilityManifest;
      try {
        manifest = JSON.parse(await this.adapter.read(path)) as ReproducibilityManifest;
      } catch (error) {
        throw new ReproducibilityStoreValidationError(
          `invalid JSON for ${artifactId} (${errorMessage(error)})`,
        );
      }
      await restoreReprocessPayload(manifest);
      if (manifest.artifact_id !== artifactId) {
        throw new ReproducibilityStoreValidationError(
          `filename artifact_id ${artifactId} does not match manifest ${manifest.artifact_id}`,
        );
      }
      return manifest;
    });
  }

  private pathFor(artifactId: unknown): string {
    if (typeof artifactId !== 'string' || !SAFE_ARTIFACT_ID.test(artifactId)) {
      throw new ReproducibilityStoreValidationError(
        `unsafe artifact_id ${JSON.stringify(artifactId)}`,
      );
    }
    return `${this.rootPath}/${artifactId}.json`;
  }
}

function normalizeRootPath(value: string): string {
  const raw = String(value || '').trim();
  if (!raw) throw new ReproducibilityStoreValidationError('rootPath must not be empty');
  if (/^(?:\/|[A-Za-z]:[\\/])/.test(raw)) {
    throw new ReproducibilityStoreValidationError('rootPath must be Vault-relative');
  }
  const normalized = raw.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
  if (hasUnsafePart(normalized) || normalized.includes('\0')) {
    throw new ReproducibilityStoreValidationError('rootPath contains an unsafe segment');
  }
  return normalized;
}
