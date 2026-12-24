import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { BoosterKind } from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import { boosterResult, deck } from '../../../db/schema.js';
import { notFound } from '../../../lib/errors.js';
import type { PracticeHistory } from './select.js';

/** Answers per note, newest first. */
export async function loadHistory(
  db: Db,
  userId: string,
  kinds: BoosterKind[],
): Promise<Map<string, PracticeHistory>> {
  const rows = await db
    .select({
      noteId: boosterResult.noteId,
      answers: sql<
        boolean[]
      >`array_agg(${boosterResult.correct} order by ${boosterResult.answeredAt} desc, ${boosterResult.createdAt} desc)`,
      lastAt: sql<Date>`max(${boosterResult.answeredAt})`.mapWith(boosterResult.answeredAt),
    })
    .from(boosterResult)
    .where(and(eq(boosterResult.userId, userId), inArray(boosterResult.kind, kinds)))
    .groupBy(boosterResult.noteId);
  return new Map(
    rows.flatMap((r) =>
      r.noteId ? [[r.noteId, { answers: r.answers, lastAt: r.lastAt }] as const] : [],
    ),
  );
}

/** 404 unless the deck belongs to the user. */
export async function requireOwnDeck(db: Db, userId: string, deckId: string | undefined) {
  if (!deckId) return;
  const [d] = await db
    .select({ id: deck.id })
    .from(deck)
    .where(and(eq(deck.id, deckId), eq(deck.ownerId, userId), isNull(deck.deletedAt)));
  if (!d) throw notFound('Deck');
}
