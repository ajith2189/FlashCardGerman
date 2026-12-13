import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type {
  AttachMedia,
  AudioCandidate,
  AudioProvider,
  ImageCandidate,
  ImageProvider,
  MediaAsset,
} from '@gvs/shared';
import type { AppContext } from '../../context.js';
import { deck, deckShare, mediaAsset, note, noteExample } from '../../db/schema.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { convertToMp3, ffmpegAvailable, sniffAudio } from './audio-format.js';
import { createCandidateSigner } from './candidates.js';
import { createCommonsAudioProvider } from './providers/commons-audio.js';
import { createCommonsImageProvider } from './providers/commons-images.js';
import { createForvoProvider } from './providers/forvo.js';
import { createOpenverseProvider } from './providers/openverse.js';
import { createTatoebaAudioProvider } from './providers/tatoeba-audio.js';
import { createUnsplashProvider, triggerUnsplashDownload } from './providers/unsplash.js';
import { appSlug, mediaDir, setting } from './settings.js';
import type { RichAudioCandidate, RichImageCandidate } from './types.js';

export interface MediaServiceOptions {
  /** Override the providers (tests, or the main agent). Default: Commons, Tatoeba and Forvo when keyed. */
  audioProviders?: AudioProvider[];
  imageProviders?: ImageProvider[];
}

type AssetRow = typeof mediaAsset.$inferSelect;
const nfc = (s: string) => s.normalize('NFC').trim();
const MANAGED_PROVIDERS = ['wikimedia-commons', 'tatoeba', 'forvo', 'openverse', 'unsplash'];

export function toAssetDto(row: AssetRow): MediaAsset {
  return {
    id: row.id,
    type: row.type,
    provider: row.provider,
    mime: row.mime,
    licence: row.licence,
    licenceUrl: row.licenceUrl,
    attribution: row.attribution,
    author: row.author,
    exactText: row.exactText,
    altText: row.altText,
    ncLicence: row.ncLicence,
    aiGenerated: row.aiGenerated,
    // stored audio is served by /api/media/:id/file; hotlinked images carry the remote URL
    url: row.storedPath ? null : row.originalUrl,
  };
}

