/** Builds small Anki packages in code. No third-party deck is used anywhere. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import zlib from 'node:zlib';
import { zipSync } from 'fflate';

export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
export const MP3 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0]);

const BASIC = 1700000000001;

export interface FixtureNote {
  fields: string[];
  tags?: string;
  /** Per card ordinal: [epoch ms, ease, time, type, factor] */
  reviews?: Record<number, [number, number, number, number, number][]>;
  suspended?: number[];
}

export interface Fixture {
  format: 'anki2' | 'anki21' | 'anki21b';
  fields?: string[];
  templates?: string[];
  notes: FixtureNote[];
  media?: Record<string, Buffer>;
  /** Raw SQL run at the end, to build hostile databases. */
  sql?: string;
  /** Replaces or adds zip entries. */
  entries?: Record<string, Uint8Array>;
}

const field = (n: number, body: Uint8Array | string) => {
  const b = Buffer.from(body);
  return Buffer.concat([varint(n * 8 + 2), varint(b.length), b]);
};
function varint(n: number): Buffer {
  const out: number[] = [];
  do {
    out.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
    n = Math.floor(n / 128);
  } while (n > 0);
  return Buffer.from(out);
}

export function buildDatabase(f: Fixture): Buffer {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'gvs-fixture-'));
  try {
    const file = path.join(dir, 'c.db');
    const db = new DatabaseSync(file, { defensive: false });
    const names = f.fields ?? ['German', 'English', 'Picture', 'Audio'];
    const templates = f.templates ?? ['{{German}}', '{{English}}'];
    db.exec(`
      CREATE TABLE notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld integer, csum integer, flags integer, data text);
      CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer, mod integer, usn integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer, lapses integer, left integer, odue integer, odid integer, flags integer, data text);
      CREATE TABLE revlog (id integer primary key, cid integer, usn integer, ease integer, ivl integer, lastIvl integer, factor integer, time integer, type integer);
    `);
    if (f.format === 'anki21b') {
      db.exec(`
        CREATE TABLE notetypes (id integer NOT NULL PRIMARY KEY, name text NOT NULL COLLATE nocase, mtime_secs integer, usn integer, config blob);
        CREATE UNIQUE INDEX idx_notetypes_name ON notetypes (name);
        CREATE TABLE fields (ntid integer NOT NULL, ord integer NOT NULL, name text NOT NULL COLLATE nocase, config blob, PRIMARY KEY (ntid, ord)) without rowid;
        CREATE UNIQUE INDEX idx_fields_name_ntid ON fields (name, ntid);
        CREATE TABLE templates (ntid integer NOT NULL, ord integer NOT NULL, name text NOT NULL COLLATE nocase, mtime_secs integer, usn integer, config blob, PRIMARY KEY (ntid, ord)) without rowid;
        CREATE UNIQUE INDEX idx_templates_name_ntid ON templates (name, ntid);
      `);
      db.prepare('INSERT INTO notetypes VALUES (?, ?, 0, 0, ?)').run(
        BASIC,
        'Vokabeln',
        Buffer.alloc(0),
      );
      names.forEach((n, i) =>
        db.prepare('INSERT INTO fields VALUES (?, ?, ?, ?)').run(BASIC, i, n, Buffer.alloc(0)),
      );
      templates.forEach((q, i) =>
        db
          .prepare('INSERT INTO templates VALUES (?, ?, ?, 0, 0, ?)')
          .run(BASIC, i, `Card ${i + 1}`, Buffer.concat([field(1, q), field(2, '{{FrontSide}}')])),
      );
      // Anki declares these columns with a collation that only Anki knows.
      db.exec(
        "PRAGMA writable_schema=ON; UPDATE sqlite_schema SET sql = replace(sql, 'COLLATE nocase', 'COLLATE unicase'); PRAGMA writable_schema=OFF",
      );
    } else {
      db.exec('CREATE TABLE col (id integer primary key, models text, decks text)');
      const models = {
        [BASIC]: {
          name: 'Vokabeln',
          flds: names.map((name, ord) => ({ name, ord })),
          tmpls: templates.map((qfmt, ord) => ({ qfmt, afmt: '{{FrontSide}}', ord })),
        },
      };
      db.prepare('INSERT INTO col VALUES (1, ?, ?)').run(JSON.stringify(models), '{}');
    }
    const note = db.prepare("INSERT INTO notes VALUES (?, 'g', ?, 0, 0, ?, ?, 0, 0, 0, '')");
    const card = db.prepare(
      "INSERT INTO cards VALUES (?, ?, 1, ?, 0, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0, '')",
    );
    const log = db.prepare('INSERT INTO revlog VALUES (?, ?, 0, ?, 1, 1, ?, ?, ?)');
    db.exec('BEGIN');
    f.notes.forEach((n, i) => {
      const nid = 1600000000000 + i;
      note.run(nid, BASIC, ` ${n.tags ?? ''} `, n.fields.join('\x1f'));
      templates.forEach((_, ord) => {
        const cid = 1600000000000 + i * 10 + ord;
        card.run(cid, nid, ord, n.suspended?.includes(ord) ? -1 : 0);
        for (const [at, ease, time, type, factor] of n.reviews?.[ord] ?? [])
          log.run(at, cid, ease, factor, time, type);
      });
    });
    db.exec('COMMIT');
    if (f.sql) db.exec(f.sql);
    db.close();
    return readFileSync(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function buildApkg(f: Fixture): Buffer {
  const media = Object.entries(f.media ?? {});
  const latest = f.format === 'anki21b';
  const pack = (b: Buffer) => (latest ? zlib.zstdCompressSync(b) : b);
  const map = latest
    ? Buffer.concat(
        media.map(([name, b]) =>
          field(
            1,
            Buffer.concat([
              field(1, name),
              varint(16),
              varint(b.length),
              field(3, Buffer.alloc(20)),
            ]),
          ),
        ),
      )
    : Buffer.from(JSON.stringify(Object.fromEntries(media.map(([name], i) => [i, name]))));
  const entries: Record<string, Uint8Array> = {
    [`collection.${f.format}`]: pack(buildDatabase(f)),
    media: pack(map),
    ...Object.fromEntries(media.map(([, b], i) => [String(i), pack(b)])),
  };
  if (latest) entries.meta = Buffer.from([8, 3]);
  if (f.format !== 'anki2')
    entries['collection.anki2'] = buildDatabase({
      format: 'anki2',
      notes: [{ fields: ['Please update to the latest Anki version', '-', '', ''] }],
    });
  return Buffer.from(zipSync({ ...entries, ...f.entries }, { level: latest ? 0 : 6 }));
}
