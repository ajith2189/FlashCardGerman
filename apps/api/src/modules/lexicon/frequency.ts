/**
 * Word-frequency list importer. Supported formats: Leipzig Corpora `*-words.txt` (id TAB word TAB frequency) and
 * hermitdave FrequencyWords (`word count`). No openly licensed German CEFR list exists (ADR-012), so the band is a
 * frequency band and the CEFR level derived from it is ALWAYS an estimate.
 */
import { eq, inArray, sql } from 'drizzle-orm';
import type { CefrLevel } from '@gvs/shared';
import { cleanText, normalizeLemma } from '@gvs/shared';
import type { Db } from '../../db/client.js';
import { dictionaryEntry, dictionaryForm, wordFrequency } from '../../db/schema.js';
import { toLines } from './lines.js';
import type { LineSource } from './lines.js';
import type { ImportOptions } from './types.js';

/** Upper rank limit of each band (band 1 = most frequent). The CEFR mapping is a heuristic, not a standard. */
export const BAND_LIMITS = [700, 1500, 3000, 6000, 12000] as const;
export const BAND_CEFR: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export function bandForRank(rank: number): number {
  const i = BAND_LIMITS.findIndex((limit) => rank <= limit);
  return i === -1 ? BAND_LIMITS.length + 1 : i + 1;
}

/** Estimated CEFR level for a frequency band. Always label it "estimated" in the UI. */
export function estimatedCefr(band: number): { level: CefrLevel; estimated: true } {
  return { level: BAND_CEFR[Math.min(Math.max(band, 1), BAND_CEFR.length) - 1]!, estimated: true };
}

export interface FrequencyImportOptions extends ImportOptions {
  source: LineSource;
  /** Name stored in word_frequency.source, e.g. "leipzig-deu_news_2025_1M". */
  sourceName: string;
  format?: 'auto' | 'leipzig' | 'hermit';
  /** Read at most this many list rows (lists are sorted by frequency). Default 100000. */
  limit?: number;
  /** Map inflected forms to their lemma using dictionary_form (only when the mapping is unambiguous). */
  lemmatise?: boolean;
}

export interface FrequencyImportStats {
  lines: number;
  malformed: number;
  skippedTokens: number;
  words: number;
  lemmatised: number;
  [k: string]: number;
}

const TOKEN = /^\p{L}[\p{L}'’-]*$/u;

export async function importFrequency(
  db: Db,
  opts: FrequencyImportOptions,
): Promise<FrequencyImportStats> {
  const stats: FrequencyImportStats = {
    lines: 0,
    malformed: 0,
    skippedTokens: 0,
    words: 0,
    lemmatised: 0,
  };
  const limit = opts.limit ?? 100_000;
  // normalised → {spelling, count}
  const agg = new Map<string, { lemma: string; count: number; top: number }>();
  let read = 0;
  for await (const line of toLines(opts.source)) {
    if (opts.signal?.aborted) throw new Error('Import aborted');
    if (!line.trim()) continue;
    stats.lines += 1;
    const cols = line.includes('\t') ? line.split('\t') : line.trim().split(/\s+/);
    const leipzig = opts.format === 'leipzig' || (opts.format !== 'hermit' && cols.length >= 3);
    const word = cleanText(leipzig ? (cols[1] ?? '') : (cols[0] ?? ''));
    const count = Number(leipzig ? cols[2] : cols[1]);
    if (!word || !Number.isFinite(count) || count < 0) {
      stats.malformed += 1;
      continue;
    }
    if (!TOKEN.test(word)) {
      stats.skippedTokens += 1;
      continue;
    }
    if (++read > limit) break;
    const key = normalizeLemma(word);
    const cur = agg.get(key);
    if (cur) {
      cur.count += count;
      if (count > cur.top) {
        cur.top = count;
        cur.lemma = word;
      }
    } else agg.set(key, { lemma: word, count, top: count });
  }

  let items = [...agg.entries()].map(([key, v]) => ({ key, lemma: v.lemma, count: v.count }));

  if (opts.lemmatise) {
    const merged = new Map<string, { lemma: string; count: number }>();
    for (let i = 0; i < items.length; i += 1000) {
      const chunk = items.slice(i, i + 1000);
      const keys = chunk.map((c) => c.key);
      const lemmas = new Set(
        (
          await db
            .select({ k: dictionaryEntry.lemmaNormalised })
            .from(dictionaryEntry)
            .where(inArray(dictionaryEntry.lemmaNormalised, keys))
        ).map((r) => r.k),
      );
      const formRows = await db
        .select({ f: dictionaryForm.formNormalised, l: dictionaryEntry.lemma })
        .from(dictionaryForm)
        .innerJoin(dictionaryEntry, eq(dictionaryEntry.id, dictionaryForm.entryId))
        .where(inArray(dictionaryForm.formNormalised, keys));
      const byForm = new Map<string, Map<string, string>>();
      for (const r of formRows) {
        const m = byForm.get(r.f) ?? new Map<string, string>();
        m.set(normalizeLemma(r.l), r.l);
        byForm.set(r.f, m);
      }
      for (const c of chunk) {
        let target = { key: c.key, lemma: c.lemma };
        const candidates = byForm.get(c.key);
        // A form that is itself a lemma stays as it is; an ambiguous form is never guessed.
        if (!lemmas.has(c.key) && candidates?.size === 1) {
          const [k, l] = [...candidates.entries()][0]!;
          target = { key: k, lemma: l };
          stats.lemmatised += 1;
        }
        const cur = merged.get(target.key);
        if (cur) cur.count += c.count;
        else merged.set(target.key, { lemma: target.lemma, count: c.count });
      }
    }
    items = [...merged.entries()].map(([key, v]) => ({ key, ...v }));
  }

  items.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, 'de'));
  const rows = items.map((it, i) => ({
    lemma: it.lemma,
    lemmaNormalised: it.key,
    rank: i + 1,
    count: it.count,
    band: bandForRank(i + 1),
    source: opts.sourceName,
  }));

  await db.transaction(async (tx) => {
    // Replacing the whole source makes the import exactly repeatable.
    await tx.delete(wordFrequency).where(eq(wordFrequency.source, opts.sourceName));
    for (let i = 0; i < rows.length; i += 5000) {
      await tx.insert(wordFrequency).values(rows.slice(i, i + 5000));
      opts.onProgress?.({
        phase: 'frequency',
        lines: stats.lines,
        stats: { ...stats, words: Math.min(i + 5000, rows.length) },
      });
    }
  });
  stats.words = rows.length;
  // Without fresh statistics the first lookups after a bulk load get slow query plans.
  await db.execute(sql`analyze word_frequency`);
  return stats;
}
