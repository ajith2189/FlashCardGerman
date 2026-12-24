import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createDb } from '../../src/db/client.js';
import { mediaAsset, note } from '../../src/db/schema.js';
import { createLogger } from '../../src/lib/logger.js';
import { createSafeFetch } from '../../src/security/safe-fetch.js';
import { createInviteService } from '../../src/services/invites.js';
import { makeDeck } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex');
const calls: string[] = [];
let mediaDir: string;
let t: ReturnType<typeof setup>;

function setup(dir: string) {
  const config = { ...loadConfig(), MEDIA_DIR: dir };
  const { db, pool } = createDb(config.DATABASE_URL);
  const safeFetch = createSafeFetch({
    userAgent: 'test',
    resolve: async () => ['93.184.216.34'],
    fetchImpl: async (input) => {
      const url = String(input);
      calls.push(url);
      return url.endsWith('.svg')
        ? new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } })
        : new Response(new Uint8Array(PNG), { headers: { 'content-type': 'image/png' } });
    },
  });
  const { app } = createApp({ config, db, logger: createLogger(config), safeFetch });
  const invites = createInviteService(db);
  return {
    app,
    db,
    pool,
    async createUser() {
      const agent = request.agent(app);
      const { code } = await invites.create(null, { role: 'member', expiresInDays: 1 });
      const res = await agent.post('/api/invites/redeem').send({
        code,
        name: 'Media',
        email: `sync-media-${randomUUID()}@example.com`,
        password: 'a long test passphrase',
      });
      expect(res.status).toBe(201);
      return { agent, id: res.body.id as string };
    },
  };
}

beforeAll(async () => {
  mediaDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gvs-sync-media-'));
  t = setup(mediaDir);
});
afterAll(async () => {
  await t.pool.end();
  await fs.rm(mediaDir, { recursive: true });
});

async function noteWith(
  agent: Parameters<typeof makeDeck>[0],
  asset: Partial<typeof mediaAsset.$inferInsert>,
) {
  const { notes } = await makeDeck(agent, ['Foto']);
  const [row] = await t.db
    .insert(mediaAsset)
    .values({
      type: 'image',
      provider: 'wikimedia-commons',
      originalUrl: 'https://upload.wikimedia.org/a.png',
      licence: 'CC BY-SA 4.0',
      cachingAllowed: true,
      ...asset,
    })
    .returning();
  await t.db
    .update(note)
    .set(row!.type === 'image' ? { imageAssetId: row!.id } : { audioAssetId: row!.id })
    .where(eq(note.id, notes[0]!.id));
  return { url: `/api/sync/media/${row!.id}`, noteId: notes[0]!.id };
}

describe('GET /api/sync/media/:id', () => {
  it('serves an image whose licence permits storing, to its owner only', async () => {
    const [a, b] = [await t.createUser(), await t.createUser()];
    const { url, noteId } = await noteWith(a.agent, {});
    const res = await a.agent.get(url);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Buffer.compare(res.body, PNG)).toBe(0);
    expect((await b.agent.get(url)).status).toBe(404);
    expect((await request(t.app).get(url)).status).toBe(401);
    expect((await a.agent.get('/api/sync/media/nope')).status).toBe(404);
    await a.agent.delete(`/api/notes/${noteId}`);
    expect((await a.agent.get(url)).status).toBe(404);
  });

  it('refuses files that must not be cached, without contacting the source', async () => {
    const u = await t.createUser();
    const before = calls.length;
    for (const asset of [
      { provider: 'unsplash', originalUrl: 'https://images.unsplash.com/p', cachingAllowed: false },
      { cachingAllowed: false },
      { licence: ' ' },
      { type: 'audio' as const, provider: 'forvo', cachingAllowed: false },
    ]) {
      const res = await u.agent.get((await noteWith(u.agent, asset)).url);
      expect(res.status).toBe(403);
      expect(res.body.type).toBe('urn:gvs:media:caching-forbidden');
    }
    expect(calls.length).toBe(before);
  });

  it('never loads from Unsplash or an unknown host, even if a flag were wrong', async () => {
    const u = await t.createUser();
    const before = calls.length;
    for (const originalUrl of ['https://images.unsplash.com/p', 'https://evil.example.com/a.png'])
      expect((await u.agent.get((await noteWith(u.agent, { originalUrl })).url)).status).toBe(400);
    expect(calls.length).toBe(before);
    const svg = await noteWith(u.agent, { originalUrl: 'https://upload.wikimedia.org/a.svg' });
    expect((await u.agent.get(svg.url)).status).toBe(502);
  });

  it('serves stored recordings', async () => {
    const u = await t.createUser();
    await fs.mkdir(path.join(mediaDir, 'audio'), { recursive: true });
    await fs.writeFile(path.join(mediaDir, 'audio/x.mp3'), 'ID3human');
    const { url } = await noteWith(u.agent, {
      type: 'audio',
      provider: 'tatoeba',
      storedPath: 'audio/x.mp3',
      exactText: 'Foto',
    });
    const res = await u.agent.get(url).buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('audio/mpeg');
    expect(res.headers['content-length']).toBe('8');
  });
});
