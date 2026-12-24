import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq, sql } from 'drizzle-orm';
import {
  mediaAsset,
  note,
  noteExample,
  tatoebaAudio,
  tatoebaSentence,
} from '../../src/db/schema.js';
import { createMediaTestApp, FIXTURES, MP3_BYTES } from './harness.js';

const t = createMediaTestApp();
let mediaDir: string;
const FAKE_FFMPEG = path.join(FIXTURES, 'fake-ffmpeg.sh');

beforeAll(async () => {
  mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gvs-media-test-'));
  process.env.MEDIA_DIR = mediaDir;
  process.env.UNSPLASH_ACCESS_KEY = 'test-unsplash-key';
  process.env.FFMPEG_PATH = FAKE_FFMPEG;
  delete process.env.FORVO_API_KEY;
  fs.chmodSync(FAKE_FFMPEG, 0o755);
  // Another test file may have left sentences with the same text in the shared database.
  await t.db.execute(sql`truncate tatoeba_sentence cascade`);
  await t.db.insert(tatoebaSentence).values([
    { id: 9001, text: 'Das Brot ist frisch.', author: 'tester', wordCount: 4 },
    { id: 9002, text: 'Ohne Lizenz hier.', author: 'tester', wordCount: 3 },
  ]);
  await t.db.insert(tatoebaAudio).values([
    { id: 7001, sentenceId: 9001, author: 'speakerA', licence: 'CC BY 4.0', ncLicence: false },
    { id: 7002, sentenceId: 9001, author: 'speakerB', licence: 'CC BY-NC 4.0', ncLicence: true },
    { id: 7003, sentenceId: 9001, author: 'speakerC', licence: '', ncLicence: false },
    { id: 7004, sentenceId: 9002, author: 'speakerD', licence: '   ', ncLicence: false },
  ]);
});
afterAll(async () => {
  fs.rmSync(mediaDir, { recursive: true, force: true });
  await t.close();
});
beforeEach(async () => {
  // public assets are shared per provider+ref: start every test without stored audio
  await t.db.update(note).set({ audioAssetId: null });
  await t.db.update(noteExample).set({ audioAssetId: null });
  await t.db.delete(mediaAsset);
  fs.rmSync(path.join(mediaDir, 'audio'), { recursive: true, force: true });
  t.net.calls.length = 0;
  process.env.FFMPEG_PATH = FAKE_FFMPEG;
});

type Agent = Awaited<ReturnType<typeof t.createUser>>['agent'];
const audioSearch = async (agent: Agent, text: string, kind = 'word') =>
  (await agent.get('/api/media/audio/search').query({ text, kind })).body as {
    candidateId: string;
    provider: string;
    providerRef: string;
    mime: string;
    ncLicence: boolean;
    licence: string;
    exactText: string;
    previewUrl: string;
  }[];
const attach = (agent: Agent, body: object) => agent.post('/api/media/attach').send(body);
const storedFiles = () =>
  fs.existsSync(path.join(mediaDir, 'audio')) ? fs.readdirSync(path.join(mediaDir, 'audio')) : [];

describe('authentication', () => {
  it('requires a session on every media endpoint', async () => {
    for (const [m, p] of [
      ['get', '/api/media/audio/search?text=Brot'],
      ['get', '/api/media/images/search?q=bread'],
      ['get', '/api/media/candidates/x/preview'],
      ['post', '/api/media/attach'],
      ['get', '/api/media/6f1d2c0e-8a43-4c41-9d0e-0a5d3f6f0a11/file'],
    ] as const)
      expect((await request(t.app)[m](p).send({})).status, p).toBe(401);
  });
});

