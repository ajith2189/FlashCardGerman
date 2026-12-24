import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { and, eq } from 'drizzle-orm';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deck, Note } from '@gvs/shared';
import { getScheduler } from '@gvs/study';
import {
  card,
  importJob,
  importStaging,
  mediaAsset,
  note,
  reviewLog,
} from '../../src/db/schema.js';
import type { createMemoryQueue } from '../../src/jobs/queue.js';
import { createImportsModule } from '../../src/modules/imports/index.js';
import { createImportService } from '../../src/modules/imports/service.js';
import { createTestContext } from '../helpers.js';
import { buildApkg, MP3, PNG } from './fixtures.js';

const t = createTestContext();
const queue = t.ctx.jobs as ReturnType<typeof createMemoryQueue>;
const service = createImportService(t.ctx);
type User = Awaited<ReturnType<typeof t.createUser>>;

let media: string;
let user: User;
let deck: Deck;
const previousMediaDir = process.env.MEDIA_DIR;

beforeAll(async () => {
  media = await mkdtemp(path.join(os.tmpdir(), 'gvs-imports-api-'));
  process.env.MEDIA_DIR = media;
  await queue.register(createImportsModule(t.ctx).jobs!);
});
afterAll(async () => {
  if (previousMediaDir === undefined) delete process.env.MEDIA_DIR;
  else process.env.MEDIA_DIR = previousMediaDir;
  await rm(media, { recursive: true, force: true });
  await t.close();
});
beforeEach(async () => {
  user = await t.createUser();
  deck = (await user.agent.post('/api/decks').send({ name: 'Imported' })).body as Deck;
});
afterEach(() => vi.restoreAllMocks());

function upload(u: User, type: 'csv' | 'apkg', body: Buffer | string, filename = `words.${type}`) {
  return u.agent
    .post(`/api/imports?type=${type}&filename=${encodeURIComponent(filename)}`)
    .set('Content-Type', type === 'csv' ? 'text/csv' : 'application/octet-stream')
    .send(Buffer.isBuffer(body) ? body : Buffer.from(body));
}
async function staged(u: User, type: 'csv' | 'apkg', body: Buffer | string) {
  const res = await upload(u, type, body);
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  expect(res.body.status).toBe('pending');
  await queue.drain();
  return job(u, res.body.id as string);
}
const job = async (u: User, id: string) => (await u.agent.get(`/api/imports/${id}`)).body;
async function commit(u: User, id: string, over: Record<string, unknown> = {}) {
  const res = await u.agent.post(`/api/imports/${id}/commit`).send({ deckId: deck.id, ...over });
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  await queue.drain();
  return job(u, id);
}
const notes = async (u: User) =>
  (await u.agent.get('/api/notes?sort=alpha&pageSize=100')).body.items as Note[];
const rows = async (u: User, id: string, filter = 'all') =>
  (await u.agent.get(`/api/imports/${id}/rows?filter=${filter}`)).body;

const CSV = [
  'German,English,Article,Plural,Tags',
  'Brot,bread,das,Brote,"food, a1"',
  'Käse,cheese,,,food',
  ',nothing,,,',
  'Brot,bread,das,Brote,',
  'Das Brot ist gut.,The bread is good.,,,',
].join('\r\n');

