/** Which source field holds what. The CSV mapping extends the shared contract; the Anki one is per note type. */
import { z } from 'zod';
import { csvMappingSchema } from '@gvs/shared';
import type { SourceType } from './types.js';

const column = z.number().int().min(0).max(199);

const extraFields = {
  example: column.optional(),
  exampleEnglish: column.optional(),
  /** Licence or source text of the picture and the example. */
  licence: column.optional(),
};

const distinct = (m: { german: number; english: number }) => m.german !== m.english;
const distinctMessage = { path: ['english'], message: 'German and English need different fields.' };

export const csvImportMappingSchema = csvMappingSchema
  .extend(extraFields)
  .strict()
  .refine(distinct, distinctMessage);
export type CsvImportMapping = z.infer<typeof csvImportMappingSchema>;

export const fieldMapSchema = z
  .object({
    german: column,
    english: column,
    article: column.optional(),
    plural: column.optional(),
    ...extraFields,
    audio: column.optional(),
    image: column.optional(),
  })
  .strict()
  .refine(distinct, distinctMessage);

/** Null: notes of this type are not imported. */
export const ankiMappingSchema = z
  .object({ noteTypes: z.record(z.string().max(40), fieldMapSchema.nullable()) })
  .strict();
export type AnkiMapping = z.infer<typeof ankiMappingSchema>;

/** The mapping of one row, whatever the source. */
export type FieldMap = z.infer<typeof fieldMapSchema> & { tags?: number | undefined };

export const DELIMITERS = [',', ';', '\t', '|'] as const;
export const ENCODINGS = ['utf-8', 'utf-16le', 'utf-16be', 'windows-1252'] as const;

/** Re-reads a CSV file with these settings instead of the detected ones. */
export const csvSourceSchema = z
  .object({ delimiter: z.enum(DELIMITERS), encoding: z.enum(ENCODINGS) })
  .strict();
export type CsvSource = z.infer<typeof csvSourceSchema>;

const NAMES: [keyof FieldMap, RegExp][] = [
  [
    'exampleEnglish',
    /(example|beispiel|sentence|satz).*(english|englisch|translation|übersetzung|_en$|\ben$)|(translation|übersetzung).*(sentence|satz|example|beispiel)/,
  ],
  ['example', /example|beispiel|sentence|satz/],
  ['audio', /audio|sound|ton|aussprache|pronunciation|recording/],
  ['image', /image|bild|picture|photo|foto|img/],
  ['licence', /licen[cs]e|lizenz|attribution|copyright|source|quelle/],
  ['plural', /plural/],
  ['article', /^(article|artikel|gender|genus|geschlecht)$/],
  ['tags', /^(tags?|schlagw(o|ö)rter)$/],
  [
    'english',
    /english|englisch|translation|übersetzung|meaning|bedeutung|definition|^en$|^back$|rückseite/,
  ],
  ['german', /german|deutsch|^wort$|^word$|vocab|vokabel|lemma|^de$|^front$|vorderseite/],
];

/** A first guess from the field names only. The user sees and confirms it in the preview. */
export function suggestFields(names: readonly string[], allowed: readonly (keyof FieldMap)[]) {
  const found: Partial<Record<keyof FieldMap, number>> = {};
  names.forEach((raw, i) => {
    const name = raw.toLocaleLowerCase('de').trim();
    const hit = NAMES.find(([, re]) => re.test(name))?.[0];
    if (hit && allowed.includes(hit) && found[hit] === undefined) found[hit] = i;
  });
  return found;
}

const ANKI_FIELDS = [
  'german',
  'english',
  'article',
  'plural',
  'example',
  'exampleEnglish',
  'licence',
  'audio',
  'image',
] as const;
const CSV_FIELDS = [
  'german',
  'english',
  'article',
  'plural',
  'example',
  'exampleEnglish',
  'licence',
  'tags',
] as const;

/** Fills German and English with the first free columns when the names say nothing. */
function withEssentials(found: Partial<Record<keyof FieldMap, number>>, count: number) {
  const used = new Set(Object.values(found));
  const free = () => {
    for (let i = 0; i < count; i++)
      if (!used.has(i)) {
        used.add(i);
        return i;
      }
    return undefined;
  };
  const german = found.german ?? free();
  const english = found.english ?? free();
  return german === undefined || english === undefined ? null : { ...found, german, english };
}

export function suggestAnkiMapping(types: readonly SourceType[]): AnkiMapping {
  return {
    noteTypes: Object.fromEntries(
      types.map((t) => [
        t.id,
        withEssentials(suggestFields(t.fields, ANKI_FIELDS), t.fields.length),
      ]),
    ),
  };
}

export function suggestCsvMapping(firstRow: readonly string[]): CsvImportMapping {
  const found = suggestFields(firstRow, CSV_FIELDS);
  // Both names are needed: a first row such as "Wort,word" must not be dropped as a header.
  const hasHeader = found.german !== undefined && found.english !== undefined;
  const map = withEssentials(hasHeader ? found : {}, Math.max(2, firstRow.length))!;
  return { ...map, hasHeader };
}
