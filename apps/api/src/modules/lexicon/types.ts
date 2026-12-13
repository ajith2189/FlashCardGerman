export interface ImportProgress {
  phase: string;
  /** Lines read so far from the current file. */
  lines: number;
  stats: Record<string, number>;
}

export type ProgressFn = (p: ImportProgress) => void;

export interface ImportOptions {
  batchSize?: number;
  signal?: AbortSignal;
  onProgress?: ProgressFn;
}

/** Licence and attribution that apply to everything imported from each source (shown on the attributions page). */
export const SOURCE_LICENCES = {
  'en-wiktionary': {
    licence: 'CC BY-SA 4.0',
    attribution:
      'Wiktionary contributors (English Wiktionary), CC BY-SA 4.0, modified; extracted with wiktextract/kaikki.org',
    urlBase: 'https://en.wiktionary.org/wiki/',
  },
  'de-wiktionary': {
    licence: 'CC BY-SA 4.0',
    attribution:
      'Wiktionary contributors (German Wiktionary), CC BY-SA 4.0, modified; extracted with wiktextract/kaikki.org',
    urlBase: 'https://de.wiktionary.org/wiki/',
  },
} as const;

export type DictionarySource = keyof typeof SOURCE_LICENCES;

export const TATOEBA_SENTENCE_LICENCE = 'CC BY 2.0 FR';
