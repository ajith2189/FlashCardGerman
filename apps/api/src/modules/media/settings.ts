import path from 'node:path';
import type { AppContext } from '../../context.js';

/**
 * Optional media settings. They are NOT in config.ts yet (shared file): the keys are read from the parsed config
 * when present (future) and from process.env otherwise, on every call, so tests can set them.
 *  - MEDIA_DIR            directory for stored audio (default ./data/media, git-ignored)
 *  - UNSPLASH_ACCESS_KEY  enables the Unsplash image provider
 *  - FORVO_API_KEY        enables the Forvo audio provider
 *  - FFMPEG_PATH          ffmpeg binary (default "ffmpeg" from PATH)
 */
export function setting(ctx: Pick<AppContext, 'config'>, key: string): string | undefined {
  // The live environment wins (same source as config in production; lets tests flip keys at runtime).
  const fromConfig = (ctx.config as unknown as Record<string, unknown>)[key];
  const v =
    key in process.env ? process.env[key] : typeof fromConfig === 'string' ? fromConfig : undefined;
  return v && v.trim() ? v.trim() : undefined;
}

export const mediaDir = (ctx: Pick<AppContext, 'config'>) =>
  path.resolve(setting(ctx, 'MEDIA_DIR') ?? './data/media');

/** Used for utm_source on Unsplash links. */
export const appSlug = (ctx: Pick<AppContext, 'config'>) =>
  ctx.config.APP_NAME.toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'app';
