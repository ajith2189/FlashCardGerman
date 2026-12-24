import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type {
  CreatedShareLink,
  Deck,
  DeckShare,
  NoteList,
  NoteSearch,
  ShareLink,
  ShareLinkPreview,
  SharedDeck,
} from '@gvs/shared';
import type { Db } from '../db/client.js';
import {
  card,
  deck,
  deckShare,
  deckShareLink,
  mediaAsset,
  note,
  noteExample,
  user,
} from '../db/schema.js';
import { HttpError, notFound } from '../lib/errors.js';
import { randomToken, sha256Hex } from '../security/crypto.js';
import type { DeckService } from './decks.js';
import type { NoteService } from './notes.js';

const chunk = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );

export function createSharingService(db: Db, decks: DeckService, notes: NoteService) {
  async function noteCount(deckId: string): Promise<number> {
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(note)
      .where(and(eq(note.deckId, deckId), isNull(note.deletedAt)));
    return r?.n ?? 0;
  }

  /** The deck row if (and only if) it is shared with this user. Anything else is "not found". */
  async function sharedDeckRow(userId: string, deckId: string) {
    const [row] = await db
      .select({ deck, sharedAt: deckShare.createdAt })
      .from(deckShare)
      .innerJoin(deck, eq(deck.id, deckShare.deckId))
      .where(
        and(
          eq(deckShare.deckId, deckId),
          eq(deckShare.sharedWithUserId, userId),
          isNull(deck.deletedAt),
        ),
      );
    if (!row) throw notFound('Shared deck');
    return row;
  }

  async function activeLink(token: string) {
    const [row] = await db
      .select({ link: deckShareLink, deck })
      .from(deckShareLink)
      .innerJoin(deck, eq(deck.id, deckShareLink.deckId))
      .where(
        and(
          eq(deckShareLink.tokenHash, sha256Hex(token)),
          isNull(deckShareLink.revokedAt),
          gt(deckShareLink.expiresAt, sql`now()`),
          isNull(deck.deletedAt),
        ),
      );
    if (!row) throw notFound('Share link');
    return row;
  }

  const toSharedDeck = async (d: typeof deck.$inferSelect, sharedAt: Date): Promise<SharedDeck> => {
    const [owner] = await db.select({ name: user.name }).from(user).where(eq(user.id, d.ownerId));
    return {
      id: d.id,
      name: d.name,
      description: d.description,
      ownerName: owner?.name ?? 'Unknown',
      noteCount: await noteCount(d.id),
      sharedAt: sharedAt.toISOString(),
    };
  };

  return {
    // ── Owner side ──────────────────────────────────────────────────────────────────────
    async shareWithEmail(ownerId: string, deckId: string, email: string): Promise<DeckShare> {
      await decks.getRow(ownerId, deckId);
      const [target] = await db
        .select({ id: user.id, name: user.name, email: user.email })
        .from(user)
        .where(eq(user.email, email));
      if (!target) throw notFound('Account with that email');
      if (target.id === ownerId) throw new HttpError(400, 'Bad Request', 'This is your own deck.');
      await db
        .insert(deckShare)
        .values({ deckId, sharedWithUserId: target.id })
        .onConflictDoNothing();
      const [row] = await db
        .select()
        .from(deckShare)
        .where(and(eq(deckShare.deckId, deckId), eq(deckShare.sharedWithUserId, target.id)));
      return {
        id: row!.id,
        userId: target.id,
        name: target.name,
        email: target.email,
        createdAt: row!.createdAt.toISOString(),
      };
    },

    async listShares(ownerId: string, deckId: string): Promise<DeckShare[]> {
      await decks.getRow(ownerId, deckId);
      const rows = await db
        .select({ s: deckShare, name: user.name, email: user.email })
        .from(deckShare)
        .innerJoin(user, eq(user.id, deckShare.sharedWithUserId))
        .where(eq(deckShare.deckId, deckId))
        .orderBy(desc(deckShare.createdAt));
      return rows.map((r) => ({
        id: r.s.id,
        userId: r.s.sharedWithUserId,
        name: r.name,
        email: r.email,
        createdAt: r.s.createdAt.toISOString(),
      }));
    },

    async removeShare(ownerId: string, deckId: string, shareId: string): Promise<void> {
      await decks.getRow(ownerId, deckId);
      const res = await db
        .delete(deckShare)
        .where(and(eq(deckShare.id, shareId), eq(deckShare.deckId, deckId)))
        .returning({ id: deckShare.id });
      if (res.length === 0) throw notFound('Share');
    },

    async createLink(
      ownerId: string,
      deckId: string,
      expiresInDays: number,
    ): Promise<CreatedShareLink> {
      await decks.getRow(ownerId, deckId);
      const token = randomToken(24);
      const [row] = await db
        .insert(deckShareLink)
        .values({
          deckId,
          tokenHash: sha256Hex(token),
          createdBy: ownerId,
          expiresAt: new Date(Date.now() + expiresInDays * 86_400_000),
        })
        .returning();
      return {
        id: row!.id,
        token,
        expiresAt: row!.expiresAt.toISOString(),
        revokedAt: null,
        createdAt: row!.createdAt.toISOString(),
      };
    },

    async listLinks(ownerId: string, deckId: string): Promise<ShareLink[]> {
      await decks.getRow(ownerId, deckId);
      const rows = await db
        .select()
        .from(deckShareLink)
        .where(eq(deckShareLink.deckId, deckId))
        .orderBy(desc(deckShareLink.createdAt));
      return rows.map((r) => ({
        id: r.id,
        expiresAt: r.expiresAt.toISOString(),
        revokedAt: r.revokedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      }));
    },

    async revokeLink(ownerId: string, deckId: string, linkId: string): Promise<void> {
      await decks.getRow(ownerId, deckId);
      const res = await db
        .update(deckShareLink)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(deckShareLink.id, linkId),
            eq(deckShareLink.deckId, deckId),
            isNull(deckShareLink.revokedAt),
          ),
        )
        .returning({ id: deckShareLink.id });
      if (res.length === 0) throw notFound('Share link');
    },

    // ── Recipient side ──────────────────────────────────────────────────────────────────
    async previewLink(userId: string, token: string): Promise<ShareLinkPreview> {
      const { deck: d } = await activeLink(token);
      const [owner] = await db.select({ name: user.name }).from(user).where(eq(user.id, d.ownerId));
      const [existing] = await db
        .select({ id: deckShare.id })
        .from(deckShare)
        .where(and(eq(deckShare.deckId, d.id), eq(deckShare.sharedWithUserId, userId)));
      return {
        deckName: d.name,
        ownerName: owner?.name ?? 'Unknown',
        noteCount: await noteCount(d.id),
        alreadyAccepted: Boolean(existing) || d.ownerId === userId,
      };
    },

    async acceptLink(userId: string, token: string): Promise<SharedDeck> {
      const { deck: d } = await activeLink(token);
      if (d.ownerId === userId) throw new HttpError(400, 'Bad Request', 'This is your own deck.');
      await db
        .insert(deckShare)
        .values({ deckId: d.id, sharedWithUserId: userId })
        .onConflictDoNothing();
      const { sharedAt } = await sharedDeckRow(userId, d.id);
      return toSharedDeck(d, sharedAt);
    },

    async listSharedWithMe(userId: string): Promise<SharedDeck[]> {
      const rows = await db
        .select({ d: deck, sharedAt: deckShare.createdAt })
        .from(deckShare)
        .innerJoin(deck, eq(deck.id, deckShare.deckId))
        .where(and(eq(deckShare.sharedWithUserId, userId), isNull(deck.deletedAt)))
        .orderBy(desc(deckShare.createdAt));
      return Promise.all(rows.map((r) => toSharedDeck(r.d, r.sharedAt)));
    },

    async getShared(userId: string, deckId: string): Promise<SharedDeck> {
      const { deck: d, sharedAt } = await sharedDeckRow(userId, deckId);
      return toSharedDeck(d, sharedAt);
    },

    /** Notes of a shared deck. Read-only: cards (learning progress) are never included. */
    async listSharedNotes(userId: string, deckId: string, search: NoteSearch): Promise<NoteList> {
      const { deck: d } = await sharedDeckRow(userId, deckId);
      return notes.list(d.ownerId, { ...search, deckId: d.id }, { includeProgress: false });
    },

    /** Recipient stops seeing the deck. */
    async leave(userId: string, deckId: string): Promise<void> {
      const res = await db
        .delete(deckShare)
        .where(and(eq(deckShare.deckId, deckId), eq(deckShare.sharedWithUserId, userId)))
        .returning({ id: deckShare.id });
      if (res.length === 0) throw notFound('Shared deck');
    },

    /**
     * Copies a shared deck into the user's own account: notes and examples, with brand-new cards.
     * The owner's learning progress is never copied. Private media (other users' AI images) is not copied.
     */
    async copy(userId: string, deckId: string, name?: string): Promise<Deck> {
      const { deck: src } = await sharedDeckRow(userId, deckId);
      const baseName = (name ?? src.name).slice(0, 70);

      let created: Deck | undefined;
      for (let i = 0; i < 20 && !created; i++) {
        const candidate = i === 0 ? baseName : `${baseName} (copy${i > 1 ? ` ${i}` : ''})`;
        try {
          created = await decks.create(userId, {
            name: candidate,
            description: src.description ?? undefined,
            tags: src.tags,
            reverseEnabled: false,
          });
        } catch (err) {
          if (!(err instanceof HttpError && err.status === 409)) throw err;
        }
      }
      if (!created)
        throw new HttpError(409, 'Conflict', 'Could not find a free name for the copy.');
      const newDeckId = created.id;

      const srcNotes = await db
        .select()
        .from(note)
        .where(and(eq(note.deckId, src.id), eq(note.ownerId, src.ownerId), isNull(note.deletedAt)));
      if (srcNotes.length === 0) return decks.get(userId, newDeckId);

      const srcIds = srcNotes.map((n) => n.id);
      const examples = await db
        .select()
        .from(noteExample)
        .where(inArray(noteExample.noteId, srcIds));
      const cards = await db
        .select({
          noteId: card.noteId,
          direction: card.direction,
          variant: card.variant,
          cloze: card.cloze,
        })
        .from(card)
        .where(and(inArray(card.noteId, srcIds), isNull(card.deletedAt)));

      const assetIds = [
        ...srcNotes.flatMap((n) => [n.imageAssetId, n.audioAssetId]),
        ...examples.map((e) => e.audioAssetId),
      ].filter((v): v is string => Boolean(v));
      const privateAssets = new Set(
        assetIds.length
          ? (
              await db
                .select({ id: mediaAsset.id })
                .from(mediaAsset)
                .where(and(inArray(mediaAsset.id, assetIds), isNotNull(mediaAsset.ownerId)))
            ).map((r) => r.id)
          : [],
      );
      const keep = (id: string | null) => (id && !privateAssets.has(id) ? id : null);

      const idMap = new Map(srcNotes.map((n) => [n.id, randomUUID()]));
      await db.transaction(async (tx) => {
        for (const part of chunk(srcNotes, 200)) {
          await tx.insert(note).values(
            part.map((n) => ({
              id: idMap.get(n.id)!,
              ownerId: userId,
              deckId: newDeckId,
              inputType: n.inputType,
              originalInput: n.originalInput,
              german: n.german,
              english: n.english,
              article: n.article,
              plural: n.plural,
              infinitive: n.infinitive,
              wordType: n.wordType,
              grammar: n.grammar,
              usageNotes: n.usageNotes,
              cefrLevel: n.cefrLevel,
              cefrEstimated: n.cefrEstimated,
              category: n.category,
              tags: n.tags,
              fieldMeta: n.fieldMeta,
              sources: n.sources,
              imageAssetId: keep(n.imageAssetId),
              audioAssetId: keep(n.audioAssetId),
              lemmaNormalised: n.lemmaNormalised,
            })),
          );
        }
        for (const part of chunk(examples, 500)) {
          await tx.insert(noteExample).values(
            part.map((e) => ({
              noteId: idMap.get(e.noteId)!,
              german: e.german,
              english: e.english,
              source: e.source,
              sourceId: e.sourceId,
              author: e.author,
              licence: e.licence,
              audioAssetId: keep(e.audioAssetId),
              position: e.position,
            })),
          );
        }
        // Fresh cards with default (new) FSRS state: progress is never copied.
        const cardRows = cards.map((c) => ({
          noteId: idMap.get(c.noteId)!,
          ownerId: userId,
          direction: c.direction,
          variant: c.variant,
          cloze: c.cloze,
        }));
        for (const part of chunk(cardRows, 500)) await tx.insert(card).values(part);
      });
      return decks.get(userId, newDeckId);
    },
  };
}

export type SharingService = ReturnType<typeof createSharingService>;
