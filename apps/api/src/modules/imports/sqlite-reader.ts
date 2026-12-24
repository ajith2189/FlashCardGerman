/**
 * Reads an untrusted SQLite file in a separate worker thread, so that a hostile or huge database can neither
 * block the API nor run for ever: the thread has no environment variables, a heap limit and a deadline.
 *
 * Precautions for untrusted databases (sqlite.org/security.html): all data is read read-only, no extensions, defensive mode,
 * trusted_schema off, no mmap, cell size checks, low limits, only real tables without generated columns, and no
 * query that sorts or compares (Anki's `unicase` collation does not exist here).
 *
 * The thread's source is a string because the API runs from .ts (tsx, vitest) and from .js (dist), and a worker
 * file would have to be resolved differently in each.
 */
import fs from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { ImportError } from './errors.js';
import type { ImportLimits } from './limits.js';

export interface RawNote {
  id: string;
  mid: string;
  tags: string;
  /** Null when longer than the limit. */
  flds: string | null;
}
export interface RawCard {
  id: string;
  nid: string;
  ord: number;
  queue: number;
}
/** [cardId, epoch ms, ease, answer time ms, type, factor] */
export type RawReview = [string, number, number, number, number, number];

export interface RawNoteType {
  id: string;
  name: string;
  fields: string[];
  /** Question template per card ordinal: the HTML (schema 11) or the protobuf config (schema 18). */
  templates: { ord: number; question: string | Uint8Array }[];
}

export interface RawCollection {
  notes: RawNote[];
  cards: RawCard[];
  reviews: RawReview[];
  noteTypes: RawNoteType[];
}

const SOURCE = String.raw`
const { workerData, parentPort } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { path, limits } = workerData;
const fail = (code) => { const e = new Error(code); e.importCode = code; throw e; };
let db;
try {
  // Anki declares name columns and their indexes with its own collation. SQLite refuses every query on such a
  // table while the collation is unknown, so the declaration is changed in this private copy, before the real,
  // read-only connection is opened. Those indexes are then never used (NOT INDEXED).
  db = new DatabaseSync(path, { allowExtension: false, enableDoubleQuotedStringLiterals: false, defensive: false, timeout: 0 });
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA cell_size_check=ON; PRAGMA mmap_size=0; PRAGMA journal_mode=MEMORY');
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE sql LIKE '%unicase%' LIMIT 1").get()) {
    db.exec("PRAGMA writable_schema=ON; UPDATE sqlite_schema SET sql = replace(sql, 'unicase', 'nocase') WHERE type IN ('table', 'index') AND sql LIKE '%unicase%'; PRAGMA writable_schema=OFF");
  }
  db.close();
  db = new DatabaseSync(path, {
    readOnly: true, allowExtension: false, enableDoubleQuotedStringLiterals: false, defensive: true,
    timeout: 0,
    limits: { length: 16 * 1024 * 1024, sqlLength: 1024 * 1024, column: 200, exprDepth: 50, attach: 0 },
  });
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA cell_size_check=ON; PRAGMA mmap_size=0; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON');
  const tables = new Set();
  for (const t of db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table'").iterate()) {
    if (typeof t.name === 'string' && typeof t.sql === 'string' && !/^\s*create\s+virtual/i.test(t.sql)) tables.add(t.name.toLowerCase());
  }
  const need = (name) => {
    if (!tables.has(name)) fail('not-anki');
    // Generated columns would run expressions chosen by the file.
    for (const c of db.prepare("PRAGMA table_xinfo('" + name + "')").iterate()) if (c.hidden !== 0) fail('not-anki');
  };
  const send = (kind, sql, map, max) => {
    let n = 0; let batch = [];
    for (const row of db.prepare(sql).iterate()) {
      if (++n > max) fail(kind === 'reviews' ? 'many-reviews' : 'many-notes');
      batch.push(map(row));
      if (batch.length === 500) { parentPort.postMessage({ kind, batch }); batch = []; }
    }
    if (batch.length) parentPort.postMessage({ kind, batch });
  };
  const str = (v) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));

  need('notes'); need('cards');
  if (tables.has('notetypes')) {
    need('notetypes'); need('fields'); need('templates');
    const types = new Map();
    for (const t of db.prepare('SELECT CAST(id AS TEXT) id, CAST(name AS TEXT) name FROM notetypes NOT INDEXED LIMIT 2000').iterate())
      types.set(t.id, { id: t.id, name: str(t.name), fields: [], templates: [] });
    for (const f of db.prepare('SELECT CAST(ntid AS TEXT) t, ord, CAST(name AS TEXT) name FROM fields NOT INDEXED LIMIT 50000').iterate())
      if (types.has(f.t) && f.ord >= 0 && f.ord < 200) types.get(f.t).fields[f.ord] = str(f.name);
    for (const t of db.prepare('SELECT CAST(ntid AS TEXT) t, ord, config FROM templates NOT INDEXED LIMIT 50000').iterate())
      if (types.has(t.t) && t.config instanceof Uint8Array && t.config.length <= 262144) types.get(t.t).templates.push({ ord: t.ord, question: t.config });
    parentPort.postMessage({ kind: 'types', batch: [...types.values()].map((t) => ({ ...t, fields: Array.from(t.fields, str) })) });
  } else {
    need('col');
    const col = db.prepare('SELECT CAST(models AS TEXT) models FROM col LIMIT 1').get();
    let models;
    try { models = JSON.parse(str(col && col.models)); } catch { fail('not-anki'); }
    if (!models || typeof models !== 'object') fail('not-anki');
    const types = Object.entries(models).slice(0, 2000).map(([id, m]) => ({
      id, name: str(m && m.name),
      fields: (Array.isArray(m && m.flds) ? m.flds : []).slice(0, 200).map((f) => str(f && f.name)),
      templates: (Array.isArray(m && m.tmpls) ? m.tmpls : []).slice(0, 200).map((t, i) => ({ ord: Number.isInteger(t && t.ord) ? t.ord : i, question: str(t && t.qfmt).slice(0, 262144) })),
    }));
    parentPort.postMessage({ kind: 'types', batch: types });
  }

  let chars = 0;
  send('notes', 'SELECT CAST(id AS TEXT) id, CAST(mid AS TEXT) mid, substr(CAST(tags AS TEXT), 1, 4000) tags, length(CAST(flds AS TEXT)) len, CASE WHEN length(CAST(flds AS TEXT)) <= ' + limits.maxNoteChars + ' THEN CAST(flds AS TEXT) END flds FROM notes NOT INDEXED',
    (r) => { chars += r.flds ? r.flds.length : 0; if (chars > limits.maxTextChars) fail('much-text'); return { id: r.id, mid: r.mid, tags: str(r.tags), flds: r.flds }; }, limits.maxRows);
  send('cards', 'SELECT CAST(id AS TEXT) id, CAST(nid AS TEXT) nid, CAST(ord AS INTEGER) ord, CAST(queue AS INTEGER) queue FROM cards NOT INDEXED',
    (r) => ({ id: r.id, nid: r.nid, ord: r.ord, queue: r.queue }), limits.maxRows * 20);
  if (tables.has('revlog')) {
    need('revlog');
    send('reviews', 'SELECT CAST(cid AS TEXT) cid, CAST(id AS REAL) at, CAST(ease AS REAL) ease, CAST(time AS REAL) ms, CAST(type AS REAL) type, CAST(factor AS REAL) factor FROM revlog NOT INDEXED',
      (r) => [r.cid, r.at, r.ease, r.ms, r.type, r.factor], limits.maxReviews);
  }
  parentPort.postMessage({ kind: 'done' });
} catch (e) {
  parentPort.postMessage({ kind: 'error', code: (e && e.importCode) || 'corrupt' });
} finally {
  try { db && db.close(); } catch {}
}
`;

