/** Opens an `.apkg` / `.colpkg` package: format detection, collection, media map, referenced images. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { PackageArchive } from './archive.js';
import { ImportError } from './errors.js';
import { decodeEntities, htmlToPlain } from './html.js';
import { sniffImage } from './images.js';
import type { ImageType } from './images.js';
import type { ImportLimits } from './limits.js';
import { readProto } from './protobuf.js';
import { readCollection } from './sqlite-reader.js';
import type { ReviewEvent, SourceCard, SourceImage, SourceRow, SourceType } from './types.js';

export interface AnkiPackage {
  format: 'anki2' | 'anki21' | 'anki21b';
  types: SourceType[];
  rows: SourceRow[];
  /** Extracted images by media key (the numeric zip entry name). */
  images: Record<string, SourceImage>;
  notices: string[];
}

export async function readAnkiPackage(
  file: string,
  /** A new, empty, private directory. */
  dir: string,
  limits: ImportLimits,
  onProgress: (done: number, total: number) => Promise<void> = async () => {},
): Promise<AnkiPackage> {
  const archive = await PackageArchive.open(file, limits);
  try {
    const format = await detectFormat(archive, limits);
    const zstd = format === 'anki21b';
    const dbPath = path.join(dir, 'collection.db');
    await archive.extractToFile(
      `collection.${format}`,
      { max: limits.maxCollectionBytes, zstd },
      dbPath,
    );
    const raw = await readCollection(dbPath, limits);
    await fs.rm(dbPath, { force: true });

    const notices: string[] = [];
    const media = archive.has('media')
      ? parseMediaMap(await archive.readBuffer('media', { max: limits.maxMapBytes, zstd }), zstd)
      : new Map<string, string>();

    const types: SourceType[] = raw.noteTypes.map((t) => ({
      id: t.id,
      name: htmlToPlain(t.name).text.slice(0, 200) || 'Unnamed note type',
      fields: t.fields.map((f, i) => htmlToPlain(f).text.slice(0, 100) || `Field ${i + 1}`),
      templates: t.templates.map((tpl) => ({
        ord: tpl.ord,
        refs: questionFields(tpl.question, t.fields),
      })),
      notes: 0,
    }));
    const byId = new Map(types.map((t) => [t.id, t]));

    const history = groupReviews(raw.reviews, limits);
    if (history.skipped > 0)
      notices.push(
        `${history.skipped} history entries were left out (manual rescheduling, practice without scheduling, or invalid data).`,
      );
    const cardsByNote = new Map<string, SourceCard[]>();
    for (const c of raw.cards) {
      const list = cardsByNote.get(c.nid) ?? [];
      list.push({ ord: c.ord, suspended: c.queue === -1, reviews: history.byCard.get(c.id) ?? [] });
      cardsByNote.set(c.nid, list);
    }

    const rows: SourceRow[] = [];
    const wanted = new Set<string>();
    let missingMedia = 0;
    for (const [i, n] of raw.notes.entries()) {
      if (i % 500 === 499) await new Promise((r) => setImmediate(r)); // keep the API responsive
      const type = byId.get(n.mid);
      if (type) type.notes++;
      const cells = (n.flds ?? '').split('\x1f').slice(0, limits.maxColumns);
      const row: SourceRow = {
        n: i + 1,
        type: n.mid,
        text: [],
        images: [],
        sounds: [],
        tags: n.tags.split(/\s+/).filter(Boolean).slice(0, 50),
        cards: cardsByNote.get(n.id) ?? [],
        ...(n.flds === null && { broken: 'The note is too long.' }),
        ...(!type && { broken: 'The note type of this note is missing in the file.' }),
      };
      for (const cell of cells) {
        const plain = htmlToPlain(cell.slice(0, limits.maxFieldChars));
        row.text.push(plain.text.slice(0, limits.maxFieldText).toWellFormed());
        row.sounds.push(plain.sounds.length > 0);
        const key = plain.images.map((name) => lookup(media, name)).find((k) => k !== undefined);
        if (plain.images.length > 0 && (key === undefined || !archive.has(key))) missingMedia++;
        const usable = key !== undefined && archive.has(key) ? key : null;
        row.images.push(usable);
        if (usable) wanted.add(usable);
      }
      rows.push(row);
    }
    if (missingMedia > 0)
      notices.push(`${missingMedia} pictures are mentioned in the notes but are not in the file.`);

    const images: Record<string, SourceImage> = {};
    let rejected = 0;
    let done = 0;
    for (const key of wanted) {
      const target = path.join(dir, key); // digits only, see the allowlist in archive.ts
      const image = await extractImage(archive, key, zstd, target, limits);
      if (image) images[key] = image;
      else rejected++;
      if (++done % 50 === 0) await onProgress(done, wanted.size);
    }
    if (rejected > 0)
      notices.push(
        `${rejected} pictures were skipped: damaged, larger than ${Math.round(limits.maxImageBytes / 1024 / 1024)} MB, or not PNG, JPEG, GIF or WebP.`,
      );
    return { format, types: types.filter((t) => t.notes > 0), rows, images, notices };
  } finally {
    await archive.close();
  }
}

