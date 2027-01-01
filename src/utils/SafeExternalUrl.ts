import { hasUnsafePart } from '../core/SafeFiles';

function hasControlCharacter(text: string): boolean {
  return [...text].some((character) => character <= '\x1f' || character === '\x7f');
}

/**
 * Normalize a user-, note-, or backend-supplied external URL for clickable UI.
 * Credentials and non-HTTP schemes are rejected so values such as javascript:
 * cannot become active links or window.open targets.
 */
export function safeExternalHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const candidate = value.trim();
  if (hasControlCharacter(candidate)) return undefined;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    if (url.username || url.password) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

export function isExactHostOrSubdomain(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const base = domain.toLowerCase().replace(/\.$/, '');
  return host === base || host.endsWith(`.${base}`);
}

const TRUSTED_REMOTE_IMAGE_DOMAINS = [
  'ytimg.com',
  'ggpht.com',
  'hdslb.com',
  'biliimg.com',
  'douyinpic.com',
  'byteimg.com',
  'tiktokcdn.com',
  'tiktokcdn-eu.com',
  'tiktokcdn-us.com',
  'byteoversea.com',
  'ibytedtos.com',
  'xhscdn.com',
];

/**
 * Remote images are more restrictive than clickable links: rendering an image
 * immediately makes a request. Only HTTPS assets on known platform media hosts
 * are accepted; loopback/private/custom backend URLs must be localized first.
 */
export function safeRemoteImageUrl(value: unknown): string | undefined {
  const normalized = safeExternalHttpUrl(value);
  if (!normalized) return undefined;
  const url = new URL(normalized);
  const trusted = TRUSTED_REMOTE_IMAGE_DOMAINS.some((domain) =>
    isExactHostOrSubdomain(url.hostname, domain),
  );
  return trusted && url.protocol === 'https:' && !url.port ? normalized : undefined;
}

/** Allow bounded raster data URLs, but never SVG or other active document types. */
export function safeInlineRasterDataUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const candidate = value.trim();
  return candidate.length <= 2_000_000 &&
    /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\r\n]+$/i.test(candidate)
    ? candidate
    : undefined;
}

/** A path inside the vault, as written; undefined when it could lead anywhere else. */
function plainVaultPath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const candidate = value.trim();
  return candidate.length > 1024 ||
    candidate.includes('\\') ||
    /^[A-Za-z]:\//.test(candidate) ||
    hasUnsafePart(candidate) ||
    hasControlCharacter(candidate)
    ? undefined
    : candidate;
}

/** Only `<the plugin's asset folder>/<record id>/<image>` may become a Vault image embed. */
export function safeManagedVaultImagePath(
  value: unknown,
  expectedRoot: unknown,
): string | undefined {
  const candidate = plainVaultPath(value);
  if (!candidate || typeof expectedRoot !== 'string') return undefined;
  const root = expectedRoot.trim().replace(/\/+$/, '');
  if (!`/${root}`.endsWith('/_video-summary-assets') || !candidate.startsWith(`${root}/`)) {
    return undefined;
  }
  const inside = candidate.slice(root.length + 1);
  return !/[|[\]#^]/.test(candidate) &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{2,127}\/[A-Za-z0-9._-]+\.(?:png|jpe?g)$/i.test(inside)
    ? candidate
    : undefined;
}

/** Reader may auto-load only a relative path that must subsequently resolve to a Vault TFile. */
export function safeVaultRelativeMediaPath(value: unknown): string | undefined {
  const candidate = plainVaultPath(value);
  return candidate && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(candidate) ? candidate : undefined;
}
