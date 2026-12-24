/**
 * Import jobs. Phases (import_job.progress.phase):
 *
 *   queued_analyse → analysing → staged ⇄ (queued_remap → remapping)
 *                                staged → queued_commit → committing → committed
 *   any step can end in `failed`; a failed commit goes back to `staged`, because nothing was written.
 *
 * The queue delivers at least once and may deliver twice at the same time. Each step therefore does its work
 * and then, in ONE transaction, takes the job's advisory lock, checks that the phase is still the one it
 * started from, and writes the result together with the new phase. A second delivery finds another phase and
 * writes nothing. A commit writes notes, cards, history and the phase in that same transaction.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { and, asc, desc, eq, gt, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { importCommitSchema, inputTypeOf } from '@gvs/shared';
import type { CardMemory, ImportJob } from '@gvs/shared';
import { getScheduler, leechAfter, newMemory } from '@gvs/study';
import type { StudyScheduler } from '@gvs/study';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import {
  card,
  deck,
  importJob,
  importStaging,
  mediaAsset,
  note,
  noteExample,
  reviewLog,
} from '../../db/schema.js';
import { HttpError, badRequest, notFound } from '../../lib/errors.js';
import { classifyLicence } from '../media/licence.js';
import { readAnkiPackage } from './anki.js';
import { readCsv } from './csv.js';
import { buildDraft } from './draft.js';
import { ImportError } from './errors.js';
import { DEFAULT_LIMITS } from './limits.js';
import type { ImportLimits } from './limits.js';
import {
  ankiMappingSchema,
  csvImportMappingSchema,
  csvSourceSchema,
  suggestAnkiMapping,
  suggestCsvMapping,
} from './mapping.js';
import type { AnkiMapping, CsvImportMapping, CsvSource, FieldMap } from './mapping.js';
import type { DraftNote, SourceImage, SourceRow, SourceType, StagedRow } from './types.js';
import { createWorkspace } from './workspace.js';

export const JOB_NAME = 'imports.run';

/** The shared commit contract plus the optional Anki history. */
export const commitSchema = importCommitSchema.extend({
  importHistory: z.boolean().default(false),
});
export type CommitInput = z.infer<typeof commitSchema>;

export const remapSchema = z.object({
  mapping: z.unknown(),
  /** CSV only: read the file again with this delimiter and encoding. */
  source: csvSourceSchema.optional(),
});