describe('csv import', () => {
  it('stages a dry run, writes nothing, and then commits', async () => {
    const j = await staged(user, 'csv', CSV);
    expect(j).toMatchObject({
      status: 'staged',
      filename: 'words.csv',
      rowCount: 5,
      errorCount: 1,
      mapping: { german: 0, english: 1, article: 2, plural: 3, tags: 4, hasHeader: true },
      counts: { total: 5, ready: 3, duplicates: 1, errors: 1 },
    });
    expect(await notes(user)).toEqual([]);

    const preview = await rows(user, j.id);
    expect(preview.items[0]).toMatchObject({ rowNumber: 2, german: 'Brot', article: 'das' });
    expect(preview.items[1].problems.join()).toMatch(/No article/);
    expect((await rows(user, j.id, 'error')).items).toMatchObject([
      { rowNumber: 4, status: 'error', problems: ['The German field is empty.'] },
    ]);

    const done = await commit(user, j.id);
    expect(done).toMatchObject({
      status: 'committed',
      result: { imported: 3, duplicates: 1, errors: 1 },
    });
    const saved = await notes(user);
    expect(saved.map((n) => n.german)).toEqual(['Brot', 'Das Brot ist gut.', 'Käse']);
    expect(saved[0]).toMatchObject({ article: 'das', plural: 'Brote', tags: ['food', 'a1'] });
    expect(saved[0]!.cards).toHaveLength(1);
    expect(saved[1]).toMatchObject({ inputType: 'sentence', article: null, plural: null });
    // Missing grammar stays missing and is flagged.
    expect(saved[2]).toMatchObject({ article: null, plural: null, wordType: 'other' });
    expect(saved[2]!.fieldMeta.article).toMatchObject({ confidence: 0 });
    expect(existsSync(path.join(media, 'import-work', j.id))).toBe(false);
  });

  it('applies a new mapping, and re-reads the file with another delimiter', async () => {
    const j = await staged(user, 'csv', 'bread;Brot|x\ncheese;Käse|y\n');
    expect(j.source.delimiter).toBe(';');
    const put = (body: object) => user.agent.put(`/api/imports/${j.id}/mapping`).send(body);
    expect((await put({ mapping: { german: 1, english: 0, hasHeader: false } })).body.status).toBe(
      'pending',
    );
    await queue.drain();
    expect((await rows(user, j.id)).items[0]).toMatchObject({ german: 'Brot|x', english: 'bread' });

    await put({
      mapping: { german: 1, english: 0, hasHeader: true },
      source: { delimiter: '|', encoding: 'utf-8' },
    });
    await queue.drain();
    const again = await rows(user, j.id);
    expect(again.items).toMatchObject([{ rowNumber: 2, german: 'y', english: 'cheese;Käse' }]);

    expect((await put({ mapping: { german: 1, english: 1 } })).status).toBe(400);
    expect((await put({ mapping: { german: 1, english: 9 } })).status).toBe(400);
  });

  it('skips words the user already has, unless told otherwise', async () => {
    await user.agent
      .post('/api/notes')
      .send({ deckId: deck.id, german: 'Brot', english: 'loaf', wordType: 'noun', article: 'das' });
    const j = await staged(user, 'csv', CSV);
    expect(j.counts).toMatchObject({ ready: 2, duplicates: 2 });
    expect((await rows(user, j.id, 'duplicate')).items[0].problems[0]).toMatch(/already have/);
    expect((await commit(user, j.id)).result).toMatchObject({ imported: 2, duplicates: 2 });

    const all = await staged(user, 'csv', 'Brot,bread\nBrot,bread\n');
    expect((await commit(user, all.id, { skipDuplicates: false })).result.imported).toBe(2);
    expect((await notes(user)).filter((n) => n.german === 'Brot')).toHaveLength(3);
  });

  it('offers the report as a CSV that is safe in a spreadsheet', async () => {
    const j = await staged(user, 'csv', '=cmd()|A0,x\n=HYPERLINK("http://x"),\n');
    const res = await user.agent.get(`/api/imports/${j.id}/report`);
    expect(res.headers['content-disposition']).toMatch(/attachment/);
    expect(res.text).toContain(`"'=HYPERLINK`);
    expect(res.text).not.toMatch(/(^|,)"=/m);
  });
});

describe('anki import', () => {
  const at = Date.UTC(2026, 0, 5, 10);
  const day = 86_400_000;
  const history = {
    0: [
      [at, 3, 4000, 0, 2500],
      [at + day, 3, 3000, 1, 2500],
      [at + 5 * day, 1, 9000, 1, 2300],
      [at + 5 * day + 600_000, 3, 2000, 2, 2300],
      [at + 6 * day, 0, 0, 5, 2300], // automatic reschedule: no rating
      [at + 7 * day, 3, 1000, 3, 0], // practice without scheduling
    ] as [number, number, number, number, number][],
  };
  const apkg = (format: 'anki2' | 'anki21b' = 'anki21b') =>
    buildApkg({
      format,
      notes: [
        {
          fields: ['das <b>Brot</b>', 'bread', '<img src="brot.png">', '[sound:brot.mp3]'],
          tags: 'food essen::brot',
          reviews: history,
        },
        { fields: ['K&auml;se<script>alert(1)</script>', 'cheese', '<img src="brot.png">', ''] },
        { fields: ['', 'empty', '', ''] },
      ],
      media: { 'brot.png': PNG, 'brot.mp3': MP3 },
    });

  it.each(['anki2', 'anki21b'] as const)('imports a %s package with pictures', async (format) => {
    const j = await staged(user, 'apkg', apkg(format));
    expect(j).toMatchObject({
      status: 'staged',
      format,
      counts: { total: 3, ready: 2, errors: 1 },
      recordings: 1,
      reviews: 4,
      images: 1,
    });
    const mapping = Object.values(j.mapping.noteTypes)[0];
    expect(mapping).toEqual({ german: 0, english: 1, image: 2, audio: 3 });

    const done = await commit(user, j.id);
    expect(done.result).toMatchObject({ imported: 2, images: 1, reviews: 0 });
    const [brot, kaese] = await notes(user);
    expect(brot).toMatchObject({
      german: 'Brot',
      article: 'das',
      plural: null,
      tags: ['food', 'essen::brot'],
    });
    expect(kaese!.german).toBe('Käse');
    expect(brot!.imageAssetId).toBe(kaese!.imageAssetId);

    const [asset] = await t.db
      .select()
      .from(mediaAsset)
      .where(eq(mediaAsset.id, brot!.imageAssetId!));
    expect(asset).toMatchObject({
      ownerId: user.id,
      provider: 'anki-import',
      licence: 'Unknown (imported from Anki)',
      cachingAllowed: false,
    });
    const file = await user.agent.get(asset!.originalUrl!);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(file.body as Buffer, PNG)).toBe(0);
    const other = await t.createUser();
    expect((await other.agent.get(asset!.originalUrl!)).status).toBe(404);
  });

  it('never attaches or stores a recording of unknown origin, and says so', async () => {
    const before = (await t.db.select().from(mediaAsset).where(eq(mediaAsset.type, 'audio')))
      .length;
    const j = await staged(user, 'apkg', apkg());
    expect((await rows(user, j.id)).items[0].problems.join()).toMatch(/recording is not imported/);
    await commit(user, j.id);
    const [brot] = await notes(user);
    expect(brot!.audioAssetId).toBeNull();
    expect(JSON.stringify(brot!.fieldMeta.audio)).toMatch(/computer-generated/);
    const after = (await t.db.select().from(mediaAsset).where(eq(mediaAsset.type, 'audio'))).length;
    expect(after).toBe(before);
  });

  it('replays the review history through FSRS when asked', async () => {
    const j = await staged(user, 'apkg', apkg());
    const done = await commit(user, j.id, { importHistory: true });
    expect(done.result).toMatchObject({ reviews: 4, reviewsSkipped: 0 });
    const [brot] = await notes(user);
    // The question side of card 1 shows German, so the history belongs to the German → English card.
    const cards = await t.db.select().from(card).where(eq(card.noteId, brot!.id));
    expect(cards).toHaveLength(2);
    expect(cards.find((c) => c.direction === 'en_to_de')).toMatchObject({ state: 'new', reps: 0 });
    const reviewed = cards.find((c) => c.direction === 'de_to_en')!;
    expect(reviewed).toMatchObject({ lapses: 1 });
    expect(reviewed.lastReview!.getTime()).toBe(at + 5 * day + 600_000);

    const logs = await t.db
      .select()
      .from(reviewLog)
      .where(eq(reviewLog.cardId, reviewed.id))
      .orderBy(reviewLog.reviewedAt);
    expect(logs.map((l) => [l.kind, l.rating])).toEqual([
      ['import', 'good'],
      ['import', 'good'],
      ['import', 'again'],
      ['import', 'good'],
    ]);
    // The same log replayed later (undo, late sync) gives the same state.
    const scheduler = await getScheduler({ desiredRetention: 0.9 });
    const replayed = scheduler.replay(
      logs.map((l) => ({ kind: 'review', rating: l.rating, reviewedAt: l.reviewedAt })),
      reviewed.createdAt,
    );
    expect(replayed.stability).toBeCloseTo(reviewed.stability, 10);
    expect(replayed.due).toBe(reviewed.due.toISOString());
  });

  it('keeps the imported schedule when a late answer arrives and is undone', async () => {
    const reviews: [number, number, number, number, number][] = [
      [at, 3, 100, 0, 2500],
      [at + day, 4, 100, 1, 2500],
      [at + 2 * day, 0, 0, 4, 0], // reset to new
      [at + 3 * day, 3, 100, 0, 2500],
      [at + 4 * day, 3, 100, 1, 2500],
    ];
    const j = await staged(
      user,
      'apkg',
      buildApkg({
        format: 'anki21',
        notes: [{ fields: ['gut', 'good', '', ''], reviews: { 1: reviews } }],
      }),
    );
    await commit(user, j.id, { importHistory: true });
    const [imported] = await t.db.select().from(card).where(eq(card.ownerId, user.id));
    expect(imported).toMatchObject({ direction: 'en_to_de', reps: 2 });
    const logs = await t.db
      .select()
      .from(reviewLog)
      .where(eq(reviewLog.cardId, imported!.id))
      .orderBy(reviewLog.reviewedAt);
    expect(logs.map((l) => l.kind)).toEqual([
      'import',
      'import',
      'manual_reset',
      'import',
      'import',
    ]);
    expect(logs.every((l) => l.stateBefore)).toBe(true);

    const late = randomUUID();
    const answer = await user.agent.post('/api/study/reviews').send({
      clientReviewId: late,
      cardId: imported!.id,
      rating: 'again',
      reviewedAt: new Date(at + 3.5 * day).toISOString(),
    });
    expect(answer.body.memory).toMatchObject({ reps: 3 }); // still counts from the reset
    await user.agent.post('/api/study/reviews/undo').send({
      clientReviewId: randomUUID(),
      undoesClientReviewId: late,
      at: new Date().toISOString(),
    });
    const [restored] = await t.db.select().from(card).where(eq(card.id, imported!.id));
    for (const k of [
      'due',
      'stability',
      'difficulty',
      'reps',
      'lapses',
      'state',
      'lastReview',
    ] as const)
      expect(restored![k], k).toEqual(imported![k]);
  });

  it('leaves out note types that are switched off, and refuses unknown fields', async () => {
    const j = await staged(user, 'apkg', apkg());
    const type = j.types[0].id as string;
    const put = (noteTypes: object) =>
      user.agent.put(`/api/imports/${j.id}/mapping`).send({ mapping: { noteTypes } });
    expect((await put({ [type]: { german: 0, english: 12 } })).status).toBe(400);
    expect((await put({ nope: null })).status).toBe(400);
    expect((await put({ [type]: null })).status).toBe(202);
    await queue.drain();
    expect((await job(user, j.id)).counts).toMatchObject({ ready: 0, errors: 3 });
  });
});

