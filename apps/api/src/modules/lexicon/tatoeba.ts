/**
 * Tatoeba export importer (RESEARCH §3). Keeps German sentences that have an English translation, with the author;
 * audio rows WITHOUT a licence are dropped (they may not be reused outside Tatoeba), CC BY-NC audio is kept and
 * flagged `ncLicence`.
 */
import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { tatoebaSentence } from '../../db/schema.js';
import type { tatoebaAudio } from '../../db/schema.js';
import { toLines } from './lines.js';
import type { LineSource } from './lines.js';
import { pgArray } from './sql.js';
import type { ImportOptions } from './types.js';

export interface TatoebaImportOptions extends ImportOptions {
  /** deu_sentences_detailed.tsv: id, lang, text, username, date added, date modified */
  sentences?: LineSource;
  /** eng_sentences_detailed.tsv (or eng_sentences.tsv): id, lang, text [, username ...] */
  english?: LineSource;
  /** deu-eng_links.tsv: deu_id, eng_id */
  links?: LineSource;
  /** deu_sentences_with_audio.tsv: sentence id, audio id, username, license, attribution URL */
  audio?: LineSource;
}

export interface TatoebaImportStats {
  linkRows: number;
  sentencesRead: number;
  sentences: number;
  translations: number;
  audioRead: number;
  audio: number;
  audioNc: number;
  audioDroppedNoLicence: number;
  audioDroppedNoAuthor: number;
  audioDroppedNoSentence: number;
  malformed: number;
  [k: string]: number;
}

/** Tatoeba exports use \N for NULL. */
const field = (v: string | undefined): string | null => {
  const t = (v ?? '').trim();
  return t === '' || t === '\\N' ? null : t;
};

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
export const countWords = (text: string) =>
  Math.max(1, Math.min(32767, (text.match(WORD) ?? []).length));

/** CC BY-NC (any NC variant) is non-commercial only. */
export const isNcLicence = (licence: string) => /(^|[^a-z])nc([^a-z]|$)/i.test(licence);

