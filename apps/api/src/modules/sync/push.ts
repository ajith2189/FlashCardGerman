import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  cardMemorySchema,
  type CardMemory,
  type SyncPush,
  type SyncPushResult,
  type UserSettings,
} from '@gvs/shared';
import { getScheduler, isLeech } from '@gvs/study';
import type { Db } from '../../db/client.js';
import { card, reviewLog, syncRejection } from '../../db/schema.js';
import { isUniqueViolation } from '../../lib/db-errors.js';
import { HttpError } from '../../lib/errors.js';
import { createStudyService, memoryOf } from '../study/service.js';

type SyncEvent = SyncPush['events'][number];

/** Machine-readable `reason` of a rejected event (stored in sync_rejection and returned to the client). */
export type RejectionReason =
  /** The card (or its note) was deleted, probably on another device. */
  | 'card_deleted'
  /** No such card for this user. Also the answer for another user's card: its existence is never revealed. */
  | 'card_not_found'
  /** An undo whose review is not known (for example because that review was itself rejected). */
  | 'review_not_found'
  /** Dated more than 24 h in the future: the device clock is wrong. */
  | 'clock_ahead'
  /** The clientReviewId already belongs to a different event. */
  | 'id_conflict';

export function createPushService(db: Db, getSettings: (userId: string) => Promise<UserSettings>) {
  const study = createStudyService(db, getSettings);

  async function cardOfReview(userId: string, clientReviewId: string): Promise<string | null> {
    const [row] = await db
      .select({ cardId: reviewLog.cardId })
      .from(reviewLog)
      .where(and(eq(reviewLog.userId, userId), eq(reviewLog.clientReviewId, clientReviewId)));
    return row?.cardId ?? null;
  }

  async function reasonFor(
    userId: string,
    event: SyncEvent,
    cardId: string | null,
    err: unknown,
  ): Promise<RejectionReason | null> {
    if (isUniqueViolation(err)) return 'id_conflict';
    if (!(err instanceof HttpError)) return null;
    if (err.status === 409) return 'id_conflict';
    if (err.status === 400) return 'clock_ahead';
    if (err.status !== 404) return null;
    if (!cardId) return event.kind === 'undo' ? 'review_not_found' : 'card_not_found';
    const [own] = await db
      .select({ id: card.id })
      .from(card)
      .where(and(eq(card.id, cardId), eq(card.ownerId, userId)));
    return own ? 'card_deleted' : 'card_not_found';
  }

  /** One report per event, however often a device repeats the upload. */
  async function recordRejection(
    userId: string,
    clientReviewId: string,
    cardId: string | null,
    reason: RejectionReason,
  ) {
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`sync_rejection:${userId}:${clientReviewId}`}, 0))`,
      );
      const [known] = await tx
        .select({ id: syncRejection.id })
        .from(syncRejection)
        .where(
          and(eq(syncRejection.userId, userId), eq(syncRejection.clientReviewId, clientReviewId)),
        );
      if (!known) await tx.insert(syncRejection).values({ userId, clientReviewId, cardId, reason });
    });
  }

  /**
   * Derives the card's state from its complete log: all reviews that were not undone, in `reviewedAt` order,
   * whatever order the devices uploaded them in. The log is the truth; the card row is a cache of it.
   */
  async function recompute(userId: string, cardId: string, undone: boolean) {
    const settings = await getSettings(userId);
    const scheduler = await getScheduler({ desiredRetention: settings.desiredRetention });
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(card)
        .where(and(eq(card.id, cardId), eq(card.ownerId, userId), isNull(card.deletedAt)))
        .for('update');
      if (!row) return;
      const logs = await tx
        .select()
        .from(reviewLog)
        .where(
          and(
            eq(reviewLog.userId, userId),
            eq(reviewLog.cardId, cardId),
            inArray(reviewLog.kind, ['review', 'import', 'manual_reset']),
          ),
        )
        .orderBy(asc(reviewLog.reviewedAt), asc(reviewLog.receivedAt), asc(reviewLog.id));
      if (logs.length === 0) return;
      const undos = await tx
        .select({ target: reviewLog.undoesReviewId })
        .from(reviewLog)
        .where(
          and(
            eq(reviewLog.userId, userId),
            eq(reviewLog.cardId, cardId),
            eq(reviewLog.kind, 'undo'),
          ),
        );
      const undoneIds = new Set(undos.map((u) => u.target));

      // What the card looked like before its first logged review: usually new, but it can be an imported schedule.
      const base = logs
        .flatMap((l) => {
          const p = cardMemorySchema.safeParse(l.stateBefore);
          return p.success ? [p.data] : [];
        })
        .reduce<CardMemory | undefined>((a, b) => (!a || b.reps < a.reps ? b : a), undefined);
      const memory = scheduler.replay(
        logs
          .filter((l) => !undoneIds.has(l.clientReviewId))
          .map((l) => ({
            kind: l.kind === 'manual_reset' ? ('manual_reset' as const) : ('review' as const),
            rating: l.rating,
            reviewedAt: l.reviewedAt,
          })),
        row.createdAt,
        base,
      );
      // A leech flag stays until the answer that caused it is undone (same rule as the study module).
      const leech = isLeech(memory.lapses, settings.leechThreshold) || (row.isLeech && !undone);

      const current = memoryOf(row);
      const same =
        leech === row.isLeech &&
        (Object.keys(memory) as Array<keyof CardMemory>).every((k) => memory[k] === current[k]);
      if (same) return;
      await tx
        .update(card)
        .set({
          ...memory,
          due: new Date(memory.due),
          lastReview: memory.lastReview ? new Date(memory.lastReview) : null,
          isLeech: leech,
          version: sql`${card.version} + 1`,
        })
        .where(eq(card.id, row.id));
    });
  }

  /**
   * Applies a batch in the order it was sent. Every event is its own transaction, so one that cannot be applied is
   * recorded and skipped without holding back the rest, and a batch that is cut off can simply be sent again.
   */
  return async function push(userId: string, input: SyncPush): Promise<SyncPushResult> {
    const result: SyncPushResult = { applied: [], duplicates: [], rejected: [] };

    for (const event of input.events) {
      const isUndo = event.kind === 'undo';
      const cardId = isUndo ? await cardOfReview(userId, event.undoesClientReviewId) : event.cardId;
      try {
        const { duplicate } = isUndo
          ? await study.undo(userId, event)
          : await study.submit(userId, event);
        (duplicate ? result.duplicates : result.applied).push(event.clientReviewId);
        // Right after the event, not once per batch: the next event's log row snapshots the card as "before".
        if (cardId) await recompute(userId, cardId, isUndo);
      } catch (err) {
        const reason = await reasonFor(userId, event, cardId, err);
        if (!reason) throw err; // our fault, not the event's: the device keeps it and tries again
        await recordRejection(userId, event.clientReviewId, cardId, reason);
        result.rejected.push({ clientReviewId: event.clientReviewId, reason });
      }
    }
    return result;
  };
}