describe('hostile and broken uploads', () => {
  it('fails cleanly, keeps the data and leaves no files', async () => {
    await user.agent.post('/api/notes').send({ deckId: deck.id, german: 'gut', english: 'good' });
    const before = await notes(user);
    const bomb = zipSync({ 'collection.anki2': new Uint8Array(60 * 1024 * 1024) }, { level: 9 });
    const cases: ['apkg' | 'csv', Buffer, RegExp][] = [
      ['apkg', Buffer.from(bomb), /too large when unpacked/],
      ['apkg', buildApkg({ format: 'anki2', notes: [] }).subarray(0, -30), /damaged/],
      ['apkg', Buffer.from(zipSync({ 'readme.txt': Buffer.from('hello') })), /Anki collection/],
      ['csv', Buffer.from('a,b\n"c'), /never closed/],
      ['csv', Buffer.from([1, 2, 0, 3]), /not a text file/],
    ];
    for (const [type, body, message] of cases) {
      const j = await staged(user, type, body);
      expect(j.status).toBe('failed');
      expect(j.error).toMatch(message);
      expect(existsSync(path.join(media, 'import-work', j.id))).toBe(false);
      expect(
        (await user.agent.post(`/api/imports/${j.id}/commit`).send({ deckId: deck.id })).status,
      ).toBe(409);
    }
    expect(await notes(user)).toEqual(before);
  });

  it('checks the request itself', async () => {
    expect((await upload(user, 'apkg', 'not a zip')).status).toBe(400);
    expect((await upload(user, 'csv', '')).status).toBe(400);
    expect((await upload(user, 'csv', Buffer.alloc(11 * 1024 * 1024, 97))).status).toBe(413);
    expect(
      (await user.agent.post('/api/imports?type=exe').set('Content-Type', 'text/csv').send('a'))
        .status,
    ).toBe(400);
    const cross = await user.agent
      .post('/api/imports?type=csv')
      .set('Content-Type', 'text/csv')
      .set('Sec-Fetch-Site', 'cross-site')
      .send('a,b');
    expect(cross.status).toBe(403);
    const named = await upload(user, 'csv', 'a,b', '../../etc/pass\u202ewd.csv');
    expect(named.body.filename).toBe('passwd.csv');
    await queue.drain();
  });
});

