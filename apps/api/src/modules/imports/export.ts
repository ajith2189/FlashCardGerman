/**
 * Exports of the signed-in user's own data: CSV and JSON per deck or for everything, a text file for Anki, and a
 * personal backup. Each export reads one consistent snapshot, writes it to a temporary file in small steps
 * (so memory stays flat), and is then sent.
 */
import { createWriteStream } from 'node:fs';
import type { WriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { and, asc, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { stringify } from 'csv-stringify/sync';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import type { AppContext } from '../../context.js';
import { card, deck, mediaAsset, note, noteExample, reviewLog } from '../../db/schema.js';
import { notFound } from '../../lib/errors.js';
import { toMemoryHook } from '../../services/notes.js';
import { guardCell } from './cells.js';
import { createWorkspace } from './workspace.js';

const BATCH = 500;

type Db = AppContext['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type NoteRow = typeof note.$inferSelect;
type ExampleRow = typeof noteExample.$inferSelect;
type DeckRow = typeof deck.$inferSelect;
type AssetRow = typeof mediaAsset.$inferSelect;

export interface ExportFile {
  path: string;
  filename: string;
  mime: string;
  dispose(): Promise<void>;
}

const LICENCE_NOTICE =
  'Contains your own notes and, where a source says so, content under open licences: Wiktionary (CC BY-SA 4.0; share this file under the same licence if you pass that content on), Tatoeba sentences (CC BY 2.0 FR) and media with the licence stated for each file.';

export const csvLines = (rows: (string | number | null)[][]) =>
  stringify(
    rows.map((r) => r.map((v) => (typeof v === 'string' ? guardCell(v) : (v ?? '')))),
    { quoted: true, record_delimiter: 'windows' },
  );

const COLUMNS = [
  'deck',
  'german',
  'article',
  'plural',
  'infinitive',
  'english',
  'word_type',
  'cefr',
  'cefr_estimated',
  'category',
  'tags',
  'usage_notes',
  'example',
  'example_english',
  'example_licence',
  'more_examples',
  'source_licence',
];

/** Licence that applies because of where the grammar data came from. */
function sourceLicence(n: NoteRow): string {
  const text = JSON.stringify([n.sources, n.fieldMeta]);
  const parts: string[] = [];
  if (/dictionary|wiktionary|kaikki/i.test(text)) parts.push('CC BY-SA 4.0 (Wiktionary)');
  for (const s of n.sources) {
    const licence = (s as { licence?: unknown } | null)?.licence;
    if (typeof licence === 'string' && licence) parts.push(licence);
  }
  return [...new Set(parts)].join('; ');
}

class TempFile {
  private constructor(
    readonly dir: string,
    readonly path: string,
    private readonly stream: WriteStream,
  ) {}
  private failure: Error | null = null;

  static async create(): Promise<TempFile> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gvs-export-'));
    const file = path.join(dir, 'export');
    const t = new TempFile(dir, file, createWriteStream(file, { flags: 'wx', mode: 0o600 }));
    t.stream.on('error', (err) => (t.failure = err));
    return t;
  }

  async write(chunk: string | Uint8Array) {
    if (this.failure) throw this.failure;
    if (!this.stream.write(chunk)) await once(this.stream, 'drain');
  }

  async end() {
    await new Promise<void>((resolve, reject) => {
      this.stream.once('error', reject);
      this.stream.end(resolve);
    });
  }

  dispose = async () => {
    this.stream.destroy();
    await fs.rm(this.dir, { recursive: true, force: true });
  };
}

export function createExportService(ctx: AppContext) {
  const { db } = ctx;
  const files = createWorkspace(ctx);

  async function build(
    name: string,
    ext: string,
    mime: string,
    work: (tx: Tx, out: TempFile) => Promise<void>,
  ): Promise<ExportFile> {
    const out = await TempFile.create();
    try {
      await db.transaction((tx) => work(tx, out), {
        isolationLevel: 'repeatable read',
        accessMode: 'read only',
      });
      await out.end();
    } catch (err) {
      await out.dispose();
      throw err;
    }
    const day = new Date().toISOString().slice(0, 10);
    return { path: out.path, filename: `${name}-${day}.${ext}`, mime, dispose: out.dispose };
  }

  /** The user's decks, or the one deck asked for (404 when it is not theirs). */
  async function decksOf(tx: Tx, userId: string, deckId: string | undefined): Promise<DeckRow[]> {
    const rows = await tx
      .select()
      .from(deck)
      .where(
        and(
          eq(deck.ownerId, userId),
          isNull(deck.deletedAt),
          ...(deckId ? [eq(deck.id, deckId)] : []),
        ),
      )
      .orderBy(asc(deck.createdAt), asc(deck.id));
    if (deckId && rows.length === 0) throw notFound('Deck');
    return rows;
  }

  /** Notes of one deck in id order, in batches, with their examples. */
  async function* notesOf(
    tx: Tx,
    userId: string,
    deckId: string,
  ): AsyncGenerator<{ note: NoteRow; examples: ExampleRow[] }[]> {
    let after: string | undefined;
    for (;;) {
      const rows = await tx
        .select()
        .from(note)
        .where(
          and(
            eq(note.ownerId, userId),
            eq(note.deckId, deckId),
            isNull(note.deletedAt),
            ...(after ? [gt(note.id, after)] : []),
          ),
        )
        .orderBy(asc(note.id))
        .limit(BATCH);
      if (rows.length === 0) return;
      after = rows.at(-1)!.id;
      const examples = await tx
        .select()
        .from(noteExample)
        .where(
          inArray(
            noteExample.noteId,
            rows.map((r) => r.id),
          ),
        )
        .orderBy(asc(noteExample.position), asc(noteExample.id));
      const byNote = Map.groupBy(examples, (e) => e.noteId);
      yield rows.map((n) => ({ note: n, examples: byNote.get(n.id) ?? [] }));
    }
  }

  /** Assets a batch of notes refers to: public ones and the user's own, never another user's. */
  async function assetsOf(
    tx: Tx,
    userId: string,
    batch: { note: NoteRow; examples: ExampleRow[] }[],
  ): Promise<Map<string, AssetRow>> {
    const ids = new Set<string>();
    for (const { note: n, examples } of batch)
      for (const id of [n.imageAssetId, n.audioAssetId, ...examples.map((e) => e.audioAssetId)])
        if (id) ids.add(id);
    if (ids.size === 0) return new Map();
    const rows = await tx
      .select()
      .from(mediaAsset)
      .where(
        and(
          inArray(mediaAsset.id, [...ids]),
          or(isNull(mediaAsset.ownerId), eq(mediaAsset.ownerId, userId)),
        ),
      );
    return new Map(rows.map((r) => [r.id, r]));
  }

  async function writeDecks(
    tx: Tx,
    userId: string,
    decks: DeckRow[],
    write: (s: string) => Promise<void>,
    onAssets?: (assets: Map<string, AssetRow>) => void,
  ) {
    await write('"decks":[');
    for (const [i, d] of decks.entries()) {
      const head = JSON.stringify({
        id: d.id,
        name: d.name,
        description: d.description,
        tags: d.tags,
        reverseEnabled: d.reverseEnabled,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      });
      await write(`${i ? ',' : ''}\n${head.slice(0, -1)},"notes":[`);
      let first = true;
      for await (const batch of notesOf(tx, userId, d.id)) {
        const assets = await assetsOf(tx, userId, batch);
        onAssets?.(assets);
        await write(
          batch
            .map((row) => {
              const sep = first ? '\n' : ',\n';
              first = false;
              return sep + JSON.stringify(noteJson(row.note, row.examples, assets));
            })
            .join(''),
        );
      }
      await write(']}');
    }
    await write(']');
  }

  return {
    csv: (userId: string, deckId?: string) =>
      build('vocabulary', 'csv', 'text/csv; charset=utf-8', async (tx, out) => {
        const decks = await decksOf(tx, userId, deckId);
        await out.write('\ufeff' + csvLines([COLUMNS])); // the BOM makes Excel read UTF-8
        for (const d of decks)
          for await (const batch of notesOf(tx, userId, d.id))
            await out.write(csvLines(batch.map((b) => csvRow(d, b.note, b.examples))));
      }),

    json: (userId: string, deckId?: string) =>
      build('vocabulary', 'json', 'application/json; charset=utf-8', async (tx, out) => {
        const decks = await decksOf(tx, userId, deckId);
        const head = JSON.stringify({
          format: 'gvs-export',
          version: 1,
          exportedAt: new Date(),
          licenceNotice: LICENCE_NOTICE,
        });
        await out.write(`${head.slice(0, -1)},`);
        await writeDecks(tx, userId, decks, (s) => out.write(s));
        await out.write('}\n');
      }),

    /** Tab-separated text with the header lines Anki's "Import File" understands. */
    anki: (userId: string, deckId?: string) =>
      build('vocabulary-anki', 'txt', 'text/plain; charset=utf-8', async (tx, out) => {
        const decks = await decksOf(tx, userId, deckId);
        const columns = [
          'German',
          'English',
          'Plural',
          'Example',
          'Example (English)',
          'Tags',
          'Deck',
        ];
        await out.write(
          `#separator:tab\n#html:false\n#columns:${columns.join('\t')}\n#tags column:6\n#deck column:7\n`,
        );
        for (const d of decks)
          for await (const batch of notesOf(tx, userId, d.id))
            await out.write(
              stringify(
                batch.map(({ note: n, examples: [e] }) => [
                  n.article ? `${n.article} ${n.german}` : n.german,
                  n.english,
                  n.plural ?? '',
                  e?.german ?? '',
                  e?.english ?? '',
                  n.tags.map((t) => t.replace(/\s+/g, '_')).join(' '),
                  d.name.replace(/[\t\r\n]/g, ' '),
                ]),
                { delimiter: '\t', quoted: true },
              ),
            );
      }),

    /** Zip with `backup.json` (decks, notes, cards, review history, settings) and the user's own pictures. */
    backup: (user: { userId: string; name: string; email: string }) =>
      build('backup', 'zip', 'application/zip', async (tx, out) => {
        const { userId } = user;
        let queue: Uint8Array[] = [];
        let failure: Error | null = null;
        const zip = new Zip((err, chunk) => {
          if (err) failure = err;
          else queue.push(chunk);
        });
        const flush = async () => {
          if (failure) throw failure;
          const chunks = queue;
          queue = [];
          for (const c of chunks) await out.write(c);
        };

        const entry = new ZipDeflate('backup.json', { level: 6 });
        zip.add(entry);
        const encoder = new TextEncoder();
        const write = async (s: string) => {
          entry.push(encoder.encode(s));
          await flush();
        };

        const head = JSON.stringify({
          format: 'gvs-backup',
          version: 1,
          exportedAt: new Date(),
          licenceNotice: LICENCE_NOTICE,
          account: { name: user.name, email: user.email },
          settings: await ctx.services.settings.get(userId),
        });
        await write(`${head.slice(0, -1)},`);
        const pictures = new Map<string, AssetRow>();
        await writeDecks(tx, userId, await decksOf(tx, userId, undefined), write, (assets) => {
          for (const a of assets.values())
            if (a.ownerId === userId && a.storedPath) pictures.set(a.id, a);
        });

        await write(',\n"cards":[');
        await writeAll(write, async (after) =>
          (
            await tx
              .select()
              .from(card)
              .where(
                and(
                  eq(card.ownerId, userId),
                  isNull(card.deletedAt),
                  ...(after ? [gt(card.id, after)] : []),
                ),
              )
              .orderBy(asc(card.id))
              .limit(BATCH)
          ).map(({ ownerId: _owner, deletedAt: _deleted, ...c }) => c),
        );
        // Includes the history of deleted cards: statistics are built from it.
        await write('],\n"reviews":[');
        await writeAll(write, async (after) =>
          (
            await tx
              .select()
              .from(reviewLog)
              .where(and(eq(reviewLog.userId, userId), ...(after ? [gt(reviewLog.id, after)] : [])))
              .orderBy(asc(reviewLog.id))
              .limit(BATCH)
          ).map(({ userId: _user, ...r }) => r),
        );
        await write(']}\n');
        entry.push(new Uint8Array(), true);
        await flush();

        for (const a of pictures.values()) {
          const file = files.importedPath(a.storedPath!);
          const body = file && (await fs.readFile(file).catch(() => null));
          if (!body) continue;
          const picture = new ZipPassThrough(mediaName(a));
          zip.add(picture);
          picture.push(body, true);
          await flush();
        }
        zip.end();
        await flush();
      }),
  };
}

export type ExportService = ReturnType<typeof createExportService>;

async function writeAll(
  write: (s: string) => Promise<void>,
  page: (after: string | undefined) => Promise<{ id: string }[]>,
) {
  let after: string | undefined;
  for (;;) {
    const rows = await page(after);
    if (rows.length === 0) return;
    await write((after ? ',\n' : '\n') + rows.map((r) => JSON.stringify(r)).join(',\n'));
    after = rows.at(-1)!.id;
  }
}

const mediaName = (a: AssetRow) => `media/${a.storedPath!.split('/').pop()!}`;

/** Licence data of an asset; no server paths and no owner. */
function assetJson(a: AssetRow | undefined, userId: string) {
  if (!a) return null;
  return {
    type: a.type,
    provider: a.provider,
    url: a.originalUrl?.startsWith('https://') ? a.originalUrl : null,
    file: a.ownerId === userId && a.storedPath ? mediaName(a) : null,
    licence: a.licence,
    licenceUrl: a.licenceUrl,
    attribution: a.attribution,
    author: a.author,
    exactText: a.exactText,
  };
}

function noteJson(n: NoteRow, examples: ExampleRow[], assets: Map<string, AssetRow>) {
  const asset = (id: string | null) => assetJson(id ? assets.get(id) : undefined, n.ownerId);
  return {
    id: n.id,
    german: n.german,
    english: n.english,
    wordType: n.wordType,
    article: n.article,
    plural: n.plural,
    infinitive: n.infinitive,
    grammar: n.grammar,
    usageNotes: n.usageNotes,
    memoryHook: toMemoryHook(n),
    cefrLevel: n.cefrLevel,
    cefrEstimated: n.cefrEstimated,
    category: n.category,
    tags: n.tags,
    fieldMeta: n.fieldMeta,
    sources: n.sources,
    image: asset(n.imageAssetId),
    audio: asset(n.audioAssetId),
    examples: examples.map((e) => ({
      german: e.german,
      english: e.english,
      source: e.source,
      sourceId: e.sourceId,
      author: e.author,
      licence: e.licence,
      audio: asset(e.audioAssetId),
    })),
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

function csvRow(d: DeckRow, n: NoteRow, examples: ExampleRow[]): string[] {
  const [first, ...more] = examples;
  const credit = (e: ExampleRow) => [e.licence, e.author].filter(Boolean).join(', ');
  return [
    d.name,
    n.german,
    n.article ?? '',
    n.plural ?? '',
    n.infinitive ?? '',
    n.english,
    n.wordType,
    n.cefrLevel ?? '',
    n.cefrLevel ? String(n.cefrEstimated) : '',
    n.category ?? '',
    n.tags.join(', '),
    n.usageNotes ?? '',
    first?.german ?? '',
    first?.english ?? '',
    first ? credit(first) : '',
    more.map((e) => [e.german, e.english, credit(e)].filter(Boolean).join(' | ')).join('\n'),
    sourceLicence(n),
  ];
}
