import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Router } from 'express';
import type { RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { IMPORT_TYPES } from '@gvs/shared';
import { authOf } from '../../auth/middleware.js';
import { badRequest } from '../../lib/errors.js';
import { uuidParam } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';
import { createExportService, csvLines } from './export.js';
import type { ExportFile } from './export.js';
import {
  commitSchema,
  createImportService,
  JOB_NAME,
  remapSchema,
  rowsQuerySchema,
} from './service.js';

const uploadQuerySchema = z.object({
  type: z.enum(IMPORT_TYPES),
  filename: z
    .string()
    .max(1000)
    .default('')
    .transform(
      (s) =>
        s
          .split(/[/\\]/)
          .pop()!
          .toWellFormed()
          .replace(/[\p{Cc}\p{Cf}]/gu, '')
          .trim()
          .slice(0, 200) || 'import',
    ),
});

const exportQuerySchema = z.object({
  deckId: z.preprocess((v) => (v === '' ? undefined : v), z.uuid().optional()),
});

/**
 * Module "imports": Anki and CSV import (staged, previewed, then committed in one transaction) and exports.
 * Contract paths plus: GET /imports, GET /imports/:id/rows, GET /imports/:id/report, PUT /imports/:id/mapping,
 * DELETE /imports/:id, GET /imports/media/:assetId, GET /exports/json, GET /exports/backup.
 */
export const createImportsModule: ModuleFactory = (ctx) => {
  const service = createImportService(ctx);
  const exports = createExportService(ctx);
  const r = Router();
  r.use('/exports', ctx.requireAuth);
  r.use('/imports', ctx.requireAuth);

  const limitTo = (limit: number): RequestHandler =>
    rateLimit({
      windowMs: 15 * 60_000,
      limit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: () => ctx.config.NODE_ENV === 'test',
      keyGenerator: (req) => req.auth?.userId ?? 'anon',
      validate: { keyGeneratorIpFallback: false },
    });
  const uid = (req: Parameters<RequestHandler>[0]) => authOf(req).userId;
  const id = (req: Parameters<RequestHandler>[0]) => uuidParam(req.params.id, 'Import');

  // Rate and number of uploads are limited in app.ts, before the body is read.
  r.post('/imports', async (req, res) => {
    const query = uploadQuerySchema.parse(req.query);
    if (!Buffer.isBuffer(req.body) || req.body.length === 0)
      throw badRequest('Send the file as the request body.');
    res.status(202).json(await service.create(uid(req), query, req.body));
  });

  r.get('/imports', async (req, res) => {
    res.json(await service.list(uid(req)));
  });

  r.get('/imports/media/:id', async (req, res) => {
    const file = await service.mediaFile(uid(req), uuidParam(req.params.id, 'File'));
    // The type was detected from the content; helmet adds nosniff and a CSP that blocks everything.
    res
      .set({
        'Content-Type': file.mime,
        'Cache-Control': 'private, max-age=3600',
        'Content-Disposition': 'inline',
      })
      .end(file.body);
  });

  r.get('/imports/:id', async (req, res) => {
    res.json(await service.get(uid(req), id(req)));
  });

  r.get('/imports/:id/rows', async (req, res) => {
    res.json(await service.rows(uid(req), id(req), rowsQuerySchema.parse(req.query)));
  });

  r.get('/imports/:id/report', async (req, res) => {
    const rows = await service.problemRows(uid(req), id(req));
    const text = csvLines([
      ['row', 'status', 'german', 'english', 'problems'],
      ...rows.map((p) => [p.rowNumber, p.status, p.german, p.english, p.problems.join(' ')]),
    ]);
    res
      .set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="import-report.csv"',
      })
      .end(`\ufeff${text}`);
  });

  r.put('/imports/:id/mapping', async (req, res) => {
    res.status(202).json(await service.remap(uid(req), id(req), remapSchema.parse(req.body)));
  });

  r.post('/imports/:id/commit', async (req, res) => {
    res.status(202).json(await service.commit(uid(req), id(req), commitSchema.parse(req.body)));
  });

  r.delete('/imports/:id', async (req, res) => {
    await service.remove(uid(req), id(req));
    res.status(204).end();
  });

  const exportLimit = limitTo(30);
  const deckId = (req: Parameters<RequestHandler>[0]) => exportQuerySchema.parse(req.query).deckId;
  r.get('/exports/csv', exportLimit, async (req, res) => {
    await send(res, await exports.csv(uid(req), deckId(req)));
  });
  r.get('/exports/json', exportLimit, async (req, res) => {
    await send(res, await exports.json(uid(req), deckId(req)));
  });
  r.get('/exports/anki', exportLimit, async (req, res) => {
    await send(res, await exports.anki(uid(req), deckId(req)));
  });
  r.get('/exports/backup', exportLimit, async (req, res) => {
    const { userId, name, email } = authOf(req);
    await send(res, await exports.backup({ userId, name, email }));
  });

  return {
    name: 'imports',
    router: r,
    jobs: [
      {
        name: JOB_NAME,
        concurrency: 1,
        handler: async (data) => {
          const { jobId } = z.object({ jobId: z.uuid() }).parse(data);
          await service.run(jobId);
        },
      },
    ],
  };
};

async function send(res: Response, file: ExportFile) {
  try {
    res.set({
      'Content-Type': file.mime,
      'Content-Length': String((await stat(file.path)).size),
      'Content-Disposition': `attachment; filename="${file.filename}"`,
    });
    await pipeline(createReadStream(file.path), res);
  } catch (err) {
    if (!res.headersSent) throw err;
    res.destroy(); // the client went away
  } finally {
    await file.dispose();
  }
}
