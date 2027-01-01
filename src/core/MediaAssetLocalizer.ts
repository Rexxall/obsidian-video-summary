import type { MediaAssetReference, ProcessingResult } from '../types';
import { cleanVaultPath, hasUnsafePart, SAFE_ARTIFACT_ID } from './SafeFiles';

export interface BinaryAssetAdapter {
  exists(path: string): Promise<boolean>;
}

/**
 * Keeps an evidence image's path only when it is a file in the plugin's own asset folder. A path
 * from a backend may be its own scratch file, or anything else in the vault.
 */
export class MediaAssetLocalizer {
  private readonly rootPath: string;

  constructor(
    private readonly adapter: BinaryAssetAdapter,
    rootPath: string,
  ) {
    this.rootPath = cleanVaultPath(rootPath);
    if (hasUnsafePart(this.rootPath)) {
      throw new Error('MediaAssetLocalizer rootPath must be a safe Vault-relative path');
    }
  }

  async localizeResult(
    input: ProcessingResult,
    artifactId: string,
  ): Promise<{ result: ProcessingResult; warnings: string[] }> {
    if (!SAFE_ARTIFACT_ID.test(artifactId)) {
      throw new Error(`Unsafe visual artifact id: ${artifactId}`);
    }
    const warnings = new Set<string>();
    const localize = async (asset: MediaAssetReference | undefined) => {
      if (!asset) return undefined;
      const notHere = () => {
        if (asset.url?.trim()) {
          warnings.add(`visual_asset_not_localized_untrusted_origin:${asset.id || 'unknown'}`);
        }
        return { ...asset, path: undefined };
      };
      if (!asset.path) return notHere();
      const path = vaultRelativePath(asset.path);
      const problem = !path
        ? 'rejected'
        : !`${path}/`.startsWith(`${this.rootPath}/`)
          ? 'outside_managed_root'
          : !(await this.adapter.exists(path))
            ? 'missing'
            : undefined;
      if (!problem) return { ...asset, path };
      warnings.add(`visual_asset_path_${problem}:${asset.id || 'unknown'}`);
      return notHere();
    };
    const withKeyframes = async <T extends { keyframe?: MediaAssetReference }>(items?: T[]) =>
      items &&
      (await Promise.all(
        items.map(async (item) => ({ ...item, keyframe: await localize(item.keyframe) })),
      ));
    return {
      result: {
        ...input,
        video_segments: await withKeyframes(input.video_segments),
        visual_evidence: await withKeyframes(input.visual_evidence),
      },
      warnings: [...warnings],
    };
  }
}

export function mediaAssetRoot(outputFolder: string | undefined): string {
  const folder = cleanVaultPath(outputFolder || '');
  return hasUnsafePart(folder) ? '_video-summary-assets' : `${folder}/_video-summary-assets`;
}

function vaultRelativePath(path: string): string | undefined {
  const value = String(path).trim();
  if (/^(?:\/|[A-Za-z]:[\\/])/.test(value)) return undefined;
  const cleaned = cleanVaultPath(value);
  return hasUnsafePart(cleaned) ? undefined : cleaned;
}
