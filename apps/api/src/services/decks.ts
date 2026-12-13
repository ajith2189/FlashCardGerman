import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { STARTER_DECKS } from '@gvs/shared';
import type { CreateDeckInput, Deck, DeckCounts, UpdateDeckInput } from '@gvs/shared';
import type { Db } from '../db/client.js';
import { card, deck, deckShare, note } from '../db/schema.js';
import { HttpError, notFound } from '../lib/errors.js';
import { isUniqueViolation } from '../lib/db-errors.js';

type DeckRow = typeof deck.$inferSelect;

const EMPTY_COUNTS: DeckCounts = { notes: 0, cards: 0, new: 0, learning: 0, due: 0 };

export function toDeckDto(row: DeckRow, counts: DeckCounts, shareCount: number): Deck {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tags: row.tags,
    reverseEnabled: row.reverseEnabled,
    starterKey: row.starterKey,
    shareCount,
    counts,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const nameTaken = () => new HttpError(409, 'Conflict', 'You already have a deck with this name.');

export function createDeckService(db: Db) {
  /**
   * New / learning / due counts per deck. "Due" here is "due now"; the day-boundary aware
   * counts arrive with the study queue (Phase 3).
   */
  async function countsByDeck(
    ownerId: string,
    deckIds?: string[],
  ): Promise<Map<string, DeckCounts>> {
    const filter = deckIds?.length ? sql`and n.deck_id in ${deckIds}` : sql``;
    const res = await db.execute<{
      deck_id: string;
      notes: string;
      cards: string;
      new: string;
      learning: string;
      due: string;
    }>(sql`
      select n.deck_id,
             count(distinct n.id) as notes,
             count(c.id) as cards,
             count(c.id) filter (where c.state = 'new' and not c.suspended) as new,
             count(c.id) filter (where c.state in ('learning', 'relearning') and not c.suspended) as learning,
             count(c.id) filter (where c.state <> 'new' and c.due <= now() and not c.suspended) as due
      from note n
      left join card c on c.note_id = n.id and c.deleted_at is null
      where n.owner_id = ${ownerId} and n.deleted_at is null ${filter}
      group by n.deck_id`);
    return new Map(
      res.rows.map((r) => [
        r.deck_id,
        {
          notes: Number(r.notes),
          cards: Number(r.cards),
          new: Number(r.new),
          learning: Number(r.learning),
          due: Number(r.due),
        },
      ]),
    );
  }

  async function shareCounts(deckIds: string[]): Promise<Map<string, number>> {
    if (deckIds.length === 0) return new Map();
    const rows = await db
      .select({ deckId: deckShare.deckId, n: sql<number>`count(*)::int` })
      .from(deckShare)
      .where(inArray(deckShare.deckId, deckIds))
      .groupBy(deckShare.deckId);
    return new Map(rows.map((r) => [r.deckId, r.n]));
  }

  async function getRow(ownerId: string, id: string): Promise<DeckRow> {
    const [row] = await db
      .select()
      .from(deck)
      .where(and(eq(deck.id, id), eq(deck.ownerId, ownerId), isNull(deck.deletedAt)));
    if (!row) throw notFound('Deck');
    return row;
  }

  return {
    getRow,

    async list(ownerId: string): Promise<Deck[]> {
      const rows = await db
        .select()
        .from(deck)
        .where(and(eq(deck.ownerId, ownerId), isNull(deck.deletedAt)))
        .orderBy(asc(sql`lower(${deck.name})`));
      const counts = await countsByDeck(ownerId);
      const shares = await shareCounts(rows.map((r) => r.id));
      return rows.map((r) => toDeckDto(r, counts.get(r.id) ?? EMPTY_COUNTS, shares.get(r.id) ?? 0));
    },

    async get(ownerId: string, id: string): Promise<Deck> {
      const row = await getRow(ownerId, id);
      const counts = await countsByDeck(ownerId, [id]);
      const shares = await shareCounts([id]);
      return toDeckDto(row, counts.get(id) ?? EMPTY_COUNTS, shares.get(id) ?? 0);
    },

    async create(ownerId: string, input: CreateDeckInput, starterKey?: string): Promise<Deck> {
      try {
        const [row] = await db
          .insert(deck)
          .values({
            ownerId,
            name: input.name,
            description: input.description ?? null,
            tags: input.tags,
            reverseEnabled: input.reverseEnabled,
            starterKey: starterKey ?? null,
          })
          .returning();
        return toDeckDto(row!, EMPTY_COUNTS, 0);
      } catch (err) {
        if (isUniqueViolation(err)) throw nameTaken();
        throw err;
      }
    },

    async update(ownerId: string, id: string, input: UpdateDeckInput): Promise<Deck> {
      await getRow(ownerId, id);
      try {
        await db
          .update(deck)
          .set({
            ...(input.name !== undefined && { name: input.name }),
            ...(input.description !== undefined && { description: input.description }),
            ...(input.tags !== undefined && { tags: input.tags }),
            ...(input.reverseEnabled !== undefined && { reverseEnabled: input.reverseEnabled }),
            version: sql`${deck.version} + 1`,
          })
          .where(and(eq(deck.id, id), eq(deck.ownerId, ownerId)));
      } catch (err) {
        if (isUniqueViolation(err)) throw nameTaken();
        throw err;
      }
      return this.get(ownerId, id);
    },

    /** Soft delete (keeps tombstones for sync): the deck, its notes and their cards. */
    async remove(ownerId: string, id: string): Promise<void> {
      await getRow(ownerId, id);
      const now = new Date();
      await db.transaction(async (tx) => {
        const noteIds = tx
          .select({ id: note.id })
          .from(note)
          .where(and(eq(note.deckId, id), eq(note.ownerId, ownerId)));
        await tx
          .update(card)
          .set({ deletedAt: now })
          .where(
            and(eq(card.ownerId, ownerId), inArray(card.noteId, noteIds), isNull(card.deletedAt)),
          );
        await tx
          .update(note)
          .set({ deletedAt: now })
          .where(and(eq(note.deckId, id), eq(note.ownerId, ownerId), isNull(note.deletedAt)));
        await tx
          .update(deck)
          .set({ deletedAt: now })
          .where(and(eq(deck.id, id), eq(deck.ownerId, ownerId)));
      });
    },

    /** Creates the chosen starter decks (empty). Decks that already exist are skipped. */
    async createStarters(
      ownerId: string,
      keys: string[],
    ): Promise<{ created: Deck[]; skipped: string[] }> {
      const created: Deck[] = [];
      const skipped: string[] = [];
      for (const key of new Set(keys)) {
        const tpl = STARTER_DECKS.find((s) => s.key === key);
        if (!tpl) throw new HttpError(400, 'Bad Request', `Unknown starter deck "${key}".`);
        try {
          created.push(
            await this.create(
              ownerId,
              { name: tpl.name, description: tpl.description, tags: [], reverseEnabled: false },
              tpl.key,
            ),
          );
        } catch (err) {
          if (err instanceof HttpError && err.status === 409) skipped.push(key);
          else throw err;
        }
      }
      return { created, skipped };
    },
  };
}

export type DeckService = ReturnType<typeof createDeckService>;