export async function importTatoeba(
  db: Db,
  opts: TatoebaImportOptions,
): Promise<TatoebaImportStats> {
  const batchSize = opts.batchSize ?? 2000;
  const stats: TatoebaImportStats = {
    linkRows: 0,
    sentencesRead: 0,
    sentences: 0,
    translations: 0,
    audioRead: 0,
    audio: 0,
    audioNc: 0,
    audioDroppedNoLicence: 0,
    audioDroppedNoAuthor: 0,
    audioDroppedNoSentence: 0,
    malformed: 0,
  };
  const progress = (phase: string) => opts.onProgress?.({ phase, lines: 0, stats: { ...stats } });
  const aborted = () => {
    if (opts.signal?.aborted) throw new Error('Import aborted');
  };

  // eng id → German sentence id. The translation table is keyed by the English id, so each English sentence is
  // attached to ONE German sentence (the lowest id; deterministic).
  const engToDeu = new Map<number, number>();
  if (opts.links) {
    for await (const line of toLines(opts.links)) {
      aborted();
      const [a, b] = line.split('\t');
      const deu = Number(a);
      const eng = Number(b);
      if (!Number.isInteger(deu) || !Number.isInteger(eng) || deu <= 0 || eng <= 0) {
        stats.malformed += 1;
        continue;
      }
      stats.linkRows += 1;
      const current = engToDeu.get(eng);
      if (current === undefined || deu < current) engToDeu.set(eng, deu);
    }
  }
  const keepDeu = new Set(engToDeu.values());

  if (opts.sentences) {
    let batch: { id: number; text: string; author: string | null; wordCount: number }[] = [];
    const flush = async () => {
      if (batch.length === 0) return;
      const rows = batch;
      batch = [];
      await db
        .insert(tatoebaSentence)
        .values(rows)
        .onConflictDoUpdate({
          target: tatoebaSentence.id,
          set: {
            text: sql.raw('excluded.text'),
            author: sql.raw('excluded.author'),
            wordCount: sql.raw('excluded.word_count'),
          },
        });
      stats.sentences += rows.length;
    };
    for await (const line of toLines(opts.sentences)) {
      aborted();
      const cols = line.split('\t');
      const id = Number(cols[0]);
      const text = (cols[2] ?? '').trim();
      if (cols.length < 3 || !Number.isInteger(id) || id <= 0 || !text) {
        if (line.trim()) stats.malformed += 1;
        continue;
      }
      if (cols[1] !== 'deu') continue;
      stats.sentencesRead += 1;
      if (!keepDeu.has(id)) continue; // no English translation
      batch.push({ id, text, author: field(cols[3]), wordCount: countWords(text) });
      if (batch.length >= batchSize) {
        await flush();
        progress('tatoeba-sentences');
      }
    }
    await flush();
    progress('tatoeba-sentences');
  }

  if (opts.english) {
    let batch: { id: number; sentenceId: number; text: string; author: string | null }[] = [];
    const flush = async () => {
      if (batch.length === 0) return;
      const rows = batch;
      batch = [];
      // Only for German sentences that were imported (foreign key).
      const res = await db.execute(sql`
        insert into tatoeba_translation (id, sentence_id, text, author)
        select v.id, v.sid, v.text, v.author
        from unnest(
          ${pgArray(
            rows.map((r) => r.id),
            'int',
          )},
          ${pgArray(
            rows.map((r) => r.sentenceId),
            'int',
          )},
          ${pgArray(
            rows.map((r) => r.text),
            'text',
          )},
          ${pgArray(
            rows.map((r) => r.author),
            'text',
          )}
        ) as v(id, sid, text, author)
        where exists (select 1 from tatoeba_sentence s where s.id = v.sid)
        on conflict (id) do update
          set sentence_id = excluded.sentence_id, text = excluded.text, author = excluded.author
      `);
      stats.translations += res.rowCount ?? 0;
    };
    for await (const line of toLines(opts.english)) {
      aborted();
      const cols = line.split('\t');
      const id = Number(cols[0]);
      const text = (cols[2] ?? '').trim();
      if (cols.length < 3 || !Number.isInteger(id) || id <= 0 || !text) {
        if (line.trim()) stats.malformed += 1;
        continue;
      }
      const sentenceId = engToDeu.get(id);
      if (sentenceId === undefined) continue;
      batch.push({ id, sentenceId, text, author: field(cols[3]) });
      if (batch.length >= batchSize) {
        await flush();
        progress('tatoeba-translations');
      }
    }
    await flush();
    progress('tatoeba-translations');
  }

  if (opts.audio) {
    let batch: (typeof tatoebaAudio.$inferInsert)[] = [];
    // Sentence ids that exist in the database (audio only makes sense for imported sentences).
    for await (const line of toLines(opts.audio)) {
      aborted();
      const cols = line.split('\t');
      const sentenceId = Number(cols[0]);
      const audioId = Number(cols[1]);
      if (cols.length < 2 || !Number.isInteger(sentenceId) || !Number.isInteger(audioId)) {
        if (line.trim()) stats.malformed += 1;
        continue;
      }
      stats.audioRead += 1;
      const licence = field(cols[3]);
      if (!licence) {
        stats.audioDroppedNoLicence += 1; // empty licence: not reusable outside Tatoeba
        continue;
      }
      const author = field(cols[2]);
      if (!author) {
        stats.audioDroppedNoAuthor += 1;
        continue;
      }
      const nc = isNcLicence(licence);
      if (nc) stats.audioNc += 1;
      batch.push({
        id: audioId,
        sentenceId,
        author,
        licence,
        attributionUrl: field(cols[4]),
        ncLicence: nc,
      });
      if (batch.length >= batchSize) {
        await flushAudio(db, batch, stats);
        batch = [];
        progress('tatoeba-audio');
      }
    }
    await flushAudio(db, batch, stats);
    progress('tatoeba-audio');
  }
  // Without fresh statistics the first lookups after a bulk load get slow query plans.
  await db.execute(sql`analyze tatoeba_sentence, tatoeba_translation, tatoeba_audio`);
  return stats;
}

/** Inserts audio rows whose sentence exists; others are counted as dropped. */
async function flushAudio(
  db: Db,
  rows: (typeof tatoebaAudio.$inferInsert)[],
  stats: TatoebaImportStats,
) {
  if (rows.length === 0) return;
  const res = await db.execute(sql`
    insert into tatoeba_audio (id, sentence_id, author, licence, attribution_url, nc_licence)
    select v.id, v.sid, v.author, v.licence, v.url, v.nc
    from unnest(
      ${pgArray(
        rows.map((r) => r.id),
        'int',
      )},
      ${pgArray(
        rows.map((r) => r.sentenceId),
        'int',
      )},
      ${pgArray(
        rows.map((r) => r.author),
        'text',
      )},
      ${pgArray(
        rows.map((r) => r.licence),
        'text',
      )},
      ${pgArray(
        rows.map((r) => r.attributionUrl ?? null),
        'text',
      )},
      ${pgArray(
        rows.map((r) => r.ncLicence ?? false),
        'boolean',
      )}
    ) as v(id, sid, author, licence, url, nc)
    where exists (select 1 from tatoeba_sentence s where s.id = v.sid)
    on conflict (id) do update
      set sentence_id = excluded.sentence_id, author = excluded.author, licence = excluded.licence,
          attribution_url = excluded.attribution_url, nc_licence = excluded.nc_licence
  `);
  const inserted = res.rowCount ?? 0;
  stats.audio += inserted;
  stats.audioDroppedNoSentence += rows.length - inserted;
}
