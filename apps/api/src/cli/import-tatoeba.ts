/**
 * Imports German Tatoeba sentences with English translations and human audio metadata.
 * Offline, streaming, idempotent. Audio rows with an EMPTY licence are dropped; CC BY-NC audio is kept and flagged.
 * Files come from https://downloads.tatoeba.org/exports/per_language/ (.tsv, .tsv.bz2 needs the `bzip2` tool).
 *
 *   pnpm --filter @gvs/api exec tsx --conditions=@gvs/source --env-file-if-exists=../../.env src/cli/import-tatoeba.ts \
 *     --links deu-eng_links.tsv.bz2 --sentences deu_sentences_detailed.tsv.bz2 \
 *     --english eng_sentences_detailed.tsv.bz2 --audio deu_sentences_with_audio.tsv.bz2
 */
import { openLines } from '../modules/lexicon/lines.js';
import { importTatoeba } from '../modules/lexicon/tatoeba.js';
import { progressPrinter, runCli } from './import-common.js';

const usage = `Usage: import-tatoeba.ts --links FILE [--sentences FILE] [--english FILE] [--audio FILE]
  --links      deu-eng_links.tsv            (required: only German sentences with a translation are kept)
  --sentences  deu_sentences_detailed.tsv   (id, lang, text, username, ...)
  --english    eng_sentences_detailed.tsv   (id, lang, text, username, ...)
  --audio      deu_sentences_with_audio.tsv (sentence id, audio id, username, license, attribution url)
Run the steps in this order the first time; every step can be repeated safely.`;

await runCli(
  usage,
  {
    links: { type: 'string' },
    sentences: { type: 'string' },
    english: { type: 'string' },
    audio: { type: 'string' },
  },
  async (args, { db }) => {
    const open = (v: unknown) => (typeof v === 'string' ? openLines(v) : undefined);
    if (!args.links && (args.sentences || args.english))
      throw new Error(`--links is required.\n${usage}`);
    return importTatoeba(db, {
      links: open(args.links),
      sentences: open(args.sentences),
      english: open(args.english),
      audio: open(args.audio),
      onProgress: progressPrinter(),
    });
  },
);