export function createMediaService(ctx: AppContext, opts: MediaServiceOptions = {}) {
  const { db, safeFetch, logger } = ctx;
  const signer = createCandidateSigner(ctx.config.BETTER_AUTH_SECRET);

  const audioProviders = (): AudioProvider[] => {
    if (opts.audioProviders) return opts.audioProviders;
    const list = [
      createCommonsAudioProvider({ safeFetch }),
      createTatoebaAudioProvider({ db, safeFetch }),
    ];
    const forvoKey = setting(ctx, 'FORVO_API_KEY');
    if (forvoKey) list.push(createForvoProvider({ safeFetch, apiKey: forvoKey }));
    return list;
  };
  const imageProviders = (): ImageProvider[] => {
    if (opts.imageProviders) return opts.imageProviders;
    const list = [
      createCommonsImageProvider({ safeFetch }),
      createOpenverseProvider({ safeFetch }),
    ];
    const key = setting(ctx, 'UNSPLASH_ACCESS_KEY');
    if (key)
      list.push(createUnsplashProvider({ safeFetch, accessKey: key, appSlug: appSlug(ctx) }));
    return list;
  };

  async function settled<T>(what: string, ps: Promise<T[]>[], ids: string[]): Promise<T[]> {
    const results = await Promise.allSettled(ps);
    const out: T[] = [];
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') out.push(...r.value);
      else logger.warn({ provider: ids[i], err: String(r.reason) }, `${what} provider failed`);
    });
    return out;
  }

  // ---- search -----------------------------------------------------------------------------------

  /** Human recordings only. `userId` binds the signed candidate ids to the caller. */
  async function findAudio(
    text: string,
    kind: 'word' | 'sentence',
    { userId }: { userId: string },
  ): Promise<AudioCandidate[]> {
    const exact = nfc(text);
    const providers = audioProviders();
    const found = (await settled(
      'audio',
      providers.map((p) => p.search({ text: exact, kind })),
      providers.map((p) => p.id),
    )) as RichAudioCandidate[];
    const seen = new Set<string>();
    const out: AudioCandidate[] = [];
    for (const c of found) {
      const key = `${c.provider}:${c.providerRef}`;
      // defence in depth: whatever a provider says, only exact text with a licence is offered
      if (seen.has(key) || nfc(c.exactText) !== exact || !c.licence.trim() || !c.source?.url)
        continue;
      seen.add(key);
      const { source, cachingAllowed, previewUrl: _p, candidateId: _c, ...rest } = c;
      const id = signer.sign({ t: 'audio', c: { ...rest, source, cachingAllowed } }, userId);
      out.push({ ...rest, candidateId: id, previewUrl: `/api/media/candidates/${id}/preview` });
    }
    return out;
  }

  async function findImages(
    q: string,
    { userId, page = 1 }: { userId: string; page?: number },
  ): Promise<ImageCandidate[]> {
    const providers = imageProviders();
    const found = (await settled(
      'image',
      providers.map((p) => p.search({ q, page })),
      providers.map((p) => p.id),
    )) as RichImageCandidate[];
    const seen = new Set<string>();
    const out: ImageCandidate[] = [];
    for (const c of found) {
      const key = `${c.provider}:${c.providerRef}`;
      if (seen.has(key) || !c.licence.trim() || !c.attribution.trim() || !c.author.trim()) continue;
      seen.add(key);
      const { source, cachingAllowed, ...rest } = c;
      const id = signer.sign({ t: 'image', c: { ...rest, source, cachingAllowed } }, userId);
      out.push({ ...rest, candidateId: id });
    }
    return out;
  }

  // ---- audio bytes ------------------------------------------------------------------------------

  const providerFor = (id: string) => {
    const p = audioProviders().find((x) => x.id === id);
    if (!p) throw notFound('Candidate');
    return p;
  };

  /** Returns MP3 bytes, converting Ogg/WebM with ffmpeg; refuses when conversion is impossible. */
  async function fetchMp3(
    c: RichAudioCandidate,
    { allowRaw = false }: { allowRaw?: boolean } = {},
  ): Promise<{ body: Buffer; mime: string; converted: boolean }> {
    const { body } = await providerFor(c.provider).fetchAudio(c);
    const format = sniffAudio(body);
    if (!format)
      throw new HttpError(502, 'Bad Gateway', 'The source did not return an audio file.');
    if (format === 'mp3') return { body: Buffer.from(body), mime: 'audio/mpeg', converted: false };
    const bin = setting(ctx, 'FFMPEG_PATH') ?? 'ffmpeg';
    if (!(await ffmpegAvailable(bin))) {
      if (allowRaw) return { body: Buffer.from(body), mime: 'audio/ogg', converted: false };
      throw new HttpError(
        422,
        'Unprocessable Content',
        'This recording is an Ogg/WebM file and ffmpeg is not installed, so it cannot be converted to MP3 for iPad. It was not attached.',
        'urn:gvs:media:needs-conversion',
      );
    }
    return { body: await convertToMp3(bin, body), mime: 'audio/mpeg', converted: true };
  }

  /** For the preview endpoint: audio streamed through the API from a verified candidate. */
  async function previewAudio(userId: string, candidateId: string) {
    const payload = signer.verify(candidateId, userId);
    if (payload.t !== 'audio') throw notFound('Candidate');
    return fetchMp3(payload.c as RichAudioCandidate, { allowRaw: true });
  }

  // ---- attach -----------------------------------------------------------------------------------

  async function releaseIfOrphan(assetId: string | null | undefined) {
    if (!assetId) return;
    const [asset] = await db.select().from(mediaAsset).where(eq(mediaAsset.id, assetId));
    if (!asset || !MANAGED_PROVIDERS.includes(asset.provider)) return;
    const [refs] = await db
      .select({
        n: sql<number>`(select count(*) from ${note} where ${note.audioAssetId} = ${assetId} or ${note.imageAssetId} = ${assetId})
          + (select count(*) from ${noteExample} where ${noteExample.audioAssetId} = ${assetId})`.mapWith(
          Number,
        ),
      })
      .from(sql`(select 1) as t`);
    if (refs && refs.n > 0) return;
    await db.delete(mediaAsset).where(eq(mediaAsset.id, assetId));
    if (asset.storedPath)
      await fs.rm(resolveStored(asset.storedPath), { force: true }).catch(() => undefined);
  }

  /** Stored paths are generated ids under the media dir; this refuses anything that escapes it. */
  function resolveStored(rel: string): string {
    const root = mediaDir(ctx);
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(root + path.sep)) throw notFound('File');
    return abs;
  }

  /** Public assets (owner null) are shared per provider + providerRef; a second attach reuses the row. */
  async function insertOrReuse(values: typeof mediaAsset.$inferInsert): Promise<AssetRow> {
    const find = async () => {
      if (!values.providerRef) return undefined;
      const [row] = await db
        .select()
        .from(mediaAsset)
        .where(
          and(
            eq(mediaAsset.provider, values.provider),
            eq(mediaAsset.providerRef, values.providerRef),
            isNull(mediaAsset.ownerId),
          ),
        );
      return row;
    };
    const existing = await find();
    if (existing) return existing;
    try {
      const [row] = await db.insert(mediaAsset).values(values).returning();
      return row!;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        const again = await find();
        if (again) return again;
      }
      throw err;
    }
  }

  async function attach(userId: string, input: AttachMedia): Promise<MediaAsset> {
    const payload = signer.verify(input.candidateId, userId);
    if (payload.t !== input.kind) throw new HttpError(400, 'Bad Request', 'Wrong candidate type.');

    const [n] = await db
      .select()
      .from(note)
      .where(and(eq(note.id, input.noteId), eq(note.ownerId, userId), isNull(note.deletedAt)));
    if (!n) throw notFound('Note');
    let example: typeof noteExample.$inferSelect | undefined;
    if (input.exampleId) {
      [example] = await db
        .select()
        .from(noteExample)
        .where(and(eq(noteExample.id, input.exampleId), eq(noteExample.noteId, n.id)));
      if (!example) throw notFound('Example');
    }

    if (payload.t === 'image') {
      if (input.exampleId)
        throw new HttpError(400, 'Bad Request', 'Images belong to the note, not to an example.');
      const c = payload.c;
      const asset = await insertOrReuse({
        ownerId: null,
        type: 'image',
        provider: c.provider,
        providerRef: c.providerRef,
        // Openverse originals live on arbitrary hosts: use its thumbnail proxy so the page CSP stays tight.
        originalUrl: c.provider === 'openverse' ? c.thumbUrl : c.fullUrl,
        storedPath: null,
        mime: null,
        licence: c.licence,
        licenceUrl: c.source.licenceUrl,
        attribution: c.attribution,
        author: c.author,
        altText: c.altText,
        width: c.width,
        height: c.height,
        cachingAllowed: c.cachingAllowed,
        ncLicence: false,
      });
      const previous = n.imageAssetId;
      await db
        .update(note)
        .set({ imageAssetId: asset.id, version: sql`${note.version} + 1` })
        .where(eq(note.id, n.id));
      if (previous && previous !== asset.id) await releaseIfOrphan(previous);
      if (c.provider === 'unsplash' && c.source.downloadLocation) {
        const key = setting(ctx, 'UNSPLASH_ACCESS_KEY');
        if (key) {
          await triggerUnsplashDownload(safeFetch, c.source.downloadLocation, key).catch((err) =>
            logger.warn({ err: String(err) }, 'unsplash download tracking failed'),
          );
        }
      }
      return toAssetDto(asset);
    }

    // audio: the recording must be of exactly the text it is attached to
    const c = payload.c as RichAudioCandidate;
    const exact = nfc(c.exactText);
    const allowed = example
      ? [example.german]
      : [n.german, n.infinitive].filter((s): s is string => !!s);
    if (!allowed.some((t) => nfc(t) === exact)) {
      throw new HttpError(
        409,
        'Conflict',
        'This recording is not of exactly this text, so it is not attached.',
        'urn:gvs:media:text-mismatch',
      );
    }
    if (!c.cachingAllowed) {
      throw new HttpError(
        422,
        'Unprocessable Content',
        'The provider’s terms do not allow storing this recording.',
        'urn:gvs:media:caching-forbidden',
      );
    }

    const root = mediaDir(ctx);
    const asset = await insertOrReuse({
      ownerId: null,
      type: 'audio',
      provider: c.provider,
      providerRef: c.providerRef,
      originalUrl: c.source.url,
      storedPath: null, // set below once the MP3 is on disk
      mime: 'audio/mpeg',
      licence: c.licence,
      licenceUrl: c.licenceUrl,
      attribution: c.attribution,
      author: c.author,
      exactText: c.exactText,
      language: c.language,
      retrievedAt: new Date(),
      cachingAllowed: true,
      ncLicence: c.ncLicence,
    });
    let stored = asset;
    if (
      !asset.storedPath ||
      !(await fs.stat(resolveStored(asset.storedPath)).then(
        () => true,
        () => false,
      ))
    ) {
      const mp3 = await fetchMp3(c).catch(async (err: unknown) => {
        await releaseIfOrphan(asset.id); // do not leave a row without a file behind
        throw err;
      });
      const rel = `audio/${randomUUID()}.mp3`; // generated name, never user input
      await fs.mkdir(path.join(root, 'audio'), { recursive: true });
      await fs.writeFile(resolveStored(rel), mp3.body, { flag: 'wx' });
      const [updated] = await db
        .update(mediaAsset)
        .set({ storedPath: rel, mime: 'audio/mpeg', retrievedAt: new Date() })
        .where(eq(mediaAsset.id, asset.id))
        .returning();
      stored = updated!;
      if (asset.storedPath)
        await fs.rm(resolveStored(asset.storedPath), { force: true }).catch(() => undefined);
    }

    const previous = example ? example.audioAssetId : n.audioAssetId;
    if (example) {
      await db
        .update(noteExample)
        .set({ audioAssetId: stored.id })
        .where(eq(noteExample.id, example.id));
      await db
        .update(note)
        .set({ version: sql`${note.version} + 1` })
        .where(eq(note.id, n.id));
    } else {
      await db
        .update(note)
        .set({ audioAssetId: stored.id, version: sql`${note.version} + 1` })
        .where(eq(note.id, n.id));
    }
    if (previous && previous !== stored.id) await releaseIfOrphan(previous);
    return toAssetDto(stored);
  }

  // ---- serving ----------------------------------------------------------------------------------

  /**
   * The stored audio of an asset, only if it is attached to a note the user owns or one in a deck shared
   * with them (read-only). Everything else is a 404.
   */
  async function audioFileFor(
    userId: string,
    assetId: string,
  ): Promise<{ file: string; size: number }> {
    const [asset] = await db
      .select()
      .from(mediaAsset)
      .where(and(eq(mediaAsset.id, assetId), eq(mediaAsset.type, 'audio')));
    if (!asset?.storedPath) throw notFound('File');

    const viaNote = await db
      .select({ ownerId: note.ownerId, deckId: note.deckId })
      .from(note)
      .where(and(eq(note.audioAssetId, assetId), isNull(note.deletedAt)));
    const viaExample = await db
      .select({ ownerId: note.ownerId, deckId: note.deckId })
      .from(noteExample)
      .innerJoin(note, eq(noteExample.noteId, note.id))
      .where(and(eq(noteExample.audioAssetId, assetId), isNull(note.deletedAt)));
    const holders = [...viaNote, ...viaExample];
    let allowed = holders.some((h) => h.ownerId === userId);
    if (!allowed && holders.length > 0) {
      const shared = await db
        .select({ id: deckShare.id })
        .from(deckShare)
        .innerJoin(deck, eq(deck.id, deckShare.deckId))
        .where(
          and(
            eq(deckShare.sharedWithUserId, userId),
            inArray(deckShare.deckId, [...new Set(holders.map((h) => h.deckId))]),
            isNull(deck.deletedAt),
          ),
        );
      allowed = shared.length > 0;
    }
    if (!allowed) throw notFound('File');

    const file = resolveStored(asset.storedPath);
    const st = await fs.stat(file).catch(() => null);
    if (!st?.isFile()) throw notFound('File');
    return { file, size: st.size };
  }

  return { findAudio, findImages, attach, previewAudio, audioFileFor };
}

export type MediaService = ReturnType<typeof createMediaService>;