describe('audio search', () => {
  it('offers Commons word audio with licence data and no direct third-party URLs', async () => {
    const { agent } = await t.createUser();
    const list = await audioSearch(agent, 'Brot');
    expect(list.map((c) => c.providerRef)).toEqual(['File:De-Brot.ogg', 'File:De-at-Brot.ogg']);
    expect(list[0]).toMatchObject({
      provider: 'wikimedia-commons',
      licence: 'CC BY-SA 3.0',
      ncLicence: false,
      mime: 'audio/mpeg',
    });
    expect(list[1]).toMatchObject({ ncLicence: true });
    expect(list[0]!.previewUrl).toBe(`/api/media/candidates/${list[0]!.candidateId}/preview`);
    expect(JSON.stringify(list)).not.toContain('upload.wikimedia.org');
    expect(t.net.callsTo('tatoeba.org')).toHaveLength(0);
    expect(t.net.callsTo('apifree.forvo.com')).toHaveLength(0); // no key: skipped cleanly
  });

  it('offers Tatoeba audio only for the exact sentence, only with a licence (NC tagged)', async () => {
    const { agent } = await t.createUser();
    const list = await audioSearch(agent, 'Das Brot ist frisch.', 'sentence');
    expect(list.map((c) => c.providerRef)).toEqual(['audio:7001', 'audio:7002']);
    expect(list.map((c) => c.ncLicence)).toEqual([false, true]);
    expect(list.every((c) => c.exactText === 'Das Brot ist frisch.')).toBe(true);
    // near matches get nothing
    for (const near of [
      'Das Brot ist frisch',
      'das Brot ist frisch.',
      'Das Brot ist frisch!',
      'Das Brot ist frisch. ',
    ]) {
      const res = await audioSearch(agent, near, 'sentence');
      if (near.trim() === 'Das Brot ist frisch.')
        expect(res).toHaveLength(2); // surrounding whitespace is trimmed only
      else expect(res, near).toEqual([]);
    }
    // a sentence whose only recordings have an empty licence has no audio at all
    expect(await audioSearch(agent, 'Ohne Lizenz hier.', 'sentence')).toEqual([]);
    // a word search never reaches into sentence recordings
    expect(
      (await audioSearch(agent, 'Das Brot ist frisch.', 'word')).some(
        (c) => c.provider === 'tatoeba',
      ),
    ).toBe(false);
  });

  it('uses Forvo only when a key is configured', async () => {
    const { agent } = await t.createUser();
    process.env.FORVO_API_KEY = 'forvo-test-key';
    try {
      const list = await audioSearch(agent, 'Brot');
      expect(list.some((c) => c.provider === 'forvo')).toBe(true);
      expect(t.net.callsTo('apifree.forvo.com')).toHaveLength(1);
      const forvo = list.find((c) => c.provider === 'forvo')!;
      const { note: n } = await t.noteFor(agent, 'Brot');
      const res = await attach(agent, {
        noteId: n.id,
        kind: 'audio',
        candidateId: forvo.candidateId,
      });
      expect(res.status).toBe(422); // terms forbid storing
    } finally {
      delete process.env.FORVO_API_KEY;
    }
  });

  it('validates input', async () => {
    const { agent } = await t.createUser();
    expect((await agent.get('/api/media/audio/search')).status).toBe(400);
    expect(
      (await agent.get('/api/media/audio/search').query({ text: 'x', kind: 'tts' })).status,
    ).toBe(400);
  });
});