export const rowsQuerySchema = z.object({
  filter: z.enum(['all', 'ready', 'duplicate', 'error', 'warning']).default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

type Phase =
  | 'queued_analyse'
  | 'analysing'
  | 'staged'
  | 'queued_remap'
  | 'remapping'
  | 'queued_commit'
  | 'committing'
  | 'committed'
  | 'failed';

interface Progress {
  phase: Phase;
  done: number;
  total: number;
  /** Time of the last change (epoch ms), to recognise a job whose process died. */
  at: number;
  error?: string | null;
  source?: CsvSource;
  commit?: CommitInput;
}

export interface ImportCounts {
  total: number;
  ready: number;
  duplicates: number;
  errors: number;
  warnings: number;
}
export interface ImportResult {
  imported: number;
  duplicates: number;
  errors: number;
  images: number;
  reviews: number;
  /** Reviews of cards whose direction could not be recognised. */
  reviewsSkipped: number;
}
interface Report {
  counts: ImportCounts;
  notices: string[];
  /** Anki: note types; CSV: one entry with the column names. */
  types: SourceType[];
  format: string;
  /** Rows with a recording (never imported) and reviews available in the file. */
  recordings: number;
  reviews: number;
  images: Record<string, SourceImage>;
  /** Directory of the run that unpacked the pictures. */
  run?: string;
  result?: ImportResult;
}

/** `GET /api/imports/:id`: the shared ImportJob plus everything the mapping preview needs. */
export interface ImportJobDetail extends ImportJob {
  phase: Phase;
  progress: { done: number; total: number };
  format: string | null;
  types: Pick<SourceType, 'id' | 'name' | 'fields' | 'notes'>[];
  mapping: unknown;
  source: CsvSource | null;
  counts: ImportCounts | null;
  notices: string[];
  recordings: number;
  reviews: number;
  images: number;
  result: ImportResult | null;
}

type JobRow = typeof importJob.$inferSelect;
type Db = AppContext['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type StagingRow = typeof importStaging.$inferSelect;

const STATUS: Record<Phase, ImportJob['status']> = {
  queued_analyse: 'pending',
  analysing: 'running',
  staged: 'staged',
  queued_remap: 'pending',
  remapping: 'running',
  queued_commit: 'pending',
  committing: 'running',
  committed: 'committed',
  failed: 'failed',
};
const DB_STATUS = {
  pending: 'pending',
  running: 'running',
  staged: 'succeeded',
  committed: 'succeeded',
  failed: 'failed',
} as const;

const BUSY: Phase[] = [
  'queued_analyse',
  'analysing',
  'queued_remap',
  'remapping',
  'queued_commit',
  'committing',
];
/** A busy job without any progress for this long belongs to a process that died. */
const STALE_MS = 30 * 60_000;
const MAX_ACTIVE = 3;
/** Analysed files that wait for the user. Their pictures lie unpacked on the disk for up to a week. */
const MAX_STAGED = 5;
const BATCH = 200;

const progressOf = (row: JobRow) => row.progress as unknown as Progress;
const reportOf = (row: JobRow) => row.report as unknown as Report | null;
const json = (v: unknown) => v as Record<string, unknown>;
const lock = (tx: Tx, key: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);

export function createImportService(ctx: AppContext, limits: ImportLimits = DEFAULT_LIMITS) {
  const { db, logger } = ctx;
  const files = createWorkspace(ctx);
  let lastSweep = 0;

  function sweepSometimes() {
    if (Date.now() - lastSweep < 3600_000) return;
    lastSweep = Date.now();
    files.sweep().catch((err: unknown) => logger.warn({ err }, 'import clean-up failed'));
  }

  // ---- state ------------------------------------------------------------------------------------

  const inPhase = (id: string, phases: Phase[]) =>
    and(eq(importJob.id, id), inArray(sql`${importJob.progress}->>'phase'`, phases));

  function phaseValues(progress: Omit<Progress, 'at'>) {
    const status = STATUS[progress.phase];
    return {
      status: DB_STATUS[status],
      progress: json({ ...progress, at: Date.now() }),
      finishedAt: status === 'committed' || status === 'failed' ? new Date() : null,
    };
  }

  /** Moves a job to another phase if it is still in one of `from`. Returns null when it is not. */
  async function move(
    conn: Db | Tx,
    id: string,
    from: Phase[],
    progress: Omit<Progress, 'at'>,
    extra: Partial<typeof importJob.$inferInsert> = {},
  ): Promise<JobRow | null> {
    const [row] = await conn
      .update(importJob)
      .set({ ...phaseValues(progress), ...extra })
      .where(inPhase(id, from))
      .returning();
    return row ?? null;
  }

  async function owned(userId: string, id: string): Promise<JobRow> {
    const [row] = await db
      .select()
      .from(importJob)
      .where(and(eq(importJob.id, id), eq(importJob.userId, userId)));
    if (!row) throw notFound('Import');
    return row;
  }

  function toDto(row: JobRow): ImportJob {
    const progress = progressOf(row);
    const counts = reportOf(row)?.counts;
    return {
      id: row.id,
      type: row.type,
      status: STATUS[progress.phase],
      filename: row.filename ?? '',
      rowCount: counts?.total ?? 0,
      errorCount: counts?.errors ?? 0,
      error: progress.error ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  function toDetail(row: JobRow): ImportJobDetail {
    const progress = progressOf(row);
    const report = reportOf(row);
    return {
      ...toDto(row),
      phase: progress.phase,
      progress: { done: progress.done, total: progress.total },
      format: report?.format ?? null,
      types: (report?.types ?? []).map(({ id, name, fields, notes }) => ({
        id,
        name,
        fields,
        notes,
      })),
      mapping: row.mapping,
      source: progress.source ?? null,
      counts: report?.counts ?? null,
      notices: report?.notices ?? [],
      recordings: report?.recordings ?? 0,
      reviews: report?.reviews ?? 0,
      images: Object.keys(report?.images ?? {}).length,
      result: report?.result ?? null,
    };
  }

  async function enqueue(id: string) {
    if (ctx.config.JOBS_ENABLED) {
      await ctx.jobs.enqueue(JOB_NAME, { jobId: id });
      return;
    }
    // Without a job queue (JOBS_ENABLED=false, used by e2e) the work runs in this process.
    setImmediate(() => {
      run(id).catch((err: unknown) => logger.error({ err, importJob: id }, 'import failed'));
    });
  }

  // ---- staging ----------------------------------------------------------------------------------

  const fieldMapOf = (type: JobRow['type'], mapping: unknown, row: SourceRow): FieldMap | null =>
    type === 'csv'
      ? (mapping as CsvImportMapping)
      : ((mapping as AnkiMapping).noteTypes[row.type] ?? null);

  async function existingLemmas(conn: Db | Tx, userId: string, lemmas: string[]) {
    const found = new Set<string>();
    const unique = [...new Set(lemmas)];
    for (let i = 0; i < unique.length; i += 1000) {
      const rows = await conn
        .selectDistinct({ lemma: note.lemmaNormalised })
        .from(note)
        .where(
          and(
            eq(note.ownerId, userId),
            isNull(note.deletedAt),
            inArray(note.lemmaNormalised, unique.slice(i, i + 1000)),
          ),
        );
      for (const r of rows) found.add(r.lemma);
    }
    return found;
  }

  /** The dry run: applies the mapping to every source row and looks for duplicates. Writes nothing. */
  async function stage(job: JobRow, mapping: unknown, source: SourceRow[]) {
    const rows: StagedRow[] = [];
    for (const [i, src] of source.entries()) {
      if (i % 500 === 499) await new Promise((r) => setImmediate(r));
      rows.push({ src, ...buildDraft(src, fieldMapOf(job.type, mapping, src)), duplicate: null });
    }
    const existing = await existingLemmas(
      db,
      job.userId,
      rows.flatMap((r) => (r.draft ? [r.draft.lemma] : [])),
    );
    const seen = new Set<string>();
    const counts: ImportCounts = {
      total: rows.length,
      ready: 0,
      duplicates: 0,
      errors: 0,
      warnings: 0,
    };
    for (const row of rows) {
      if (!row.draft) {
        counts.errors++;
        continue;
      }
      const key = duplicateKey(row.draft);
      row.duplicate = existing.has(row.draft.lemma) ? 'existing' : seen.has(key) ? 'file' : null;
      seen.add(key);
      if (row.duplicate) counts.duplicates++;
      else counts.ready++;
      if (row.warnings.length > 0) counts.warnings++;
    }
    return { rows, counts };
  }

  async function writeStaging(tx: Tx, jobId: string, rows: StagedRow[], header: SourceRow | null) {
    await tx.delete(importStaging).where(eq(importStaging.jobId, jobId));
    const values = rows.map((row) => ({
      jobId,
      row: json(row),
      status: row.draft ? 'pending' : 'error',
      error: row.error,
    }));
    if (header)
      values.unshift({
        jobId,
        row: json({ src: header, draft: null, error: null, warnings: [], duplicate: null }),
        status: 'header',
        error: null,
      });
    for (let i = 0; i < values.length; i += BATCH)
      await tx.insert(importStaging).values(values.slice(i, i + BATCH));
  }

  // ---- step: analyse ----------------------------------------------------------------------------

  async function analyse(job: JobRow) {
    const progress = progressOf(job);
    const run = randomUUID();
    const dir = path.join(files.jobDir(job.id), run);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    let kept = false;
    try {
      let source: SourceRow[];
      let mapping: unknown;
      let report: Omit<Report, 'counts'>;
      let header: SourceRow | null = null;
      let csvSource: CsvSource | undefined;
      if (job.type === 'csv') {
        const csv = await readCsv(
          await fs.readFile(files.uploadPath(job.id)),
          limits,
          progress.source,
        );
        csvSource = csv.source;
        const first = csv.rows[0]!;
        const previous = csvImportMappingSchema.safeParse(job.mapping);
        const map =
          previous.success && fitsColumns(previous.data, csv.columns)
            ? previous.data
            : suggestCsvMapping(first.text);
        mapping = map;
        header = map.hasHeader ? first : null;
        source = map.hasHeader ? csv.rows.slice(1) : csv.rows;
        report = {
          notices: csv.notices,
          types: [csvType(first, csv.columns, map.hasHeader, source.length)],
          format: 'csv',
          recordings: 0,
          reviews: 0,
          images: {},
        };
      } else {
        const pkg = await readAnkiPackage(
          files.uploadPath(job.id),
          dir,
          limits,
          async (done, total) => {
            await move(db, job.id, ['analysing'], { ...progress, phase: 'analysing', done, total });
          },
        );
        source = pkg.rows;
        mapping = withImageFields(suggestAnkiMapping(pkg.types), pkg.rows);
        report = {
          notices: pkg.notices,
          types: pkg.types,
          format: pkg.format,
          recordings: 0,
          reviews: source.reduce(
            (n, r) => n + r.cards.reduce((m, c) => m + c.reviews.length, 0),
            0,
          ),
          images: pkg.images,
          run,
        };
      }
      if (source.length === 0) throw new ImportError('The file has no notes to import.');
      report.recordings = source.filter((r) => r.sounds.some(Boolean)).length;
      const { rows, counts } = await stage(job, mapping, source);
      await db.transaction(async (tx) => {
        await lock(tx, `import:${job.id}`);
        const moved = await move(
          tx,
          job.id,
          ['analysing'],
          {
            phase: 'staged',
            done: counts.total,
            total: counts.total,
            ...(csvSource && { source: csvSource }),
          },
          { mapping: json(mapping), report: json({ ...report, counts }) },
        );
        if (!moved) return; // another delivery finished first, or the job was discarded
        await writeStaging(tx, job.id, rows, header);
        kept = true;
      });
    } finally {
      if (!kept || job.type === 'csv') await fs.rm(dir, { recursive: true, force: true });
    }
  }

  // ---- step: remap ------------------------------------------------------------------------------

  async function remap(job: JobRow) {
    const report = reportOf(job)!;
    const staged = await db
      .select()
      .from(importStaging)
      .where(eq(importStaging.jobId, job.id))
      .orderBy(asc(importStaging.id));
    let source = staged.map((s) => (s.row as unknown as StagedRow).src);
    let header: SourceRow | null = null;
    let types = report.types;
    if (job.type === 'csv') {
      const map = job.mapping as unknown as CsvImportMapping;
      const first = source[0]!;
      if (map.hasHeader) {
        header = first;
        source = source.slice(1);
      }
      types = [csvType(first, types[0]!.fields.length, map.hasHeader, source.length)];
    }
    const { rows, counts } = await stage(job, job.mapping, source);
    await db.transaction(async (tx) => {
      await lock(tx, `import:${job.id}`);
      const moved = await move(
        tx,
        job.id,
        ['remapping'],
        {
          ...progressOf(job),
          phase: 'staged',
          done: counts.total,
          total: counts.total,
          error: null,
        },
        { report: json({ ...report, types, counts }) },
      );
      if (moved) await writeStaging(tx, job.id, rows, header);
    });
  }

  // ---- step: commit -----------------------------------------------------------------------------

  async function commit(job: JobRow) {
    const progress = progressOf(job);
    const options = progress.commit!;
    const report = reportOf(job)!;
    const settings = await ctx.services.settings.get(job.userId);
    const scheduler = await getScheduler({ desiredRetention: settings.desiredRetention });
    const directions = cardDirections(job, report.types);
    const copied: string[] = [];
    let committed = false;
    await files.ensureImportedDir();

    try {
      committed = await db.transaction(async (tx) => {
        // One commit per user at a time, so two imports cannot both add the same word.
        await lock(tx, `import-user:${job.userId}`);
        await lock(tx, `import:${job.id}`);
        const [current] = await tx
          .select({ id: importJob.id })
          .from(importJob)
          .where(inPhase(job.id, ['committing']));
        if (!current) return false;
        const [target] = await tx
          .select()
          .from(deck)
          .where(
            and(eq(deck.id, options.deckId), eq(deck.ownerId, job.userId), isNull(deck.deletedAt)),
          )
          .for('update');
        if (!target) throw new ImportError('The chosen deck no longer exists. Pick another deck.');

        const result: ImportResult = {
          imported: 0,
          duplicates: 0,
          errors: report.counts.errors,
          images: 0,
          reviews: 0,
          reviewsSkipped: 0,
        };
        const assets = new Map<string, string>();
        const seen = new Set<string>();
        let after = 0;
        let done = 0;
        for (;;) {
          const batch = await tx
            .select()
            .from(importStaging)
            .where(
              and(
                eq(importStaging.jobId, job.id),
                eq(importStaging.status, 'pending'),
                gt(importStaging.id, after),
              ),
            )
            .orderBy(asc(importStaging.id))
            .limit(BATCH);
          if (batch.length === 0) break;
          after = batch.at(-1)!.id;
          await commitBatch(tx, batch);
          done += batch.length;
          // Outside the transaction, so the user sees it move.
          await move(db, job.id, ['committing'], {
            ...progress,
            phase: 'committing',
            done,
            total: report.counts.total - report.counts.errors,
          });
        }

        const moved = await move(
          tx,
          job.id,
          ['committing'],
          { phase: 'committed', done, total: done },
          { report: json({ ...report, images: {}, result }) },
        );
        if (!moved) throw new Error('import job disappeared during commit');
        return true;

        async function commitBatch(tx: Tx, batch: StagingRow[]) {
          const items = batch.map((s) => {
            const row = s.row as unknown as StagedRow;
            return { id: s.id, row, draft: row.draft! };
          });
          const existing = options.skipDuplicates
            ? await existingLemmasBefore(
                tx,
                items.map((i) => i.draft.lemma),
              )
            : new Set<string>();
          const skipped: number[] = [];
          const fresh = items.filter(({ id, draft }) => {
            const key = duplicateKey(draft);
            const duplicate =
              options.skipDuplicates && (existing.has(draft.lemma) || seen.has(key));
            seen.add(key);
            if (duplicate) skipped.push(id);
            return !duplicate;
          });
          result.duplicates += skipped.length;
          if (skipped.length > 0)
            await tx
              .update(importStaging)
              .set({ status: 'skipped' })
              .where(inArray(importStaging.id, skipped));
          if (fresh.length === 0) return;

          const notes: (typeof note.$inferInsert)[] = [];
          const examples: (typeof noteExample.$inferInsert)[] = [];
          const cards: (typeof card.$inferInsert)[] = [];
          const logs: (typeof reviewLog.$inferInsert)[] = [];
          for (const { row, draft } of fresh) {
            const noteId = randomUUID();
            const imageAssetId = draft.image ? await importImage(tx, draft) : null;
            notes.push(noteValues(job, target!.id, noteId, draft, imageAssetId));
            if (draft.example)
              examples.push({
                noteId,
                german: draft.example.german,
                english: draft.example.english,
                source: 'import',
                licence: draft.example.licence,
                position: 0,
              });
            const history = options.importHistory
              ? replayCards(row.src, directions, scheduler, settings.leechThreshold)
              : { cards: new Map<Direction, ReplayedCard>(), skipped: 0 };
            result.reviewsSkipped += history.skipped;
            const wanted: Direction[] = ['en_to_de'];
            if (target!.reverseEnabled || history.cards.has('de_to_en')) wanted.push('de_to_en');
            for (const direction of wanted) {
              const id = randomUUID();
              const replayed = history.cards.get(direction);
              cards.push({
                id,
                noteId,
                ownerId: job.userId,
                direction,
                ...(replayed && {
                  ...cardColumns(replayed.memory),
                  isLeech: replayed.leech,
                  suspended: replayed.suspended,
                }),
              });
              for (const log of replayed?.logs ?? [])
                logs.push({
                  ...log,
                  userId: job.userId,
                  cardId: id,
                  clientReviewId: randomUUID(),
                  device: 'anki-import',
                });
            }
          }
          await tx.insert(note).values(notes);
          if (examples.length > 0) await tx.insert(noteExample).values(examples);
          await tx.insert(card).values(cards);
          for (let i = 0; i < logs.length; i += BATCH)
            await tx.insert(reviewLog).values(logs.slice(i, i + BATCH));
          await tx.delete(importStaging).where(
            inArray(
              importStaging.id,
              fresh.map((f) => f.id),
            ),
          );
          result.imported += fresh.length;
          result.reviews += logs.filter((l) => l.kind === 'import').length;
        }

        /** Words the user had before this import; words added by it are covered by `seen`. */
        async function existingLemmasBefore(tx: Tx, lemmas: string[]) {
          const rows = await tx
            .selectDistinct({ lemma: note.lemmaNormalised })
            .from(note)
            .where(
              and(
                eq(note.ownerId, job.userId),
                isNull(note.deletedAt),
                inArray(note.lemmaNormalised, lemmas),
                sql`not (${note.sources} @> ${JSON.stringify([{ type: 'import', jobId: job.id }])}::jsonb)`,
              ),
            );
          return new Set(rows.map((r) => r.lemma));
        }

        async function importImage(tx: Tx, draft: DraftNote): Promise<string | null> {
          const key = draft.image!;
          const known = assets.get(key);
          if (known) return known;
          const image = Object.hasOwn(report.images, key) ? report.images[key] : undefined;
          if (!image || !report.run || !/^\d+$/.test(key)) return null;
          const stored = `imported/${randomUUID()}.${image.ext}`;
          const file = files.importedPath(stored)!;
          copied.push(file);
          await fs.copyFile(path.join(files.jobDir(job.id), report.run, key), file);
          const id = randomUUID();
          const licence = classifyLicence(draft.licence);
          await tx.insert(mediaAsset).values({
            id,
            ownerId: job.userId, // private: never offered to or copied by anyone else
            type: 'image',
            provider: 'anki-import',
            originalUrl: `/api/imports/media/${id}`,
            storedPath: stored,
            mime: image.mime,
            licence: licence?.licence ?? 'Unknown (imported from Anki)',
            licenceUrl: licence?.licenceUrl ?? null,
            ncLicence: licence?.nc ?? false,
            attribution: draft.licence,
            altText: `Picture for "${draft.english.slice(0, 200)}"`,
            cachingAllowed: false,
          });
          assets.set(key, id);
          result.images++;
          return id;
        }
      });
    } finally {
      if (!committed) for (const f of copied) await fs.rm(f, { force: true });
    }
    if (committed) {
      await files.removeJob(job.id);
      // Until Postgres looks at the new rows by itself (about a minute), the study queue would take seconds.
      await db
        .execute(sql`analyze note, note_example, card, review_log`)
        .catch((err: unknown) => logger.warn({ err }, 'statistics not refreshed after an import'));
    }
  }

  // ---- job handler ------------------------------------------------------------------------------

  const STEPS: { from: Phase[]; phase: Phase; work: (job: JobRow) => Promise<void> }[] = [
    { from: ['queued_analyse', 'analysing'], phase: 'analysing', work: analyse },
    { from: ['queued_remap', 'remapping'], phase: 'remapping', work: remap },
    { from: ['queued_commit', 'committing'], phase: 'committing', work: commit },
  ];

  async function run(jobId: string): Promise<void> {
    sweepSometimes();
    const [found] = await db.select().from(importJob).where(eq(importJob.id, jobId));
    const step = found && STEPS.find((s) => s.from.includes(progressOf(found).phase));
    if (!step) return; // finished, discarded, or a repeated delivery
    const job = await move(db, jobId, step.from, {
      ...progressOf(found),
      phase: step.phase,
      error: null,
    });
    if (!job) return;
    try {
      await step.work(job);
    } catch (err) {
      const known = err instanceof ImportError;
      if (!known) logger.error({ err, importJob: jobId, phase: step.phase }, 'import step failed');
      const message = known
        ? err.message
        : 'Something went wrong on the server. Nothing was imported. Please try again.';
      const progress = progressOf(job);
      if (step.phase === 'analysing') {
        await move(db, jobId, ['analysing'], { ...progress, phase: 'failed', error: message });
        await files.removeJob(jobId);
      } else {
        // The transaction was rolled back, so the staged rows are intact and the user can retry.
        await move(db, jobId, [step.phase], { ...progress, phase: 'staged', error: message });
      }
    }
  }

  // ---- API --------------------------------------------------------------------------------------

  return {
    run,
    sweep: files.sweep.bind(files),

    async create(
      userId: string,
      input: { type: JobRow['type']; filename: string },
      body: Buffer,
    ): Promise<ImportJobDetail> {
      sweepSometimes();
      if (input.type === 'csv' && body.length > limits.maxCsvBytes)
        throw new HttpError(
          413,
          'Content Too Large',
          `CSV files can be up to ${limits.maxCsvBytes / 1024 / 1024} MB.`,
        );
      if (input.type === 'apkg' && (body.length < 22 || body.readUInt32BE(0) !== 0x504b0304))
        throw badRequest('This is not an Anki package (.apkg).');
      const id = randomUUID();
      const row = await db.transaction(async (tx) => {
        await lock(tx, `import-user:${userId}:new`);
        const [active] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(importJob)
          .where(
            and(
              eq(importJob.userId, userId),
              inArray(sql`${importJob.progress}->>'phase'`, BUSY),
              sql`(${importJob.progress}->>'at')::bigint > ${Date.now() - STALE_MS}`,
            ),
          );
        if ((active?.n ?? 0) >= MAX_ACTIVE)
          throw new HttpError(
            429,
            'Too Many Requests',
            'Several imports are still running. Wait until they are finished.',
          );
        const [staged] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(importJob)
          .where(
            and(eq(importJob.userId, userId), eq(sql`${importJob.progress}->>'phase'`, 'staged')),
          );
        if ((staged?.n ?? 0) >= MAX_STAGED)
          throw new HttpError(
            429,
            'Too Many Requests',
            'Several analysed files are waiting. Import or discard one of them first.',
          );
        const [created] = await tx
          .insert(importJob)
          .values({
            id,
            userId,
            type: input.type,
            filename: input.filename,
            ...phaseValues({ phase: 'queued_analyse', done: 0, total: 0 }),
          })
          .returning();
        await files.saveUpload(id, body);
        return created!;
      });
      try {
        await enqueue(id);
      } catch (err) {
        await db.delete(importJob).where(eq(importJob.id, id));
        await files.removeJob(id);
        throw err;
      }
      return toDetail(row);
    },

    async list(userId: string): Promise<ImportJob[]> {
      const rows = await db
        .select()
        .from(importJob)
        .where(eq(importJob.userId, userId))
        // Files that still wait for the user must be reachable: only a few of them are allowed at a time.
        .orderBy(sql`(${importJob.progress}->>'phase' = 'staged') desc`, desc(importJob.createdAt))
        .limit(10);
      return rows.map(toDto);
    },

    async get(userId: string, id: string) {
      return toDetail(await owned(userId, id));
    },

    async rows(userId: string, id: string, query: z.infer<typeof rowsQuerySchema>) {
      await owned(userId, id);
      const duplicate = sql`(${importStaging.row}->>'duplicate' is not null or ${importStaging.status} = 'skipped')`;
      const filters = {
        all: undefined,
        ready: and(eq(importStaging.status, 'pending'), sql`not (${duplicate})`),
        duplicate: and(notInArray(importStaging.status, ['error']), duplicate),
        error: eq(importStaging.status, 'error'),
        warning: and(
          notInArray(importStaging.status, ['error']),
          sql`jsonb_array_length(${importStaging.row}->'warnings') > 0`,
        ),
      };
      const where = and(
        eq(importStaging.jobId, id),
        notInArray(importStaging.status, ['header']),
        filters[query.filter],
      );
      const [count] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(importStaging)
        .where(where);
      const rows = await db
        .select()
        .from(importStaging)
        .where(where)
        .orderBy(asc(importStaging.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize);
      return {
        items: rows.map(toPreview),
        total: count?.n ?? 0,
        page: query.page,
        pageSize: query.pageSize,
      };
    },

    /** Rows that need attention or were left out, for the downloadable report. */
    async problemRows(userId: string, id: string) {
      await owned(userId, id);
      const rows = await db
        .select()
        .from(importStaging)
        .where(and(eq(importStaging.jobId, id), notInArray(importStaging.status, ['header'])))
        .orderBy(asc(importStaging.id));
      return rows.map(toPreview).filter((r) => r.problems.length > 0);
    },

    async remap(userId: string, id: string, input: z.infer<typeof remapSchema>) {
      const job = await owned(userId, id);
      const report = reportOf(job);
      const progress = progressOf(job);
      if (progress.phase !== 'staged' || !report) throw notStaged();
      let mapping: unknown;
      if (job.type === 'csv') {
        const map = csvImportMappingSchema.parse(input.mapping);
        if (!input.source && !fitsColumns(map, report.types[0]!.fields.length))
          throw badRequest('The mapping names a column that the file does not have.');
        mapping = map;
      } else {
        const map = ankiMappingSchema.parse(input.mapping);
        for (const [type, fields] of Object.entries(map.noteTypes)) {
          const known = report.types.find((t) => t.id === type);
          if (!known) throw badRequest('The mapping names an unknown note type.');
          if (fields && !fitsColumns(fields, known.fields.length))
            throw badRequest('The mapping names a field that the note type does not have.');
        }
        mapping = map;
      }
      const reread =
        input.source &&
        job.type === 'csv' &&
        (input.source.delimiter !== progress.source?.delimiter ||
          input.source.encoding !== progress.source?.encoding);
      const moved = await move(
        db,
        id,
        ['staged'],
        {
          ...progress,
          phase: reread ? 'queued_analyse' : 'queued_remap',
          done: 0,
          error: null,
          ...(reread && { source: input.source! }),
        },
        { mapping: json(mapping) },
      );
      if (!moved) throw notStaged();
      await enqueueOr(id, progress);
      return toDetail(moved);
    },

    async commit(userId: string, id: string, input: CommitInput) {
      const job = await owned(userId, id);
      const progress = progressOf(job);
      await ctx.services.notes.ownedDeck(userId, input.deckId);
      if (progress.phase !== 'staged') throw notStaged();
      const moved = await move(db, id, ['staged'], {
        ...progress,
        phase: 'queued_commit',
        done: 0,
        error: null,
        commit: input,
      });
      if (!moved) throw notStaged();
      await enqueueOr(id, progress);
      return toDetail(moved);
    },

    /** Forgets an import. Imported notes stay; an import that is being processed cannot be removed. */
    async remove(userId: string, id: string) {
      await owned(userId, id);
      const res = await db
        .delete(importJob)
        .where(
          and(
            eq(importJob.id, id),
            eq(importJob.userId, userId),
            sql`(${notInArray(sql`${importJob.progress}->>'phase'`, BUSY)} or (${importJob.progress}->>'at')::bigint < ${Date.now() - STALE_MS})`,
          ),
        )
        .returning({ id: importJob.id });
      if (res.length === 0)
        throw new HttpError(409, 'Conflict', 'This import is still being processed.');
      await files.removeJob(id);
    },

    /** An imported picture, for its owner only. */
    async mediaFile(userId: string, assetId: string) {
      const [asset] = await db
        .select()
        .from(mediaAsset)
        .where(
          and(
            eq(mediaAsset.id, assetId),
            eq(mediaAsset.ownerId, userId),
            eq(mediaAsset.provider, 'anki-import'),
          ),
        );
      const file = asset?.storedPath ? files.importedPath(asset.storedPath) : null;
      if (!asset?.mime || !file) throw notFound('File');
      const body = await fs.readFile(file).catch(() => null);
      if (!body) throw notFound('File');
      return { body, mime: asset.mime };
    },
  };

  /** Queues the next step; if the queue is down the job returns to its earlier state. */
  async function enqueueOr(id: string, previous: Progress) {
    try {
      await enqueue(id);
    } catch (err) {
      await move(db, id, ['queued_analyse', 'queued_remap', 'queued_commit'], previous);
      throw err;
    }
  }
}

export type ImportService = ReturnType<typeof createImportService>;

// ---- pure helpers ---------------------------------------------------------------------------------

type Direction = 'en_to_de' | 'de_to_en';

const notStaged = () =>
  new HttpError(409, 'Conflict', 'This import is not ready for that step. Reload its status.');

/** Same word AND same meaning inside one file. "Bank" (bench) and "Bank" (bank) are two notes. */
const duplicateKey = (d: DraftNote) => `${d.lemma}\u0000${d.english.toLocaleLowerCase('en')}`;

const fitsColumns = (map: Record<string, unknown>, count: number) =>
  Object.values(map).every((v) => typeof v !== 'number' || v < count);

function csvType(first: SourceRow, columns: number, hasHeader: boolean, notes: number): SourceType {
  return {
    id: 'csv',
    name: 'Columns',
    fields: Array.from({ length: columns }, (_, i) => {
      const name = hasHeader ? first.text[i]?.slice(0, 100) : '';
      return name || `Column ${i + 1}`;
    }),
    templates: [],
    notes,
  };
}

/** When no field is named like a picture field, the field with the most pictures is suggested. */
function withImageFields(mapping: AnkiMapping, rows: readonly SourceRow[]): AnkiMapping {
  const counts = new Map<string, number[]>();
  for (const row of rows)
    row.images.forEach((image, i) => {
      if (!image) return;
      const list = counts.get(row.type) ?? [];
      list[i] = (list[i] ?? 0) + 1;
      counts.set(row.type, list);
    });
  for (const [type, map] of Object.entries(mapping.noteTypes)) {
    const list = counts.get(type);
    if (!map || map.image !== undefined || !list) continue;
    let best = -1;
    list.forEach((n, i) => {
      if (n > (list[best] ?? 0)) best = i;
    });
    if (best >= 0) map.image = best;
  }
  return mapping;
}

function toPreview(s: StagingRow) {
  const { src, draft, error, warnings, duplicate } = s.row as unknown as StagedRow;
  const problems = [...(error ? [error] : []), ...warnings];
  if (duplicate === 'existing') problems.unshift('You already have a note for this word.');
  if (duplicate === 'file')
    problems.unshift('The same word and translation appear earlier in the file.');
  return {
    rowNumber: src.n,
    german: draft?.german ?? src.text[0]?.slice(0, 500) ?? '', // of a refused row: its first two cells
    english: draft?.english ?? src.text[1]?.slice(0, 500) ?? '',
    article: draft?.article ?? null,
    plural: draft?.plural ?? null,
    example: draft?.example?.german ?? null,
    hasImage: Boolean(draft?.image),
    status: error
      ? ('error' as const)
      : s.status === 'skipped' || duplicate
        ? ('duplicate' as const)
        : ('ready' as const),
    problems,
  };
}

function noteValues(
  job: JobRow,
  deckId: string,
  id: string,
  draft: DraftNote,
  imageAssetId: string | null,
): typeof note.$inferInsert {
  const reference = `import:${job.type}`;
  return {
    id,
    ownerId: job.userId,
    deckId,
    inputType: inputTypeOf(draft.wordType),
    german: draft.german,
    english: draft.english,
    article: draft.article,
    plural: draft.plural,
    wordType: draft.wordType,
    usageNotes: draft.usageNotes,
    tags: draft.tags,
    // Same shape as FieldProvenance in @gvs/shared. A flagged field carries its warning; confidence 0 = no value.
    fieldMeta: Object.fromEntries(
      Object.entries(draft.flags).map(([field, warning]) => [
        field,
        { source: 'user', confidence: 0, warnings: [warning], reference },
      ]),
    ),
    sources: [
      {
        type: 'import',
        format: job.type,
        file: job.filename,
        jobId: job.id,
        licence: draft.licence,
      },
    ],
    imageAssetId,
    lemmaNormalised: draft.lemma,
  };
}

/** Card direction by note type and card ordinal, from the fields the question side shows. */
function cardDirections(job: JobRow, types: SourceType[]): Map<string, Direction> {
  const out = new Map<string, Direction>();
  if (job.type !== 'apkg') return out;
  const mapping = job.mapping as unknown as AnkiMapping;
  for (const type of types) {
    const map = mapping.noteTypes[type.id];
    if (!map) continue;
    for (const t of type.templates) {
      const german = t.refs.includes(map.german);
      const english = t.refs.includes(map.english);
      if (german !== english) out.set(`${type.id}:${t.ord}`, german ? 'de_to_en' : 'en_to_de');
    }
  }
  return out;
}

interface ReplayedCard {
  memory: CardMemory;
  leech: boolean;
  suspended: boolean;
  logs: Pick<
    typeof reviewLog.$inferInsert,
    'kind' | 'rating' | 'reviewedAt' | 'durationMs' | 'stateBefore' | 'stateAfter'
  >[];
}

/** Rebuilds the FSRS state of a note's cards from their Anki reviews, event by event. */
export function replayCards(
  src: SourceRow,
  directions: Map<string, Direction>,
  scheduler: StudyScheduler,
  leechThreshold: number,
): { cards: Map<Direction, ReplayedCard>; skipped: number } {
  const cards = new Map<Direction, ReplayedCard>();
  let skipped = 0;
  for (const c of src.cards) {
    const direction = directions.get(`${src.type}:${c.ord}`);
    if (!direction || cards.has(direction)) {
      skipped += c.reviews.length;
      continue;
    }
    if (c.reviews.length === 0 && !c.suspended) continue;
    let memory = newMemory(new Date(c.reviews[0]?.[0] ?? Date.now()));
    let leech = false;
    const logs: ReplayedCard['logs'] = [];
    for (const [at, rating, durationMs] of c.reviews) {
      const reviewedAt = new Date(at);
      const before = { ...memory, isLeech: leech };
      memory = rating ? scheduler.review(memory, rating, reviewedAt) : newMemory(reviewedAt);
      leech = leechAfter(leech, memory, leechThreshold);
      logs.push({
        kind: rating ? 'import' : 'manual_reset',
        rating,
        reviewedAt,
        durationMs,
        stateBefore: before,
        stateAfter: { ...memory, isLeech: leech },
      });
    }
    cards.set(direction, { memory, leech, suspended: c.suspended, logs });
  }
  return { cards, skipped };
}

function cardColumns(m: CardMemory) {
  return { ...m, due: new Date(m.due), lastReview: m.lastReview ? new Date(m.lastReview) : null };
}