const MESSAGES: Record<string, string> = {
  corrupt: 'The Anki database in the package is damaged or cannot be read.',
  'not-anki': 'The package does not contain an Anki collection.',
  'many-notes': 'The deck has too many notes. Export a smaller deck from Anki and try again.',
  'many-reviews':
    'The review history is too large. Export the deck without scheduling information.',
  'much-text': 'The deck contains too much text. Export a smaller deck from Anki and try again.',
  timeout: 'Reading the Anki database took too long, so the import was stopped.',
};

type Message =
  | { kind: 'types'; batch: RawNoteType[] }
  | { kind: 'notes'; batch: RawNote[] }
  | { kind: 'cards'; batch: RawCard[] }
  | { kind: 'reviews'; batch: RawReview[] }
  | { kind: 'done' }
  | { kind: 'error'; code: string };

/** `path` must be our own private copy: the journal mode bytes in its header may be changed. */
export async function readCollection(path: string, limits: ImportLimits): Promise<RawCollection> {
  await prepareHeader(path);
  const out: RawCollection = { notes: [], cards: [], reviews: [], noteTypes: [] };
  const worker = new Worker(SOURCE, {
    eval: true,
    env: {},
    workerData: {
      path,
      limits: {
        maxRows: limits.maxRows,
        maxReviews: limits.maxReviews,
        maxTextChars: limits.maxTextChars,
        maxNoteChars: limits.maxFieldChars * 4,
      },
    },
    resourceLimits: { maxOldGenerationSizeMb: 256 },
    execArgv: [],
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (code: string) => reject(new ImportError(MESSAGES[code] ?? MESSAGES.corrupt!));
      timer = setTimeout(() => fail('timeout'), limits.sqliteTimeoutMs);
      worker.on('message', (m: Message) => {
        switch (m.kind) {
          case 'types':
            out.noteTypes.push(...m.batch);
            break;
          case 'notes':
            out.notes.push(...m.batch);
            break;
          case 'cards':
            out.cards.push(...m.batch);
            break;
          case 'reviews':
            out.reviews.push(...m.batch);
            break;
          case 'done':
            resolve();
            break;
          case 'error':
            fail(m.code);
        }
      });
      worker.on('error', () => fail('corrupt'));
      worker.on('exit', () => fail('corrupt')); // no effect after "done"
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
  return out;
}

/** Checks the magic bytes and turns a WAL-mode header into rollback mode (a WAL file needs side files to open). */
async function prepareHeader(path: string) {
  const file = await fs.open(path, 'r+');
  try {
    const head = Buffer.alloc(100);
    const { bytesRead } = await file.read(head, 0, 100, 0);
    if (bytesRead < 100 || head.toString('latin1', 0, 16) !== 'SQLite format 3\0')
      throw new ImportError(MESSAGES.corrupt!);
    if (head[18] === 2 || head[19] === 2) await file.write(Buffer.from([1, 1]), 0, 2, 18);
  } finally {
    await file.close();
  }
}
