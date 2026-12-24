import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAnkiPackage } from '../../src/modules/imports/anki.js';
import { PackageArchive } from '../../src/modules/imports/archive.js';
import { guardCell, unguardCell } from '../../src/modules/imports/cells.js';
import { readCsv } from '../../src/modules/imports/csv.js';
import { buildDraft } from '../../src/modules/imports/draft.js';
import { htmlToPlain } from '../../src/modules/imports/html.js';
import { DEFAULT_LIMITS } from '../../src/modules/imports/limits.js';
import { suggestCsvMapping } from '../../src/modules/imports/mapping.js';
import { sniffImage } from '../../src/modules/imports/images.js';
import type { SourceRow } from '../../src/modules/imports/types.js';
import { buildApkg, PNG } from './fixtures.js';
import type { Fixture } from './fixtures.js';

const MB = 1024 * 1024;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'gvs-units-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function put(bytes: Uint8Array) {
  const file = path.join(dir, 'upload');
  await writeFile(file, bytes);
  return file;
}
async function read(bytes: Uint8Array, limits = {}) {
  const file = await put(bytes);
  const work = await mkdtemp(path.join(dir, 'run-'));
  const result = await readAnkiPackage(file, work, { ...DEFAULT_LIMITS, ...limits });
  return { ...result, work };
}
const deck = (over: Partial<Fixture> = {}): Fixture => ({
  format: 'anki21b',
  notes: [{ fields: ['das Brot', 'bread', '', ''] }],
  ...over,
});