/** Every new package also holds a dummy `collection.anki2` ("please update"), so the newest format wins. */
async function detectFormat(
  archive: PackageArchive,
  limits: ImportLimits,
): Promise<AnkiPackage['format']> {
  let version = 0;
  if (archive.has('meta')) {
    const meta = await archive.readBuffer('meta', { max: Math.min(1024, limits.maxMapBytes) });
    for (const f of readProto(meta)) if (f.field === 1) version = f.value;
    if (version > 3)
      throw new ImportError(
        'This package was made by a newer Anki version than this app supports. Export it with "Support older Anki versions".',
      );
  }
  if (archive.has('collection.anki21b')) return 'anki21b';
  if (version === 3) throw new ImportError('The package does not contain an Anki collection.');
  if (archive.has('collection.anki21')) return 'anki21';
  if (archive.has('collection.anki2')) return 'anki2';
  throw new ImportError('The package does not contain an Anki collection.');
}

/** Media file name (only ever used as a lookup key) to zip entry name. Path-like names are dropped. */
function parseMediaMap(buf: Buffer, proto: boolean): Map<string, string> {
  const map = new Map<string, string>();
  const add = (name: unknown, key: string) => {
    if (typeof name !== 'string' || !/^\d{1,9}$/.test(key)) return;
    const clean = name.normalize('NFC');
    // eslint-disable-next-line no-control-regex -- NUL in a file name is refused on purpose
    if (!clean || clean.length > 512 || /[/\\\u0000]/.test(clean) || clean.startsWith('..')) return;
    if (!map.has(clean)) map.set(clean, key);
  };
  if (proto) {
    let index = 0;
    for (const entry of readProto(buf)) {
      if (entry.field !== 1) continue;
      let name: string | undefined;
      let key = String(index++);
      for (const f of readProto(entry.bytes)) {
        if (f.field === 1) name = Buffer.from(f.bytes).toString('utf8');
        if (f.field === 255) key = String(f.value);
      }
      add(name, key);
    }
    return map;
  }
  let json: unknown;
  try {
    json = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new ImportError('The list of media files in the package is damaged.');
  }
  if (!json || typeof json !== 'object')
    throw new ImportError('The list of media files in the package is damaged.');
  for (const [key, name] of Object.entries(json)) add(name, key);
  return map;
}

function lookup(media: Map<string, string>, name: string): string | undefined {
  const direct = media.get(name.normalize('NFC'));
  if (direct !== undefined) return direct;
  try {
    return media.get(decodeURIComponent(name).normalize('NFC'));
  } catch {
    return undefined;
  }
}

async function extractImage(
  archive: PackageArchive,
  key: string,
  zstd: boolean,
  target: string,
  limits: ImportLimits,
): Promise<SourceImage | null> {
  let buf: Buffer;
  try {
    buf = await archive.readBuffer(key, { max: limits.maxImageBytes, zstd });
  } catch (err) {
    if (!(err instanceof ImportError)) throw err;
    if (archive.exhausted) throw err; // the whole package is a bomb, not just one picture
    return null;
  }
  const type: ImageType | null = sniffImage(buf);
  if (!type) return null;
  await fs.writeFile(target, buf, { flag: 'wx', mode: 0o600 });
  return { mime: type.mime, ext: type.ext };
}

/** Field indexes a question template shows. Used to tell German → English cards from English → German ones. */
function questionFields(question: string | Uint8Array, fields: string[]): number[] {
  let html = '';
  if (typeof question === 'string') html = question;
  else {
    try {
      for (const f of readProto(question))
        if (f.field === 1) html = Buffer.from(f.bytes).toString('utf8');
    } catch {
      return []; // unknown direction: the history of such cards is not imported
    }
  }
  const refs = new Set<number>();
  for (const m of html.matchAll(/\{\{([^{}#^/][^{}]{0,300})\}\}/g)) {
    const name = decodeEntities(m[1]!).split(':').pop()!.trim();
    const index = fields.indexOf(name);
    if (index >= 0) refs.add(index);
  }
  return [...refs];
}

const RATINGS = ['again', 'hard', 'good', 'easy'] as const;
/** Anki did not exist before this: older timestamps are damage. */
const OLDEST = Date.UTC(2006, 0, 1);

/**
 * revlog rows to review events, following Anki's own rules (rslib/src/revlog/mod.rs):
 * - `is_reset`: type 4 (manual) with factor 0 means the card was reset to new
 * - `is_cramming`: type 3 (filtered) with factor 0 did not affect scheduling
 * - ease 0 is a manual or automatic reschedule without a rating
 */
function groupReviews(rows: readonly (readonly [string, ...number[]])[], limits: ImportLimits) {
  const byCard = new Map<string, ReviewEvent[]>();
  const now = Date.now();
  let skipped = 0;
  for (const [cid, at = 0, ease = 0, ms = 0, type = 0, factor = 0] of rows) {
    const reset = type === 4 && factor === 0;
    const rating = RATINGS[ease - 1];
    const usable = Number.isInteger(at) && at >= OLDEST && at <= now;
    if (!usable || (!reset && (!rating || type >= 4 || (type === 3 && factor === 0)))) {
      skipped++;
      continue;
    }
    const list = byCard.get(cid) ?? [];
    if (list.length >= limits.maxReviewsPerCard) {
      skipped++;
      continue;
    }
    const duration = Math.min(3_600_000, Math.max(0, Math.round(ms)));
    list.push(reset ? [at, null, null] : [at, rating!, duration]);
    byCard.set(cid, list);
  }
  for (const list of byCard.values()) list.sort((a, b) => a[0] - b[0]);
  return { byCard, skipped };
}
