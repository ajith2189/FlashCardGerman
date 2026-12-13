import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';
import type { JobDefinition } from '../../jobs/queue.js';
import type { ModuleFactory } from '../types.js';
import { createLexiconService } from './service.js';
import { importSpecSchema, lexiconDataDir, missingFiles, runImport } from './runner.js';
import type { ImportSpec } from './runner.js';

export { createLexiconService } from './service.js';
export type {
  LexiconService,
  LookupEntry,
  LookupResult,
  SentenceItem,
  SentenceResult,
} from './service.js';
export { bandForRank, estimatedCefr } from './frequency.js';

const lookupQuery = z.object({ q: z.string().trim().min(1).max(100) });
const sentencesQuery = z.object({
  lemma: z.string().trim().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});

export const IMPORT_JOB = 'lexicon.import';

interface RunState {
  kind: ImportSpec['kind'];
  state: 'queued' | 'running' | 'succeeded' | 'failed';
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  phase: string | null;
  stats: Record<string, number>;
  error: string | null;
}

/**
 * Module "lexicon" (Stream B). Importers run as CLI scripts (src/cli/import-*.ts) or as the admin job below;
 * they are never part of a normal request.
 */
export const createLexiconModule: ModuleFactory = (ctx) => {
  const r = Router();
  const service = createLexiconService(ctx.db);
  let last: RunState | null = null;

  r.use('/admin', ctx.requireAuth, ctx.requireAdmin);
  r.use('/lexicon', ctx.requireAuth);

  r.get('/lexicon/lookup', async (req, res) => {
    const { q } = lookupQuery.parse(req.query);
    res.json(await service.lookup(q));
  });

  r.get('/lexicon/sentences', async (req, res) => {
    const { lemma, limit, offset } = sentencesQuery.parse(req.query);
    res.json(await service.sentences({ lemma, limit, offset }));
  });

  r.post('/admin/lexicon/import', async (req, res) => {
    const spec = importSpecSchema.parse(req.body);
    const missing = missingFiles(spec);
    if (missing.length > 0) {
      throw new HttpError(
        400,
        'Bad Request',
        `File not found in the lexicon data directory: ${missing.join(', ')}.`,
      );
    }
    const jobId = await ctx.jobs.enqueue(IMPORT_JOB, spec, { singletonKey: IMPORT_JOB });
    if (!jobId)
      throw new HttpError(409, 'Conflict', 'A lexicon import is already queued or running.');
    last = {
      kind: spec.kind,
      state: 'queued',
      queuedAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      phase: null,
      stats: {},
      error: null,
    };
    res.status(202).json({ jobId, status: last });
  });

  r.get('/admin/lexicon/status', async (_req, res) => {
    const counts = await ctx.db.execute<Record<string, string>>(sql`
      select
        (select count(*) from dictionary_entry) as entries,
        (select count(*) from dictionary_entry where source = 'en-wiktionary') as entries_en,
        (select count(*) from dictionary_entry where source = 'de-wiktionary') as entries_de,
        (select count(*) from dictionary_form) as forms,
        (select count(*) from tatoeba_sentence) as sentences,
        (select count(*) from tatoeba_translation) as translations,
        (select count(*) from tatoeba_audio) as audio,
        (select count(*) from tatoeba_audio where nc_licence) as audio_nc,
        (select count(*) from word_frequency) as frequencies
    `);
    const c = counts.rows[0]!;
    res.json({
      counts: {
        dictionaryEntries: Number(c.entries),
        dictionaryEntriesEn: Number(c.entries_en),
        dictionaryEntriesDe: Number(c.entries_de),
        dictionaryForms: Number(c.forms),
        tatoebaSentences: Number(c.sentences),
        tatoebaTranslations: Number(c.translations),
        tatoebaAudio: Number(c.audio),
        tatoebaAudioNonCommercial: Number(c.audio_nc),
        wordFrequencies: Number(c.frequencies),
      },
      lastImport: last,
      // A directory name is not secret for an admin, but file contents never leave the server.
      dataDirConfigured: Boolean(process.env.LEXICON_DATA_DIR),
    });
  });

  const importJob: JobDefinition<unknown> = {
    name: IMPORT_JOB,
    concurrency: 1,
    async handler(data, meta) {
      const spec = importSpecSchema.parse(data);
      last = {
        kind: spec.kind,
        state: 'running',
        queuedAt: last?.queuedAt ?? new Date().toISOString(),
        startedAt: new Date().toISOString(),
        finishedAt: null,
        phase: null,
        stats: {},
        error: null,
      };
      try {
        const stats = await runImport(ctx.db, spec, {
          dir: lexiconDataDir(),
          signal: meta.signal,
          onProgress: (p) => {
            if (last) {
              last.phase = p.phase;
              last.stats = p.stats;
            }
          },
        });
        last = { ...last, state: 'succeeded', finishedAt: new Date().toISOString(), stats };
      } catch (err) {
        ctx.logger.error({ err, job: IMPORT_JOB }, 'lexicon import failed');
        last = {
          ...last,
          state: 'failed',
          finishedAt: new Date().toISOString(),
          error: err instanceof Error ? err.message.slice(0, 300) : 'Import failed.',
        };
        throw err;
      }
    },
  };

  return { name: 'lexicon', router: r, jobs: [importJob] };
};
