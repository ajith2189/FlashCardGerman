import fs from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import type { AppContext } from '../../context.js';
import { mediaAsset } from '../../db/schema.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { createMediaService } from '../media/service.js';
import { ownsAsset } from './pull.js';

/** Hosts the image providers that permit storing use (Unsplash is deliberately not among them). */
const IMAGE_HOSTS = ['upload.wikimedia.org', 'api.openverse.org'];
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/**
 * The one place that decides whether a file may be stored on a device: `media_asset.caching_allowed` (ADR-008/012).
 * Images come through the API because the page itself may only connect to its own origin (CSP) and because the
 * licence flag has to be enforced where it is stored.
 */
export function createOfflineMedia(ctx: AppContext) {
  const media = createMediaService(ctx);
  return async function offlineFile(
    userId: string,
    assetId: string,
  ): Promise<{ mime: string; body: Buffer }> {
    if (!(await ownsAsset(ctx.db, userId, assetId))) throw notFound('File');
    const [asset] = await ctx.db.select().from(mediaAsset).where(eq(mediaAsset.id, assetId));
    if (!asset || (asset.ownerId !== null && asset.ownerId !== userId)) throw notFound('File');
    if (!asset.cachingAllowed || !asset.licence.trim())
      throw new HttpError(
        403,
        'Forbidden',
        'The licence of this file does not allow storing it for offline use.',
        'urn:gvs:media:caching-forbidden',
      );
    if (asset.type === 'audio') {
      const { file } = await media.audioFileFor(userId, assetId);
      return { mime: 'audio/mpeg', body: await fs.readFile(file) };
    }
    if (!asset.originalUrl) throw notFound('File');
    const res = await ctx.safeFetch(asset.originalUrl, {
      allowedHosts: IMAGE_HOSTS,
      allowedContentTypes: IMAGE_TYPES,
      maxBytes: MAX_IMAGE_BYTES,
    });
    if (res.status !== 200)
      throw new HttpError(502, 'Bad Gateway', 'The image source did not return the image.');
    return {
      mime: res.headers.get('content-type')!.split(';')[0]!.trim().toLowerCase(),
      body: res.body,
    };
  };
}