describe('failures, retries and concurrency', () => {
  it('rolls back everything when a commit fails half way, and can be repeated', async () => {
    const lines = Array.from({ length: 450 }, (_, i) => `Wort${i},word ${i}`).join('\n');
    const j = await staged(user, 'csv', lines);
    // The last row, in the third batch, breaks a database rule.
    const target = await t.db.select().from(importStaging).where(eq(importStaging.jobId, j.id));
    const broken = target.at(-1)!;
    const good = broken.row as { draft: Record<string, unknown> };
    await t.db
      .update(importStaging)
      .set({ row: { ...good, draft: { ...good.draft, article: 'das' } } }) // violates a CHECK
      .where(eq(importStaging.id, broken.id));

    const failed = await commit(user, j.id);
    expect(failed.status).toBe('staged');
    expect(failed.error).toMatch(/Nothing was imported/);
    expect(failed.error).not.toMatch(/constraint|note_/);
    expect(await notes(user)).toEqual([]);
    expect(await t.db.select().from(card).where(eq(card.ownerId, user.id))).toEqual([]);

    await t.db.update(importStaging).set({ row: good }).where(eq(importStaging.id, broken.id));
    const done = await commit(user, j.id);
    expect(done).toMatchObject({ status: 'committed', error: null, result: { imported: 450 } });
  });

  it('removes copied pictures when the commit is rolled back', async () => {
    const pkg = buildApkg({
      format: 'anki21b',
      notes: [{ fields: ['Brot', 'bread', '<img src="a.png">', ''] }],
      media: { 'a.png': PNG },
    });
    const j = await staged(user, 'apkg', pkg);
    const [row] = await t.db.select().from(importStaging).where(eq(importStaging.jobId, j.id));
    const good = row!.row as { draft: Record<string, unknown> };
    await t.db
      .update(importStaging)
      .set({ row: { ...good, draft: { ...good.draft, article: 'das' } } })
      .where(eq(importStaging.id, row!.id));
    const files = async () => (await readdir(path.join(media, 'imported')).catch(() => [])).length;
    const before = await files();
    expect((await commit(user, j.id)).status).toBe('staged');
    expect(await files()).toBe(before);
  });

  it('imports once when a job is delivered several times, at once or later', async () => {
    const j = await staged(user, 'csv', CSV);
    await user.agent.post(`/api/imports/${j.id}/commit`).send({ deckId: deck.id });
    await Promise.all([service.run(j.id), service.run(j.id), service.run(j.id)]);
    await queue.drain();
    await service.run(j.id);
    expect(await job(user, j.id)).toMatchObject({ status: 'committed', result: { imported: 3 } });
    expect(await notes(user)).toHaveLength(3);
  });

  it('analyses once when delivered twice at the same time', async () => {
    const res = await upload(user, 'csv', CSV);
    await Promise.all([service.run(res.body.id), service.run(res.body.id)]);
    await queue.drain();
    expect((await rows(user, res.body.id)).total).toBe(5);
  });

  it('resumes a step whose process died', async () => {
    const j = await staged(user, 'csv', CSV);
    await user.agent.post(`/api/imports/${j.id}/commit`).send({ deckId: deck.id });
    const [row] = await t.db.select().from(importJob).where(eq(importJob.id, j.id));
    await t.db
      .update(importJob)
      .set({ status: 'running', progress: { ...row!.progress, phase: 'committing' } })
      .where(eq(importJob.id, j.id));
    await queue.drain();
    expect((await job(user, j.id)).status).toBe('committed');
  });

  it('does not add a word twice when two imports are committed together', async () => {
    const a = await staged(user, 'csv', CSV);
    const b = await staged(user, 'csv', CSV);
    for (const j of [a, b])
      await user.agent.post(`/api/imports/${j.id}/commit`).send({ deckId: deck.id });
    await Promise.all([service.run(a.id), service.run(b.id)]);
    await queue.drain();
    expect(await notes(user)).toHaveLength(3);
    const results = [await job(user, a.id), await job(user, b.id)].map((j) => j.result.imported);
    expect(results.sort()).toEqual([0, 3]);
  });

  it('accepts only one of two simultaneous commit requests', async () => {
    const j = await staged(user, 'csv', CSV);
    const send = () => user.agent.post(`/api/imports/${j.id}/commit`).send({ deckId: deck.id });
    const statuses = (await Promise.all([send(), send()])).map((r) => r.status).sort();
    expect(statuses).toEqual([202, 409]);
    expect((await user.agent.delete(`/api/imports/${j.id}`)).status).toBe(409); // busy
    await queue.drain();
  });

  it('goes back to the preview when the deck disappears before the commit runs', async () => {
    const j = await staged(user, 'csv', CSV);
    await user.agent.post(`/api/imports/${j.id}/commit`).send({ deckId: deck.id });
    await user.agent.delete(`/api/decks/${deck.id}`);
    await queue.drain();
    expect(await job(user, j.id)).toMatchObject({
      status: 'staged',
      error: expect.stringMatching(/deck no longer exists/),
    });
  });

  it('gives up the upload when the queue is down', async () => {
    vi.spyOn(queue, 'enqueue').mockRejectedValueOnce(new Error('down'));
    expect((await upload(user, 'csv', CSV)).status).toBe(500);
    expect((await user.agent.get('/api/imports')).body).toEqual([]);
  });

  it('limits analysed files that wait, and accepts no compressed request bodies', async () => {
    for (let i = 0; i < 5; i++) await staged(user, 'csv', Buffer.from(CSV));
    const refused = await upload(user, 'csv', CSV);
    expect(refused.status).toBe(429);
    expect(refused.body.detail).toMatch(/Import or discard one/);
    const packed = await user.agent
      .post('/api/imports?type=csv&filename=a.csv')
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Encoding', 'gzip')
      .send(gzipSync(Buffer.alloc(1024 * 1024, 97)));
    expect(packed.status).toBe(415);
  });

  it('limits running imports per user', async () => {
    for (let i = 0; i < 3; i++) expect((await upload(user, 'csv', CSV)).status).toBe(202);
    expect((await upload(user, 'csv', CSV)).status).toBe(429);
    await queue.drain();
    expect((await upload(user, 'csv', CSV)).status).toBe(202);
    await queue.drain();
  });

  it('sweeps files nobody refers to, and only those', async () => {
    const name = '00000000-0000-4000-8000-000000000000';
    const orphan = path.join(media, 'imported', `${name}.png`);
    const foreign = path.join(media, 'imported', 'keep.txt');
    const j = await staged(user, 'csv', CSV);
    await writeFile(orphan, PNG);
    await writeFile(foreign, 'x');
    const old = new Date(Date.now() - 2 * 3600_000);
    for (const f of [orphan, foreign, path.join(media, 'import-work', j.id)])
      await utimes(f, old, old);
    await service.sweep();
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(foreign)).toBe(true);
    expect(existsSync(path.join(media, 'import-work', j.id))).toBe(true); // still staged
    await service.sweep(Date.now() + 8 * 86_400_000);
    expect(await job(user, j.id)).toMatchObject({ status: 'failed' });
    expect(existsSync(path.join(media, 'import-work', j.id))).toBe(false);
  });
});

