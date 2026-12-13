import { createReadStream } from 'node:fs';
import { Router } from 'express';
import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { attachMediaSchema, audioSearchQuerySchema, imageSearchQuerySchema } from '@gvs/shared';
import { authOf } from '../../auth/middleware.js';
import { uuidParam } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';
import { createMediaService } from './service.js';

export { createMediaService } from './service.js';
export type { MediaService, MediaServiceOptions } from './service.js';

/** Parses a single `Range: bytes=...` header. null = no/ignored range, 'invalid' = unsatisfiable. */
export function parseRange(
  header: string | undefined,
  size: number,
): [number, number] | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null; // unsupported (e.g. multi-range): serve the whole file
  const [, a, b] = m;
  if (a === '' && b === '') return 'invalid';
  let start: number;
  let end: number;
  if (a === '') {
    const n = Number(b);
    if (n === 0) return 'invalid';
    start = Math.max(size - n, 0);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return [start, end];
}

/**
 * Module "media": human audio (Wikimedia Commons, Tatoeba, optional Forvo) and images (Commons, Openverse,
 * optional Unsplash) with licence data. No text-to-speech anywhere.
 */
export const createMediaModule: ModuleFactory = (ctx) => {
  const service = createMediaService(ctx);
  const r = Router();
  r.use('/media', ctx.requireAuth);

  const searchLimit: RequestHandler = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => ctx.config.NODE_ENV === 'test',
    keyGenerator: (req) => req.auth?.userId ?? 'anon',
    validate: { keyGeneratorIpFallback: false },
  });

  const uid = (req: Parameters<RequestHandler>[0]) => authOf(req).userId;

  r.get('/media/audio/search', searchLimit, async (req, res) => {
    const q = audioSearchQuerySchema.parse(req.query);
    res.json(await service.findAudio(q.text, q.kind, { userId: uid(req) }));
  });

  r.get('/media/images/search', searchLimit, async (req, res) => {
    const q = imageSearchQuerySchema.parse(req.query);
    res.json(await service.findImages(q.q, { userId: uid(req), page: q.page }));
  });

  r.get('/media/candidates/:id/preview', searchLimit, async (req, res) => {
    const audio = await service.previewAudio(uid(req), String(req.params.id));
    res
      .status(200)
      .set({
        'Content-Type': audio.mime,
        'Content-Length': String(audio.body.length),
        'Cache-Control': 'private, max-age=300',
        'Content-Disposition': 'inline',
        ...(audio.mime === 'audio/mpeg' ? {} : { 'X-Needs-Conversion': 'true' }),
      })
      .end(audio.body);
  });

  r.post('/media/attach', searchLimit, async (req, res) => {
    const input = attachMediaSchema.parse(req.body);
    res.status(201).json(await service.attach(uid(req), input));
  });

  r.get('/media/:id/file', async (req, res) => {
    const id = uuidParam(req.params.id, 'File');
    const { file, size } = await service.audioFileFor(uid(req), id);
    const range = parseRange(req.get('range'), size);
    const headers = {
      'Content-Type': 'audio/mpeg',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=3600',
      'Content-Disposition': 'inline',
    };
    if (range === 'invalid') {
      res
        .status(416)
        .set({ ...headers, 'Content-Range': `bytes */${size}` })
        .end();
      return;
    }
    const [start, end] = range ?? [0, size - 1];
    res.status(range ? 206 : 200).set({
      ...headers,
      'Content-Length': String(end - start + 1),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (size === 0) {
      res.end();
      return;
    }
    createReadStream(file, { start, end })
      .on('error', () => res.destroy())
      .pipe(res);
  });

  return { name: 'media', router: r, jobs: [] };
};