describe('attach audio, serving and isolation', () => {
  it('stores MP3 under a generated name, records provenance and serves it with Range', async () => {
    const owner = await t.createUser();
    const { note: n } = await t.noteFor(owner.agent, 'Brot');
    const [c] = await audioSearch(owner.agent, 'Brot');
    const res = await attach(owner.agent, {
      noteId: n.id,
      kind: 'audio',
      candidateId: c!.candidateId,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      type: 'audio',
      provider: 'wikimedia-commons',
      mime: 'audio/mpeg',
      licence: 'CC BY-SA 3.0',
      author: 'Kampy',
      exactText: 'Brot',
      ncLicence: false,
      aiGenerated: false,
      url: null,
    });

    const [row] = await t.db.select().from(mediaAsset).where(eq(mediaAsset.id, res.body.id));
    expect(row).toMatchObject({
      language: 'de',
      cachingAllowed: true,
      providerRef: 'File:De-Brot.ogg',
    });
    expect(row!.licenceUrl).toContain('creativecommons.org');
    expect(row!.retrievedAt).toBeInstanceOf(Date);
    expect(row!.storedPath).toMatch(/^audio\/[0-9a-f-]{36}\.mp3$/);
    expect(fs.readFileSync(path.join(mediaDir, row!.storedPath!))).toEqual(MP3_BYTES);
    const [dbNote] = await t.db.select().from(note).where(eq(note.id, n.id));
    expect(dbNote!.audioAssetId).toBe(res.body.id);
    // downloads came from the allowlisted host only
    expect(t.net.callsTo('upload.wikimedia.org')).toHaveLength(1);

    const full = await owner.agent.get(`/api/media/${res.body.id}/file`);
    expect(full.status).toBe(200);
    expect(full.headers['content-type']).toBe('audio/mpeg');
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(full.headers['cache-control']).toMatch(/^private/);
    expect(full.body).toEqual(MP3_BYTES);

    const part = await owner.agent
      .get(`/api/media/${res.body.id}/file`)
      .set('Range', 'bytes=2-9')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (d: Buffer) => chunks.push(d));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 2-9/${MP3_BYTES.length}`);
    expect(part.body).toEqual(MP3_BYTES.subarray(2, 10));
    const bad = await owner.agent
      .get(`/api/media/${res.body.id}/file`)
      .set('Range', `bytes=${MP3_BYTES.length + 5}-`);
    expect(bad.status).toBe(416);
    expect(bad.headers['content-range']).toBe(`bytes */${MP3_BYTES.length}`);
  });

  it('answers 404 for other users, foreign notes and unattached assets', async () => {
    const owner = await t.createUser();
    const stranger = await t.createUser();
    const { note: n } = await t.noteFor(owner.agent, 'Brot');
    const { note: strangersNote } = await t.noteFor(stranger.agent, 'Brot');
    const [c] = await audioSearch(owner.agent, 'Brot');

    // attaching to someone else's note
    expect(
      (
        await attach(stranger.agent, {
          noteId: n.id,
          kind: 'audio',
          candidateId: (await audioSearch(stranger.agent, 'Brot'))[0]!.candidateId,
        })
      ).status,
    ).toBe(404);
    // using someone else's candidate id
    expect(
      (
        await attach(stranger.agent, {
          noteId: strangersNote.id,
          kind: 'audio',
          candidateId: c!.candidateId,
        })
      ).status,
    ).toBe(404);
    expect(
      (await stranger.agent.get(`/api/media/candidates/${c!.candidateId}/preview`)).status,
    ).toBe(404);
    // unknown note
    expect(
      (
        await attach(owner.agent, {
          noteId: '6f1d2c0e-8a43-4c41-9d0e-0a5d3f6f0a11',
          kind: 'audio',
          candidateId: c!.candidateId,
        })
      ).status,
    ).toBe(404);

    const ok = await attach(owner.agent, {
      noteId: n.id,
      kind: 'audio',
      candidateId: c!.candidateId,
    });
    expect(ok.status).toBe(201);
    expect((await stranger.agent.get(`/api/media/${ok.body.id}/file`)).status).toBe(404);
    expect((await owner.agent.get(`/api/media/${ok.body.id}/file`)).status).toBe(200);
    expect(
      (await owner.agent.get('/api/media/6f1d2c0e-8a43-4c41-9d0e-0a5d3f6f0a11/file')).status,
    ).toBe(404);
    expect((await owner.agent.get('/api/media/not-a-uuid/file')).status).toBe(404);
  });

  it('lets a user the deck is shared with read the file, until the share is removed', async () => {
    const owner = await t.createUser();
    const friend = await t.createUser();
    const { deck, note: n } = await t.noteFor(owner.agent, 'Brot');
    const [c] = await audioSearch(owner.agent, 'Brot');
    const asset = (
      await attach(owner.agent, { noteId: n.id, kind: 'audio', candidateId: c!.candidateId })
    ).body;

    expect((await friend.agent.get(`/api/media/${asset.id}/file`)).status).toBe(404);
    const share = await owner.agent
      .post(`/api/decks/${deck.id}/shares`)
      .send({ email: friend.email });
    expect(share.status).toBe(201);
    const read = await friend.agent.get(`/api/media/${asset.id}/file`);
    expect(read.status).toBe(200);
    expect(read.body).toEqual(MP3_BYTES);
    // read-only: the friend cannot attach to the shared note
    const [fc] = await audioSearch(friend.agent, 'Brot');
    expect(
      (await attach(friend.agent, { noteId: n.id, kind: 'audio', candidateId: fc!.candidateId }))
        .status,
    ).toBe(404);
    await owner.agent.delete(`/api/decks/${deck.id}/shares/${share.body.id}`);
    expect((await friend.agent.get(`/api/media/${asset.id}/file`)).status).toBe(404);
  });

  it('refuses a recording that is not of exactly the note text', async () => {
    const { agent } = await t.createUser();
    const { note: n } = await t.noteFor(agent, 'Brötchen');
    const [c] = await audioSearch(agent, 'Brot');
    const res = await attach(agent, { noteId: n.id, kind: 'audio', candidateId: c!.candidateId });
    expect(res.status).toBe(409);
    const [dbNote] = await t.db.select().from(note).where(eq(note.id, n.id));
    expect(dbNote!.audioAssetId).toBeNull();
  });

  it('attaches sentence audio to the matching example only', async () => {
    const { agent } = await t.createUser();
    const { note: n } = await t.noteFor(agent, 'Brot', [
      { german: 'Das Brot ist frisch.', english: 'The bread is fresh.' },
      { german: 'Ich esse Brot.', english: 'I eat bread.' },
    ]);
    const fresh = n.examples.find((e: { german: string }) => e.german === 'Das Brot ist frisch.');
    const other = n.examples.find((e: { german: string }) => e.german === 'Ich esse Brot.');
    const [c, nc] = await audioSearch(agent, 'Das Brot ist frisch.', 'sentence');
    expect(
      (
        await attach(agent, {
          noteId: n.id,
          exampleId: other.id,
          kind: 'audio',
          candidateId: c!.candidateId,
        })
      ).status,
    ).toBe(409);
    expect(
      (await attach(agent, { noteId: n.id, kind: 'audio', candidateId: c!.candidateId })).status,
    ).toBe(409);
    const res = await attach(agent, {
      noteId: n.id,
      exampleId: fresh.id,
      kind: 'audio',
      candidateId: nc!.candidateId,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      provider: 'tatoeba',
      ncLicence: true,
      licence: 'CC BY-NC 4.0',
      exactText: 'Das Brot ist frisch.',
    });
    const [ex] = await t.db.select().from(noteExample).where(eq(noteExample.id, fresh.id));
    expect(ex!.audioAssetId).toBe(res.body.id);
    const [otherEx] = await t.db.select().from(noteExample).where(eq(noteExample.id, other.id));
    expect(otherEx!.audioAssetId).toBeNull();
    expect(t.net.callsTo('tatoeba.org').map((x) => x.url.pathname)).toEqual([
      '/audio/download/7002',
    ]);
    expect((await agent.get(`/api/media/${res.body.id}/file`)).status).toBe(200);
  });

  it('replaces the previous asset and removes its orphaned file', async () => {
    const { agent } = await t.createUser();
    const { note: n } = await t.noteFor(agent, 'Brot');
    const [a, b] = await audioSearch(agent, 'Brot');
    const first = (
      await attach(agent, { noteId: n.id, kind: 'audio', candidateId: a!.candidateId })
    ).body;
    const [firstRow] = await t.db.select().from(mediaAsset).where(eq(mediaAsset.id, first.id));
    const firstPath = path.join(mediaDir, firstRow!.storedPath!);
    expect(fs.existsSync(firstPath)).toBe(true);
    const second = await attach(agent, {
      noteId: n.id,
      kind: 'audio',
      candidateId: b!.candidateId,
    });
    expect(second.status).toBe(201);
    expect(second.body.id).not.toBe(first.id);
    expect(await t.db.select().from(mediaAsset).where(eq(mediaAsset.id, first.id))).toHaveLength(0);
    expect(fs.existsSync(firstPath)).toBe(false);
    const [dbNote] = await t.db.select().from(note).where(eq(note.id, n.id));
    expect(dbNote!.audioAssetId).toBe(second.body.id);
  });

  it('shares one stored asset between notes and keeps it while any note uses it', async () => {
    const u1 = await t.createUser();
    const u2 = await t.createUser();
    const { note: n1 } = await t.noteFor(u1.agent, 'Brot');
    const { note: n2 } = await t.noteFor(u2.agent, 'Brot');
    const a1 = (
      await attach(u1.agent, {
        noteId: n1.id,
        kind: 'audio',
        candidateId: (await audioSearch(u1.agent, 'Brot'))[0]!.candidateId,
      })
    ).body;
    const a2 = (
      await attach(u2.agent, {
        noteId: n2.id,
        kind: 'audio',
        candidateId: (await audioSearch(u2.agent, 'Brot'))[0]!.candidateId,
      })
    ).body;
    expect(a2.id).toBe(a1.id);
    // u1 swaps to another recording: the shared asset must survive for u2
    const other = (await audioSearch(u1.agent, 'Brot'))[1]!;
    await attach(u1.agent, { noteId: n1.id, kind: 'audio', candidateId: other.candidateId });
    expect((await u2.agent.get(`/api/media/${a1.id}/file`)).status).toBe(200);
    expect((await u1.agent.get(`/api/media/${a1.id}/file`)).status).toBe(404);
  });

  it('rejects forged, mismatched and wrong-kind candidate ids', async () => {
    const { agent } = await t.createUser();
    const { note: n } = await t.noteFor(agent, 'Brot');
    const [c] = await audioSearch(agent, 'Brot');
    for (const id of ['forged', `${c!.candidateId}x`, 'a.b', c!.candidateId.split('.')[0]!])
      expect(
        (await attach(agent, { noteId: n.id, kind: 'audio', candidateId: id })).status,
        id,
      ).toBe(404);
    expect(
      (await attach(agent, { noteId: n.id, kind: 'image', candidateId: c!.candidateId })).status,
    ).toBe(400);
    expect(t.net.callsTo('upload.wikimedia.org')).toHaveLength(0);
  });

  it('refuses path traversal: tampered stored paths and odd ids never leave the media dir', async () => {
    const { agent } = await t.createUser();
    const { note: n } = await t.noteFor(agent, 'Brot');
    const [c] = await audioSearch(agent, 'Brot');
    const asset = (
      await attach(agent, { noteId: n.id, kind: 'audio', candidateId: c!.candidateId })
    ).body;
    const secret = path.join(path.dirname(mediaDir), `outside-${path.basename(mediaDir)}.mp3`);
    fs.writeFileSync(secret, MP3_BYTES);
    try {
      await t.db
        .update(mediaAsset)
        .set({ storedPath: `../${path.basename(secret)}` })
        .where(eq(mediaAsset.id, asset.id));
      expect((await agent.get(`/api/media/${asset.id}/file`)).status).toBe(404);
      await t.db.update(mediaAsset).set({ storedPath: secret }).where(eq(mediaAsset.id, asset.id));
      expect((await agent.get(`/api/media/${asset.id}/file`)).status).toBe(404);
    } finally {
      fs.rmSync(secret, { force: true });
    }
    expect((await agent.get('/api/media/..%2F..%2Fetc%2Fpasswd/file')).status).toBe(404);
    expect(storedFiles().every((f) => /^[0-9a-f-]{36}\.mp3$/.test(f))).toBe(true);
  });
});

describe('Ogg handling (iPadOS needs MP3)', () => {
  it('converts Ogg to MP3 with ffmpeg at attach time', async () => {
    const { agent } = await t.createUser();
    const { note: n } = await t.noteFor(agent, 'Brot');
    const oggCandidate = (await audioSearch(agent, 'Brot')).find(
      (c) => c.providerRef === 'File:De-at-Brot.ogg',
    )!;
    expect(oggCandidate.mime).toBe('audio/ogg');
    const res = await attach(agent, {
      noteId: n.id,
      kind: 'audio',
      candidateId: oggCandidate.candidateId,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ mime: 'audio/mpeg', ncLicence: true });
    const file = await agent.get(`/api/media/${res.body.id}/file`);
    expect(file.headers['content-type']).toBe('audio/mpeg');
    expect(file.body.toString('latin1')).toContain('converted-by-fake-ffmpeg');
    expect(file.body.subarray(0, 3).toString()).toBe('ID3');
  });

  it('refuses to attach (and stores nothing) when ffmpeg is missing', async () => {
    process.env.FFMPEG_PATH = path.join(mediaDir, 'no-such-ffmpeg');
    const { agent } = await t.createUser();
    const { note: n } = await t.noteFor(agent, 'Brot');
    const before = storedFiles().length;
    const oggCandidate = (await audioSearch(agent, 'Brot')).find(
      (c) => c.providerRef === 'File:De-at-Brot.ogg',
    )!;
    const res = await attach(agent, {
      noteId: n.id,
      kind: 'audio',
      candidateId: oggCandidate.candidateId,
    });
    expect(res.status).toBe(422);
    expect(res.body.type).toBe('urn:gvs:media:needs-conversion');
    const [dbNote] = await t.db.select().from(note).where(eq(note.id, n.id));
    expect(dbNote!.audioAssetId).toBeNull();
    expect(storedFiles().length).toBe(before);
    expect(
      await t.db.select().from(mediaAsset).where(eq(mediaAsset.providerRef, 'File:De-at-Brot.ogg')),
    ).toHaveLength(0);
    // the MP3 candidate is unaffected
    const mp3 = (await audioSearch(agent, 'Brot'))[0]!;
    expect(
      (await attach(agent, { noteId: n.id, kind: 'audio', candidateId: mp3.candidateId })).status,
    ).toBe(201);
  });
});

describe('preview', () => {
  it('streams candidate audio through the API with safe headers', async () => {
    const { agent } = await t.createUser();
    const [c] = await audioSearch(agent, 'Brot');
    const res = await agent.get(c!.previewUrl);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('audio/mpeg');
    expect(res.headers['cache-control']).toMatch(/^private/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body).toEqual(MP3_BYTES);
    expect((await agent.get('/api/media/candidates/not-a-candidate/preview')).status).toBe(404);
  });
});

describe('images', () => {
  it('searches Commons and Openverse (and Unsplash with a key) with mandatory licence data', async () => {
    const { agent } = await t.createUser();
    const res = await agent.get('/api/media/images/search').query({ q: 'bread', page: 2 });
    expect(res.status).toBe(200);
    const providers = new Set(res.body.map((c: { provider: string }) => c.provider));
    expect(providers).toEqual(new Set(['wikimedia-commons', 'openverse', 'unsplash']));
    for (const c of res.body) {
      expect(c.licence).toBeTruthy();
      expect(c.author).toBeTruthy();
      expect(c.attribution).toBeTruthy();
    }
    const unsplash = res.body.find((c: { provider: string }) => c.provider === 'unsplash');
    expect(unsplash.hotlinkOnly).toBe(true);
    const search = t.net.callsTo('api.unsplash.com')[0]!;
    expect(search.headers.get('authorization')).toBe('Client-ID test-unsplash-key');
    expect(search.url.searchParams.get('page')).toBe('2');
    expect((await agent.get('/api/media/images/search')).status).toBe(400);
  });

  it('skips Unsplash without a key', async () => {
    const { agent } = await t.createUser();
    delete process.env.UNSPLASH_ACCESS_KEY;
    try {
      const res = await agent.get('/api/media/images/search').query({ q: 'bread' });
      expect(res.body.some((c: { provider: string }) => c.provider === 'unsplash')).toBe(false);
      expect(t.net.callsTo('api.unsplash.com')).toHaveLength(0);
    } finally {
      process.env.UNSPLASH_ACCESS_KEY = 'test-unsplash-key';
    }
  });

  it('attaches an Unsplash image as a hotlink, triggers download tracking, never stores a file', async () => {
    const { agent } = await t.createUser();
    const { note: n } = await t.noteFor(agent, 'Brot');
    const list = (await agent.get('/api/media/images/search').query({ q: 'bread' })).body;
    const c = list.find((x: { provider: string }) => x.provider === 'unsplash');
    t.net.calls.length = 0;
    const filesBefore = storedFiles().length;
    const res = await attach(agent, { noteId: n.id, kind: 'image', candidateId: c.candidateId });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      type: 'image',
      provider: 'unsplash',
      licence: 'Unsplash License',
      author: 'Annie Spratt',
      url: 'https://images.unsplash.com/photo-1?w=1080',
      altText: 'sliced bread on a board',
    });
    const [row] = await t.db.select().from(mediaAsset).where(eq(mediaAsset.id, res.body.id));
    expect(row).toMatchObject({
      storedPath: null,
      cachingAllowed: false,
      attribution: 'Photo by Annie Spratt on Unsplash',
    });
    const [dbNote] = await t.db.select().from(note).where(eq(note.id, n.id));
    expect(dbNote!.imageAssetId).toBe(res.body.id);
    // exactly one outbound call: the tracking event, with the key, and no image download
    expect(t.net.calls.map((x) => `${x.url.hostname}${x.url.pathname}`)).toEqual([
      'api.unsplash.com/photos/abcDEF123/download',
    ]);
    expect(t.net.calls[0]!.headers.get('authorization')).toBe('Client-ID test-unsplash-key');
    expect(storedFiles().length).toBe(filesBefore);
    // image assets have no file endpoint
    expect((await agent.get(`/api/media/${res.body.id}/file`)).status).toBe(404);
    // an image never goes onto an example
    const ex = await attach(agent, {
      noteId: n.id,
      exampleId: '6f1d2c0e-8a43-4c41-9d0e-0a5d3f6f0a11',
      kind: 'image',
      candidateId: c.candidateId,
    });
    expect(ex.status).toBe(404);
  });

  it('attaches Commons and Openverse images as references with licence data, replacing the old one', async () => {
    const { agent } = await t.createUser();
    const { note: n } = await t.noteFor(agent, 'Brot');
    const list = (await agent.get('/api/media/images/search').query({ q: 'bread' })).body;
    const commons = list.find((x: { provider: string }) => x.provider === 'wikimedia-commons');
    const verse = list.find((x: { provider: string }) => x.provider === 'openverse');
    const a = await attach(agent, {
      noteId: n.id,
      kind: 'image',
      candidateId: commons.candidateId,
    });
    expect(a.status).toBe(201);
    const [rowA] = await t.db.select().from(mediaAsset).where(eq(mediaAsset.id, a.body.id));
    expect(rowA).toMatchObject({
      cachingAllowed: true,
      storedPath: null,
      licence: expect.any(String),
    });
    expect(rowA!.licenceUrl).toContain('creativecommons.org');
    const b = await attach(agent, { noteId: n.id, kind: 'image', candidateId: verse.candidateId });
    expect(b.body).toMatchObject({
      provider: 'openverse',
      author: 'Nikchick',
      licence: 'CC BY-SA 2.0',
    });
    expect(await t.db.select().from(mediaAsset).where(eq(mediaAsset.id, a.body.id))).toHaveLength(
      0,
    );
    // foreign note
    const stranger = await t.createUser();
    const sc = (await stranger.agent.get('/api/media/images/search').query({ q: 'bread' })).body[0];
    expect(
      (await attach(stranger.agent, { noteId: n.id, kind: 'image', candidateId: sc.candidateId }))
        .status,
    ).toBe(404);
  });
});
