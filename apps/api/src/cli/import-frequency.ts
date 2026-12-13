/**
 * Imports a German word-frequency list into word_frequency (bands are estimates, never an official CEFR level).
 * Formats: Leipzig Corpora Collection "*-words.txt" (id TAB word TAB frequency) or hermitdave "word count".
 *
 *   pnpm --filter @gvs/api exec tsx --conditions=@gvs/source --env-file-if-exists=../../.env src/cli/import-frequency.ts \
 *     --source leipzig-deu_news_2025_1M --lemmatise deu_news_2025_1M-words.txt
 */
import { importFrequency } from '../modules/lexicon/frequency.js';
import { openLines } from '../modules/lexicon/lines.js';
import { progressPrinter, runCli } from './import-common.js';

const usage = `Usage: import-frequency.ts --source NAME [--format auto|leipzig|hermit] [--limit N] [--lemmatise] <file>`;

await runCli(
  usage,
  {
    source: { type: 'string' },
    format: { type: 'string' },
    limit: { type: 'string' },
    lemmatise: { type: 'boolean' },
  },
  async (args, { db, positionals }) => {
    const file = positionals[0];
    if (!file || typeof args.source !== 'string') throw new Error(usage);
    const format = args.format ?? 'auto';
    if (format !== 'auto' && format !== 'leipzig' && format !== 'hermit') throw new Error(usage);
    return importFrequency(db, {
      source: openLines(file),
      sourceName: args.source,
      format,
      limit: args.limit ? Number(args.limit) : undefined,
      lemmatise: args.lemmatise === true,
      onProgress: progressPrinter(),
    });
  },
);
