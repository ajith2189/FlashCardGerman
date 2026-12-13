import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { importFrequency } from './frequency.js';
import { importKaikki } from './kaikki.js';
import { openLines } from './lines.js';
import { importTatoeba } from './tatoeba.js';
import type { ImportOptions } from './types.js';

/** A bare file name inside the lexicon data directory (no path separators: an admin cannot read other files). */
const fileName = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/,
    'Use a plain file name from the lexicon data directory.',
  )
  .refine((n) => !n.includes('..'), 'Invalid file name.');

export const importSpecSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('kaikki'),
    edition: z.enum(['en', 'de']),
    file: fileName,
    revision: z.string().trim().max(100).optional(),
    skipLines: z.number().int().min(0).optional(),
  }),
  z.object({
    kind: z.literal('tatoeba'),
    sentences: fileName.optional(),
    english: fileName.optional(),
    links: fileName.optional(),
    audio: fileName.optional(),
  }),
  z.object({
    kind: z.literal('frequency'),
    file: fileName,
    sourceName: z.string().trim().min(1).max(100),
    format: z.enum(['auto', 'leipzig', 'hermit']).optional(),
    limit: z.number().int().min(1).max(1_000_000).optional(),
    lemmatise: z.boolean().optional(),
  }),
]);
export type ImportSpec = z.infer<typeof importSpecSchema>;

export const lexiconDataDir = () => resolve(process.env.LEXICON_DATA_DIR ?? 'data/lexicon');

/** File names referenced by a spec. */
export function specFiles(spec: ImportSpec): string[] {
  switch (spec.kind) {
    case 'kaikki':
    case 'frequency':
      return [spec.file];
    case 'tatoeba':
      return [spec.sentences, spec.english, spec.links, spec.audio].filter((f): f is string => !!f);
  }
}

export function missingFiles(spec: ImportSpec, dir = lexiconDataDir()): string[] {
  return specFiles(spec).filter((f) => !existsSync(resolve(dir, f)));
}

export async function runImport(
  db: Db,
  spec: ImportSpec,
  opts: ImportOptions & { dir?: string } = {},
): Promise<Record<string, number>> {
  const dir = opts.dir ?? lexiconDataDir();
  const open = (f: string | undefined) => (f ? openLines(resolve(dir, f)) : undefined);
  switch (spec.kind) {
    case 'kaikki':
      return importKaikki(db, {
        ...opts,
        edition: spec.edition,
        source: openLines(resolve(dir, spec.file)),
        revision: spec.revision,
        skipLines: spec.skipLines,
      });
    case 'tatoeba':
      return importTatoeba(db, {
        ...opts,
        sentences: open(spec.sentences),
        english: open(spec.english),
        links: open(spec.links),
        audio: open(spec.audio),
      });
    case 'frequency':
      return importFrequency(db, {
        ...opts,
        source: openLines(resolve(dir, spec.file)),
        sourceName: spec.sourceName,
        format: spec.format,
        limit: spec.limit,
        lemmatise: spec.lemmatise,
      });
  }
}