describe('isolation', () => {
  it('hides imports from other users and from anonymous requests', async () => {
    const j = await staged(user, 'csv', CSV);
    const other = await t.createUser();
    const theirs = (await other.agent.post('/api/decks').send({ name: 'Theirs' })).body as Deck;
    const base = `/api/imports/${j.id}`;
    const mapping = { mapping: { german: 0, english: 1 } };
    const calls = [
      (a: typeof other.agent) => a.get(base),
      (a: typeof other.agent) => a.get(`${base}/rows`),
      (a: typeof other.agent) => a.get(`${base}/report`),
      (a: typeof other.agent) => a.put(`${base}/mapping`).send(mapping),
      (a: typeof other.agent) => a.post(`${base}/commit`).send({ deckId: theirs.id }),
      (a: typeof other.agent) => a.delete(base),
    ];
    const anonymous = request.agent(t.app);
    for (const call of calls) {
      expect((await call(other.agent)).status).toBe(404);
      expect((await call(anonymous)).status).toBe(401);
    }
    expect((await other.agent.get('/api/imports')).body).toEqual([]);
    expect((await upload({ ...user, agent: anonymous }, 'csv', CSV)).status).toBe(401);
    // Nor can anyone import into a deck that is not theirs.
    const res = await user.agent.post(`${base}/commit`).send({ deckId: theirs.id });
    expect(res.status).toBe(404);
    expect((await job(user, j.id)).status).toBe('staged');
  });
});

