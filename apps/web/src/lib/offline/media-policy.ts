import type { MediaAsset } from '@gvs/shared';

/** Providers whose terms forbid keeping a copy: Unsplash is hotlink-only, Forvo forbids caching (RESEARCH.md). */
const NEVER_STORED = new Set(['unsplash', 'forvo']);

/**
 * First gate, on the device. The deciding one is the server, which answers 403 unless
 * `media_asset.caching_allowed` is set; the asset DTO does not carry that flag.
 */
export function mayStore(asset: Pick<MediaAsset, 'provider' | 'licence'>): boolean {
  return !NEVER_STORED.has(asset.provider) && asset.licence.trim() !== '';
}
