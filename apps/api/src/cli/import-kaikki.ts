/**
 * Imports German entries from a kaikki.org / wiktextract JSONL dump into dictionary_entry + dictionary_form.
 * Offline, streaming (one line in memory), batched, idempotent: re-running updates the same rows.
 *
 *   pnpm --filter @gvs/api exec tsx --conditions=@gvs/source --env-file-if-exists=../../.env \
 *     src/cli/import-kaikki.ts --edition en --revision "enwiktionary 2026-10-01" raw-wiktextract-data.jsonl.gz
 *   (the file may be .jsonl, .jsonl.gz, .jsonl.bz2, or "-" for stdin; --skip-lines N resumes a stopped run)
 */
import { importKaikki } from '../modules/lexicon/kaikki.js';
import { openLines } from '../modules/lexicon/lines.js';
import { progressPrinter, runCli } from './import-common.js';

const usage = `Usage: import-kaikki.ts --edition en|de [--revision TEXT] [--skip-lines N] [--batch-size N] <file>`;

await runCli(
  usage,
  {
    edition: { type: 'string' },
    revision: { type: 'string' },
    'skip-lines': { type: 'string' },
    'batch-size': { type: 'string' },
  },
  async (args, { db, positionals }) => {
    const file = positionals[0];
    if (!file || (args.edition !== 'en' && args.edition !== 'de')) throw new Error(usage);
    return importKaikki(db, {
      edition: args.edition,
      source: openLines(file),
      revision: typeof args.revision === 'string' ? args.revision : null,
      skipLines: args['skip-lines'] ? Number(args['skip-lines']) : 0,
      batchSize: args['batch-size'] ? Number(args['batch-size']) : undefined,
      onProgress: progressPrinter(),
    });
  },
);