describe('exports', () => {
  const binary = (r: request.Response, done: (e: Error | null, b: Buffer) => void) => {
    const parts: Buffer[] = [];
    r.on('data', (c: Buffer) => parts.push(c));
    r.on('end', () => done(null, Buffer.concat(parts)));
  };

  async function fill(u: User) {
    const d = (await u.agent.post('/api/decks').send({ name: '=Deck' })).body as Deck;
    await u.agent.post('/api/notes').send({
      deckId: d.id,
      german: 'Brot',
      english: '=1+1',
      wordType: 'noun',
      article: 'das',
      plural: 'Brote',
      tags: ['food'],
      sources: [{ source: 'dictionary' }],
      examples: [
        {
          german: 'Ich esse Brot.',
          english: 'I eat bread.',
          source: 'tatoeba',
          author: 'anna',
          licence: 'CC BY 2.0 FR',
        },
      ],
    });
    await u.agent.post('/api/notes').send({ deckId: deck.id, german: 'gut', english: 'good' });
    return d;
  }

  it('writes a CSV that is safe in a spreadsheet and can be imported again', async () => {
    const d = await fill(user);
    const res = await user.agent.get(`/api/exports/csv?deckId=${d.id}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="vocabulary-.*\.csv"/);
    expect(res.text.startsWith('\ufeff"deck","german"')).toBe(true);
    expect(res.text).toContain(`"'=Deck","Brot","das","Brote"`);
    expect(res.text).toContain(`"'=1+1"`);
    expect(res.text).toContain('CC BY 2.0 FR, anna');
    expect(res.text).toContain('CC BY-SA 4.0 (Wiktionary)');
    expect(res.text).not.toContain('gut');

    const other = await t.createUser();
    const j = await staged(other, 'csv', res.text);
    expect((await rows(other, j.id)).items[0]).toMatchObject({
      german: 'Brot',
      english: '=1+1',
      article: 'das',
      plural: 'Brote',
      example: 'Ich esse Brot.',
      problems: [],
    });
  });

  it('exports JSON and Anki text for one deck or for everything', async () => {
    const d = await fill(user);
    const all = (await user.agent.get('/api/exports/json')).body;
    expect(all).toMatchObject({ format: 'gvs-export', version: 1 });
    expect(all.licenceNotice).toMatch(/CC BY-SA 4\.0/);
    expect(all.decks.flatMap((x: { notes: unknown[] }) => x.notes)).toHaveLength(2);
    const one = (await user.agent.get(`/api/exports/json?deckId=${d.id}`)).body;
    expect(one.decks).toHaveLength(1);
    expect(one.decks[0].notes[0].examples[0]).toMatchObject({ author: 'anna' });
    const anki = await user.agent.get(`/api/exports/anki?deckId=${d.id}`);
    expect(anki.text).toMatch(/^#separator:tab\n#html:false\n/);
    expect(anki.text).toContain('"das Brot"\t"=1+1"\t"Brote"');
  });

  it('packs a full backup without secrets, tokens or data of others', async () => {
    const other = await t.createUser();
    await other.agent.post('/api/decks').send({ name: 'Private of other' });
    const j = await staged(
      user,
      'apkg',
      buildApkg({
        format: 'anki21b',
        notes: [
          {
            fields: ['das Brot', 'bread', '<img src="a.png">', ''],
            reviews: { 0: [[Date.UTC(2026, 1, 1), 3, 100, 0, 2500]] },
          },
        ],
        media: { 'a.png': PNG },
      }),
    );
    await commit(user, j.id, { importHistory: true });
    const [mine] = await notes(user);
    // A reference to another user's private file must not leak its details.
    const [secret] = await t.db
      .insert(mediaAsset)
      .values({
        ownerId: other.id,
        type: 'image',
        provider: 'upload',
        licence: 'private-licence-of-other',
        storedPath: 'imported/secret.png',
      })
      .returning();
    await user.agent.post('/api/notes').send({ deckId: deck.id, german: 'gut', english: 'good' });
    await t.db
      .update(note)
      .set({ imageAssetId: secret!.id })
      .where(and(eq(note.ownerId, user.id), eq(note.german, 'gut')));

    const res = await user.agent
      .get('/api/exports/backup')
      .buffer(true)
      .parse(binary as never);
    expect(res.headers['content-type']).toBe('application/zip');
    const zip = unzipSync(res.body as Buffer);
    const text = strFromU8(zip['backup.json']!);
    const backup = JSON.parse(text);
    expect(backup).toMatchObject({
      format: 'gvs-backup',
      account: { email: user.email },
      settings: { desiredRetention: 0.9 },
    });
    expect(backup.cards).toHaveLength(3);
    expect(backup.reviews).toMatchObject([{ kind: 'import', rating: 'good' }]);
    const picture = Object.keys(zip).find((n) => n.startsWith('media/'))!;
    expect(Buffer.compare(Buffer.from(zip[picture]!), PNG)).toBe(0);
    expect(backup.decks[0].notes.find((n: { id: string }) => n.id === mine!.id).image.file).toBe(
      picture,
    );
    for (const word of [
      other.id,
      other.email,
      'Private of other',
      'private-licence',
      'password',
      'token',
    ])
      expect(text).not.toContain(word);
  });

  it('answers 404 for a deck of another user, 401 without a session, and leaves no temporary files', async () => {
    const count = async () =>
      (await readdir(os.tmpdir())).filter((f) => f.startsWith('gvs-export-')).length;
    const before = await count();
    const other = await t.createUser();
    for (const kind of ['csv', 'json', 'anki']) {
      expect((await other.agent.get(`/api/exports/${kind}?deckId=${deck.id}`)).status).toBe(404);
      expect((await other.agent.get(`/api/exports/${kind}?deckId=x`)).status).toBe(400);
      expect((await other.agent.get(`/api/exports/${kind}`)).status).toBe(200);
    }
    for (const kind of ['csv', 'json', 'anki', 'backup'])
      expect((await request(t.app).get(`/api/exports/${kind}`)).status).toBe(401);
    // The file is removed just after the last byte was sent.
    await vi.waitFor(async () => expect(await count()).toBe(before));
  });
});

describe('upload and account deletion', () => {
  it('checks the session before it reads the file', async () => {
    // The body parser answers 415 to an unknown encoding, so a 401 proves that it was not reached.
    const res = await request(t.app)
      .post('/api/imports?type=csv&filename=a.csv')
      .set('Content-Type', 'text/csv')
      .set('Content-Encoding', 'unknown')
      .send(Buffer.from('a,b'));
    expect(res.status).toBe(401);
  });

  it('removes the private files of a deleted account at once, and nobody else’s', async () => {
    const make = async (u: User) => {
      const d = (await u.agent.post('/api/decks').send({ name: 'Pictures' })).body as Deck;
      const pkg = buildApkg({
        format: 'anki21b',
        notes: [{ fields: ['Hund', 'dog', '<img src="dog.png">', ''] }],
        media: { 'dog.png': PNG },
      });
      const done = await commit(u, (await staged(u, 'apkg', pkg)).id, { deckId: d.id });
      expect(done.result.images).toBe(1);
      await staged(u, 'csv', 'german,english\nBrot,bread\n'); // never committed
    };
    const other = await t.createUser();
    await make(user);
    await make(other);
    const pictures = async () => (await readdir(path.join(media, 'imported'))).length;
    const uploads = async () => (await readdir(path.join(media, 'import-work'))).length;
    const before = [await pictures(), await uploads()];
    const res = await user.agent.delete('/api/me').send({ password: user.password });
    expect(res.status).toBeLessThan(300);
    expect([await pictures(), await uploads()]).toEqual([before[0]! - 1, before[1]! - 1]);
  });
});