describe('html to plain text', () => {
  it('drops markup, scripts and comments, and keeps media names apart', () => {
    const r = htmlToPlain(
      '<div>das <b>Br&ouml;tchen</b><!-- x --></div><script>alert(1)</script><img alt="a>b" src="br%C3%B6t.png">[sound:a b.mp3]',
    );
    expect(r).toEqual({ text: 'das Brötchen', images: ['br%C3%B6t.png'], sounds: ['a b.mp3'] });
  });

  it('never executes or keeps tricky markup', () => {
    for (const bad of [
      '<img src=x onerror=alert(1)>',
      '<svg/onload=alert(1)>',
      '<scr<script>ipt>alert(1)</script>',
      '<style>@import "x"</style>',
      '<iframe src="javascript:alert(1)"></iframe>',
      '<a href="javascript:alert(1)">',
    ])
      expect(htmlToPlain(bad).text).not.toMatch(/<\w|javascript:|onerror/);
  });

  it('keeps comparison signs, resolves cloze text, removes control, bidi and TTS markup', () => {
    expect(htmlToPlain('a < b').text).toBe('a < b');
    expect(htmlToPlain('Ich {{c1::gehe::verb}} heim').text).toBe('Ich gehe heim');
    expect(htmlToPlain('a\u0000b\u202ec\ud800').text).toBe('abc\ufffd');
    expect(htmlToPlain('x[anki:tts lang=de_DE]Brot[/anki:tts]y').text).toBe('xy');
    expect(htmlToPlain('&constructor;').text).toBe('&constructor;');
  });

  it('stays fast on hostile input', () => {
    const started = performance.now();
    for (const s of [
      '<a "',
      '<',
      '{{c1::',
      '[sound:',
      '&#',
      '<!--',
      "<img src='",
      '::',
      '[anki:tts',
    ])
      htmlToPlain(s.repeat(Math.floor(65536 / s.length)));
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('draft rules', () => {
  const map = { german: 0, english: 1, article: 2, plural: 3 };
  const src = (...text: string[]): SourceRow => ({
    n: 1,
    type: '',
    text,
    images: [],
    sounds: [],
    tags: [],
    cards: [],
  });

  it('takes an article only when the source states it', () => {
    expect(buildDraft(src('das Brot', 'bread'), map).draft).toMatchObject({
      german: 'Brot',
      article: 'das',
      plural: null,
      wordType: 'noun',
    });
    const missing = buildDraft(src('Brot', 'bread'), map);
    expect(missing.draft).toMatchObject({ article: null, wordType: 'other' });
    expect(missing.draft!.flags.article).toMatch(/No article/);
    expect(buildDraft(src('Brot', 'bread', 'x'), map).draft!.article).toBeNull();
    expect(buildDraft(src('das See', 'sea', 'die'), map).draft).toMatchObject({ article: null });
  });

  it('never gives a sentence or a longer text an article or plural', () => {
    expect(buildDraft(src('Das Brot ist gut.', 'x', 'das', 'Brote'), map).draft).toMatchObject({
      german: 'Das Brot ist gut.',
      article: null,
      plural: null,
      wordType: 'sentence',
    });
    for (const text of ['Das stimmt', 'der alte Mann', 'der See, die Seen'])
      expect(buildDraft(src(text, 'x'), map).draft).toMatchObject({ german: text, article: null });
  });

  it('does not expand plural shorthand', () => {
    for (const p of ['-e', '¨-er', '"-e', '~n'])
      expect(buildDraft(src('das Brot', 'bread', '', p), map).draft).toMatchObject({
        plural: null,
      });
    expect(buildDraft(src('das Brot', 'bread', '', 'die Brote'), map).draft!.plural).toBe('Brote');
  });
});

describe('csv', () => {
  const csv = (s: string | Buffer) => readCsv(Buffer.from(s as string), DEFAULT_LIMITS);

  it('detects delimiters, BOMs and encodings', async () => {
    expect((await csv('german;english\nKäse;cheese\n')).source.delimiter).toBe(';');
    expect((await csv('a\tb, c\nd\te, f, g\n')).source.delimiter).toBe('\t');
    const bom = await csv('\ufeffgerman,english\nBrot,bread\n');
    expect(bom.rows[0]!.text[0]).toBe('german');
    const utf16 = await csv(Buffer.from('\ufeffKäse,cheese\n', 'utf16le'));
    expect(utf16).toMatchObject({ source: { encoding: 'utf-16le' } });
    expect(utf16.rows[0]!.text[0]).toBe('Käse');
    const latin = await csv(Buffer.from('K\xe4se,cheese\n', 'latin1'));
    expect(latin.rows[0]!.text[0]).toBe('Käse');
    expect(latin.notices).toHaveLength(1);
  });

  it('reads Anki text exports and keeps row numbers across blank lines', async () => {
    const r = await csv('#separator:tab\n#html:true\nBrot\tbread\n\nK&auml;se\tcheese\n');
    expect(r.rows.map((x) => [x.n, x.text[0]])).toEqual([
      [3, 'Brot'],
      [5, 'Käse'],
    ]);
  });

  it('reports uneven rows, open quotes, binary data, and too many rows', async () => {
    expect((await csv('a,b\nc,d\ne\n')).rows[2]!.warning).toMatch(/1 columns/);
    await expect(csv('a,b\n"c,d\ne,f\n')).rejects.toThrow(/never closed/);
    await expect(csv(Buffer.from([1, 0, 0, 2]))).rejects.toThrow(/not a text file/);
    await expect(csv(' \n ')).rejects.toThrow(/empty/);
    await expect(
      readCsv(Buffer.from('a,b\n'.repeat(12)), { ...DEFAULT_LIMITS, maxRows: 10 }),
    ).rejects.toThrow(/more than 10 rows/);
  });

  it('suggests a mapping from the header names', () => {
    expect(suggestCsvMapping(['English', 'Deutsch', 'Plural', 'Beispiel'])).toEqual({
      german: 1,
      english: 0,
      plural: 2,
      example: 3,
      hasHeader: true,
    });
    expect(suggestCsvMapping(['Brot', 'bread'])).toEqual({
      german: 0,
      english: 1,
      hasHeader: false,
    });
  });

  it('protects formulas and restores them', () => {
    for (const s of ['=1+1', '+1', '-heit', '@x', ' =1', "'=1", '\t=1', '＝1']) {
      expect(guardCell(s)).toBe(`'${s}`);
      expect(unguardCell(guardCell(s))).toBe(s);
    }
    expect(guardCell("geht's")).toBe("geht's");
    expect(unguardCell("'s Brot")).toBe("'s Brot");
  });
});

describe('anki packages', () => {
  it.each(['anki2', 'anki21', 'anki21b'] as const)(
    'reads %s with its media map',
    async (format) => {
      const r = await read(
        buildApkg(
          deck({
            format,
            notes: [{ fields: ['das Brot', 'bread', '<img src="brot.png">', '[sound:b.mp3]'] }],
            media: { 'brot.png': PNG },
          }),
        ),
      );
      expect(r.format).toBe(format);
      expect(r.types[0]).toMatchObject({
        name: 'Vokabeln',
        fields: ['German', 'English', 'Picture', 'Audio'],
        templates: [
          { ord: 0, refs: [0] },
          { ord: 1, refs: [1] },
        ],
      });
      expect(r.rows).toHaveLength(1); // not the dummy "please update" collection
      expect(r.rows[0]).toMatchObject({
        images: [null, null, '0', null],
        text: ['das Brot', 'bread', '', ''],
      });
      expect(r.images).toEqual({ '0': { mime: 'image/png', ext: 'png' } });
    },
  );

  it('checks pictures by content, not by name', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    const r = await read(
      buildApkg(
        deck({
          notes: [{ fields: ['a', 'b', '<img src="x.png">', ''] }],
          media: { 'x.png': svg },
        }),
      ),
    );
    expect(r.images).toEqual({});
    expect(r.notices.join()).toMatch(/Pictures skipped: 1/);
    expect(sniffImage(Buffer.from('GIF89a......'))?.ext).toBe('gif');
  });

  it('ignores traversal names in the zip and in the media map', async () => {
    const r = await read(
      buildApkg(
        deck({
          notes: [{ fields: ['a', 'b', '<img src="../../evil.png">', ''] }],
          media: { '../../evil.png': PNG },
          entries: { '../../escape.txt': Buffer.from('x'), '/etc/x': Buffer.from('x') },
        }),
      ),
    );
    expect(r.images).toEqual({});
    expect(await readdir(r.work)).toEqual([]);
    expect((await readdir(dir)).sort()).toEqual([path.basename(r.work), 'upload'].sort());
  });

  it('stops zip bombs by ratio, by size and by total size', async () => {
    const bomb = zipSync({ 'collection.anki2': new Uint8Array(40 * MB) }, { level: 9 });
    expect(bomb.length).toBeLessThan(100_000);
    await expect(read(bomb)).rejects.toThrow(/too large when unpacked/);
    await expect(read(bomb, { maxRatio: 1e9, maxCollectionBytes: 20 * MB })).rejects.toThrow(
      /too large/,
    );
    await expect(read(bomb, { maxRatio: 1e9, maxTotalBytes: 20 * MB })).rejects.toThrow(
      /too large/,
    );
  });

  it('stops many small entries that are a bomb together', async () => {
    const pictures = Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => [String(i), new Uint8Array(7 * MB)]),
    );
    const file = path.join(dir, 'many.zip');
    await writeFile(file, zipSync(pictures, { level: 9 }));
    const archive = await PackageArchive.open(file, DEFAULT_LIMITS);
    try {
      const all = async () => {
        for (const name of Object.keys(pictures)) await archive.readBuffer(name, { max: 10 * MB });
      };
      await expect(all()).rejects.toThrow(/too large when unpacked/);
    } finally {
      await archive.close();
    }
  });

  it('stops zstd bombs, which look harmless to the zip layer', async () => {
    const inner = zlib.zstdCompressSync(Buffer.alloc(300 * MB));
    const bomb = zipSync({ meta: Buffer.from([8, 3]), 'collection.anki21b': inner }, { level: 0 });
    await expect(read(bomb)).rejects.toThrow(/too large when unpacked/);
    const media = zipSync(
      {
        ...{ meta: Buffer.from([8, 3]) },
        'collection.anki21b': zlib.zstdCompressSync(Buffer.from('x')),
        media: inner,
      },
      { level: 0 },
    );
    await expect(read(media)).rejects.toThrow();
  });

  it('does not trust sizes in headers', async () => {
    const bomb = Buffer.from(
      zipSync({ 'collection.anki2': new Uint8Array(40 * MB) }, { level: 9 }),
    );
    bomb.writeUInt32LE(10, 22); // local header: uncompressed size
    bomb.writeUInt32LE(10, bomb.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24);
    await expect(read(bomb)).rejects.toThrow(/too large when unpacked/);
  });

  it('refuses too many, duplicate, overlapping and encrypted entries', async () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [String(i), PNG]));
    await expect(read(zipSync(many), { maxEntries: 20 })).rejects.toThrow(/too many files/);

    const dirSignature = Buffer.from([0x50, 0x4b, 1, 2]);
    const two = Buffer.from(zipSync({ '1': PNG, '2': PNG }, { level: 0 }));
    const first = two.indexOf(dirSignature);
    const second = two.indexOf(dirSignature, first + 4);
    const overlap = Buffer.from(two);
    overlap.writeUInt32LE(overlap.readUInt32LE(first + 42), second + 42);
    await expect(read(overlap)).rejects.toThrow(/damaged/);
    const twice = Buffer.from(two);
    twice[second + 46] = 0x31;
    await expect(read(twice)).rejects.toThrow(/damaged/);
    const locked = Buffer.from(two);
    locked.writeUInt16LE(1, first + 8);
    await expect(read(locked)).rejects.toThrow(/password/);
  });

  it('reports truncated and altered files', async () => {
    const good = buildApkg(deck({ format: 'anki21' }));
    await expect(read(good.subarray(0, good.length / 2))).rejects.toThrow(/damaged/);
    await expect(read(Buffer.from('PK\x03\x04 not a zip, but long enough'))).rejects.toThrow(
      /damaged/,
    );
    const altered = Buffer.from(good);
    altered[200] = altered[200]! ^ 0xff; // inside the compressed collection
    await expect(read(altered)).rejects.toThrow(/damaged/);
    // The CRC catches a change that still decompresses.
    const stored = Buffer.from(zipSync({ '1': Buffer.alloc(100, 65) }, { level: 0 }));
    stored[60] = 66;
    const archive = await PackageArchive.open(await put(stored), DEFAULT_LIMITS);
    await expect(archive.readBuffer('1', { max: 1000 })).rejects.toThrow(/damaged/);
    await archive.close();
  });

  it('reports malformed and truncated zstd', async () => {
    const pkg = (b: Uint8Array) =>
      zipSync({ meta: Buffer.from([8, 3]), 'collection.anki21b': b }, { level: 0 });
    await expect(read(pkg(Buffer.from('nonsense nonsense')))).rejects.toThrow(/damaged/);
    const frame = zlib.zstdCompressSync(Buffer.from('SQLite format 3\0'.repeat(500)));
    await expect(read(pkg(frame.subarray(0, frame.length - 5)))).rejects.toThrow(/damaged/);
    await expect(read(pkg(new Uint8Array()))).rejects.toThrow(/damaged/);
  });

  it('reports a database that is damaged or not from Anki', async () => {
    const pkg = (b: Uint8Array) => zipSync({ 'collection.anki2': b });
    await expect(read(pkg(Buffer.alloc(5000, 1)))).rejects.toThrow(/damaged/);
    const r = buildApkg(deck({ format: 'anki2', sql: 'DROP TABLE cards' }));
    await expect(read(r)).rejects.toThrow(/does not contain an Anki collection/);
    await expect(read(zipSync({ meta: Buffer.from([8, 9]) }))).rejects.toThrow(/newer Anki/);
  });

  it('refuses views, virtual tables and generated columns in place of tables', async () => {
    for (const sql of [
      `DROP TABLE cards; CREATE VIEW cards AS WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r) SELECT n id, n nid, 0 ord, 0 queue FROM r`,
      'DROP TABLE cards; CREATE VIRTUAL TABLE cards USING fts5(id, nid, ord, queue)',
      'ALTER TABLE cards ADD COLUMN evil AS (length(zeroblob(900000000)))',
    ])
      await expect(read(buildApkg(deck({ format: 'anki2', sql })))).rejects.toThrow(/Anki/);
  });

  it('stops a reader that takes too long, and enforces the note limit', async () => {
    const pkg = buildApkg(
      deck({ notes: Array.from({ length: 30 }, (_, i) => ({ fields: [`w${i}`, 'x'] })) }),
    );
    await expect(read(pkg, { sqliteTimeoutMs: 1 })).rejects.toThrow(/took too long/);
    await expect(read(pkg, { maxRows: 20 })).rejects.toThrow(/too many notes/);
  });
});
