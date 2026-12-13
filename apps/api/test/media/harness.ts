import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { loadConfig } from '../../src/config.js';
import { createDb } from '../../src/db/client.js';
import { createLogger } from '../../src/lib/logger.js';
import { createApp } from '../../src/app.js';
import { createInviteService } from '../../src/services/invites.js';
import { buildUserAgent, createSafeFetch } from '../../src/security/safe-fetch.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES = path.resolve(here, '../fixtures/media');
export const fixture = (name: string): string => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

export const MP3_BYTES = Buffer.concat([
  Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'),
  Buffer.from('recorded-human-mp3-'.repeat(20)),
]);
export const OGG_BYTES = Buffer.concat([
  Buffer.from('OggS\x00\x02'),
  Buffer.from('ogg-vorbis-'.repeat(20)),
]);

export interface Call {
  url: URL;
  headers: Headers;
}

/** Recorded-fixture "internet": every outbound request of the app lands here. Nothing is live. */
export function createFakeInternet() {
  const calls: Call[] = [];
  const json = (body: string) =>
    new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8' } });
  const audio = (b: Buffer, type = 'audio/mpeg') =>
    new Response(new Uint8Array(b), { headers: { 'content-type': type } });
  const empty = JSON.stringify({ query: { pages: [] } });

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push({ url, headers: new Headers(init?.headers) });
    const host = url.hostname;
    if (host === 'commons.wikimedia.org') {
      if (url.searchParams.get('generator') === 'search')
        return json(fixture('commons-images.json'));
      return json(
        url.searchParams.get('titles')?.includes('De-Brot.ogg')
          ? fixture('commons-audio.json')
          : empty,
      );
    }
    if (host === 'upload.wikimedia.org') {
      return url.pathname.endsWith('.mp3') ? audio(MP3_BYTES) : audio(OGG_BYTES, 'application/ogg');
    }
    if (host === 'tatoeba.org') return audio(MP3_BYTES);
    if (host === 'api.openverse.org') return json(fixture('openverse.json'));
    if (host === 'api.unsplash.com') {
      return url.pathname.endsWith('/download')
        ? json('{"url":"https://images.unsplash.com/photo-1"}')
        : json(fixture('unsplash.json'));
    }
    if (host === 'apifree.forvo.com') return json(fixture('forvo.json'));
    return new Response('not found', { status: 404 });
  };

  const safeFetch = createSafeFetch({
    fetchImpl,
    resolve: async () => ['93.184.216.34'],
    userAgent: buildUserAgent('German Vocabulary Studio', 'test@example.org'),
  });
  return {
    calls,
    safeFetch,
    fetchImpl,
    callsTo: (host: string) => calls.filter((c) => c.url.hostname === host),
  };
}

export function createMediaTestApp() {
  const net = createFakeInternet();
  const config = loadConfig();
  const { db, pool } = createDb(config.DATABASE_URL);
  const logger = createLogger(config);
  const { app } = createApp({ config, db, logger, safeFetch: net.safeFetch });
  const invites = createInviteService(db);
  let counter = 0;

  async function createUser() {
    counter += 1;
    const email = `media${counter}-${Date.now()}@example.com`;
    const invite = await invites.create(null, { role: 'member', expiresInDays: 1 });
    const agent = request.agent(app);
    const res = await agent.post('/api/invites/redeem').send({
      code: invite.code,
      name: `Media ${counter}`,
      email,
      password: 'a long test passphrase',
    });
    if (res.status !== 201) throw new Error(`registration failed: ${res.status}`);
    return { agent, id: res.body.id as string, email };
  }
  type Agent = Awaited<ReturnType<typeof createUser>>['agent'];

  async function noteFor(
    agent: Agent,
    german = 'Brot',
    examples: { german: string; english: string }[] = [],
  ) {
    const deck = (await agent.post('/api/decks').send({ name: `Deck ${Math.random()}` })).body;
    const created = await agent.post('/api/notes').send({
      deckId: deck.id,
      german,
      english: 'bread',
      wordType: 'other',
      examples,
    });
    if (created.status !== 201)
      throw new Error(`note failed: ${created.status} ${JSON.stringify(created.body)}`);
    return { deck, note: created.body };
  }

  return { app, db, pool, net, createUser, noteFor, close: () => pool.end() };
}
export type MediaTestApp = ReturnType<typeof createMediaTestApp>;
