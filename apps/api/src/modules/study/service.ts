import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  cardMemorySchema,
  type CardMemory,
  type ReviewResult,
  type StudyCard,
  type StudyQueue,
  type SubmitReview,
  type UndoReview,
  type UserSettings,
} from '@gvs/shared';
import {
  getScheduler,
  isLeech,
  newMemory,
  remainingAllowance,
  spreadSiblings,
  studyDayEnd,
  studyDayStart,
  type ReplayEvent,
  type StudyScheduler,
} from '@gvs/study';
import type { Db } from '../../db/client.js';
import { card, deck, mediaAsset, note, noteExample, reviewLog } from '../../db/schema.js';
import { HttpError, badRequest, notFound } from '../../lib/errors.js';
import { toMemoryHook } from '../../services/notes.js';

type CardRow = typeof card.$inferSelect;
type NoteRow = typeof note.$inferSelect;
type ExampleRow = typeof noteExample.$inferSelect;
type LogRow = typeof reviewLog.$inferSelect;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** What is stored in review_log.state_before / state_after: the FSRS memory plus the leech flag. */
type Snapshot = CardMemory & { isLeech: boolean };

/** Reviews dated further ahead than this are refused (a wrong device clock must not poison the schedule). */
const MAX_FUTURE_MS = 24 * 3600_000;

export function memoryOf(row: CardRow): CardMemory {
  return {
    due: row.due.toISOString(),
    stability: row.stability,
    difficulty: row.difficulty,
    scheduledDays: row.scheduledDays,
    learningSteps: row.learningSteps,
    reps: row.reps,
    lapses: row.lapses,
    state: row.state,
    lastReview: row.lastReview ? row.lastReview.toISOString() : null,
  };
}

const snapshotOf = (row: CardRow): Snapshot => ({ ...memoryOf(row), isLeech: row.isLeech });

function cardColumns(m: CardMemory) {
  return {
    due: new Date(m.due),
    stability: m.stability,
    difficulty: m.difficulty,
    scheduledDays: m.scheduledDays,
    learningSteps: m.learningSteps,
    reps: m.reps,
    lapses: m.lapses,
    state: m.state,
    lastReview: m.lastReview ? new Date(m.lastReview) : null,
  };
}

function parseSnapshot(raw: unknown): Snapshot | null {
  const parsed = cardMemorySchema.safeParse(raw);
  if (!parsed.success) return null;
  const leech = (raw as { isLeech?: unknown }).isLeech;
  return { ...parsed.data, isLeech: leech === true };
}

/** A log row that has not been undone by a later `undo` event of the same user. */
const notUndone = sql`not exists (select 1 from review_log u where u.user_id = ${reviewLog.userId} and u.kind = 'undo' and u.undoes_review_id = ${reviewLog.clientReviewId})`;

export function toStudyCard(
  row: CardRow,
  n: NoteRow,
  examples: ExampleRow[],
  scheduler: StudyScheduler,
  now: Date,
  imageUrls: Map<string, string> = new Map(),
): StudyCard {
  const memory = memoryOf(row);
  return {
    cardId: row.id,
    noteId: row.noteId,
    deckId: n.deckId,
    direction: row.direction,
    memory,
    isLeech: row.isLeech,
    cloze: row.cloze,
    note: {
      german: n.german,
      english: n.english,
      article: n.article,
      plural: n.plural,
      infinitive: n.infinitive,
      wordType: n.wordType,
      cefrLevel: n.cefrLevel,
      usageNotes: n.usageNotes,
      memoryHook: toMemoryHook(n),
      grammar: n.grammar,
      audioAssetId: n.audioAssetId,
      imageAssetId: n.imageAssetId,
      imageUrl: n.imageAssetId ? (imageUrls.get(n.imageAssetId) ?? null) : null,
      examples: examples
        .filter((e) => e.noteId === n.id)
        .sort((a, b) => a.position - b.position)
        .map((e) => ({
          german: e.german,
          english: e.english,
          audioAssetId: e.audioAssetId,
          licence: e.licence,
        })),
    },
    preview: scheduler.previewDue(memory, now),
  };
}

export function createStudyService(db: Db, getSettings: (userId: string) => Promise<UserSettings>) {
  /** Hotlinked images are shown from their source URL (never cached); keyed by media_asset id. */
  async function imageUrlsFor(notes: NoteRow[]): Promise<Map<string, string>> {
    const ids = [
      ...new Set(notes.map((n) => n.imageAssetId).filter((v): v is string => Boolean(v))),
    ];
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({ id: mediaAsset.id, url: mediaAsset.originalUrl })
      .from(mediaAsset)
      .where(and(inArray(mediaAsset.id, ids), eq(mediaAsset.type, 'image')));
    return new Map(rows.flatMap((r) => (r.url ? [[r.id, r.url] as const] : [])));
  }

  async function examplesFor(noteIds: string[]): Promise<ExampleRow[]> {
    if (noteIds.length === 0) return [];
    return db.select().from(noteExample).where(inArray(noteExample.noteId, noteIds));
  }

  /** Answers given today that count against the daily limits (undone answers do not count). */
  async function doneToday(userId: string, from: Date, to: Date) {
    const [row] = await db
      .select({
        newDone: sql<number>`count(*) filter (where ${reviewLog.stateBefore}->>'state' = 'new')::int`,
        reviewsDone: sql<number>`count(*) filter (where ${reviewLog.stateBefore}->>'state' = 'review')::int`,
      })
      .from(reviewLog)
      .where(
        and(
          eq(reviewLog.userId, userId),
          eq(reviewLog.kind, 'review'),
          sql`${reviewLog.reviewedAt} >= ${from.toISOString()}::timestamptz`,
          sql`${reviewLog.reviewedAt} < ${to.toISOString()}::timestamptz`,
          notUndone,
        ),
      );
    return { newDone: row?.newDone ?? 0, reviewsDone: row?.reviewsDone ?? 0 };
  }

  return {
    async queue(
      userId: string,
      query: { deckId?: string | undefined; limit: number },
      now = new Date(),
    ): Promise<StudyQueue> {
      const settings = await getSettings(userId);
      const scheduler = await getScheduler({ desiredRetention: settings.desiredRetention });

      if (query.deckId) {
        const [d] = await db
          .select({ id: deck.id })
          .from(deck)
          .where(and(eq(deck.id, query.deckId), eq(deck.ownerId, userId), isNull(deck.deletedAt)));
        if (!d) throw notFound('Deck');
      }

      const dayStart = studyDayStart(now, settings.timeZone, settings.dayStartHour);
      const dayEnd = studyDayEnd(now, settings.timeZone, settings.dayStartHour);
      const remaining = remainingAllowance(settings, await doneToday(userId, dayStart, dayEnd));

      const base = [
        eq(card.ownerId, userId),
        isNull(card.deletedAt),
        eq(card.suspended, false),
        isNull(note.deletedAt),
        isNull(deck.deletedAt),
        ...(query.deckId ? [eq(note.deckId, query.deckId)] : []),
      ];
      const nowIso = now.toISOString();
      const dueNow = sql`${card.due} <= ${nowIso}::timestamptz`;
      const dueToday = sql`${card.due} < ${dayEnd.toISOString()}::timestamptz`;
      const learningCond = and(inArray(card.state, ['learning', 'relearning']), dueNow);
      const reviewCond = and(eq(card.state, 'review'), dueToday);
      const newCond = eq(card.state, 'new');

      const select = (
        cond: ReturnType<typeof and>,
        order: ReturnType<typeof asc>[],
        limit: number,
      ) =>
        limit <= 0
          ? Promise.resolve([] as { card: CardRow; note: NoteRow }[])
          : db
              .select({ card, note })
              .from(card)
              .innerJoin(note, eq(note.id, card.noteId))
              .innerJoin(deck, eq(deck.id, note.deckId))
              .where(and(...base, cond))
              .orderBy(...order, asc(card.id))
              .limit(limit);

      const [learning, reviews, fresh] = await Promise.all([
        select(learningCond, [asc(card.due)], query.limit),
        select(reviewCond, [asc(card.due)], Math.min(remaining.review, query.limit)),
        select(newCond, [asc(card.createdAt)], Math.min(remaining.new, query.limit)),
      ]);

      const [counts] = await db
        .select({
          learning: sql<number>`count(*) filter (where ${learningCond})::int`,
          review: sql<number>`count(*) filter (where ${reviewCond})::int`,
          new: sql<number>`count(*) filter (where ${newCond})::int`,
        })
        .from(card)
        .innerJoin(note, eq(note.id, card.noteId))
        .innerJoin(deck, eq(deck.id, note.deckId))
        .where(and(...base));

      // Due learning cards first, then due reviews, then new cards within today's allowance.
      const rows = spreadSiblings(
        [...learning, ...reviews, ...fresh].slice(0, query.limit).map((r) => ({
          ...r,
          noteId: r.card.noteId,
        })),
      );
      const examples = await examplesFor([...new Set(rows.map((r) => r.noteId))]);
      const images = await imageUrlsFor(rows.map((r) => r.note));

      return {
        cards: rows.map((r) => toStudyCard(r.card, r.note, examples, scheduler, now, images)),
        counts: {
          new: Math.min(counts?.new ?? 0, remaining.new),
          learning: counts?.learning ?? 0,
          review: Math.min(counts?.review ?? 0, remaining.review),
        },
        remaining,
      };
    },

    async preview(userId: string, cardId: string, now = new Date()): Promise<StudyCard> {
      const settings = await getSettings(userId);
      const scheduler = await getScheduler({ desiredRetention: settings.desiredRetention });
      const [r] = await db
        .select({ card, note })
        .from(card)
        .innerJoin(note, eq(note.id, card.noteId))
        .where(
          and(
            eq(card.id, cardId),
            eq(card.ownerId, userId),
            isNull(card.deletedAt),
            isNull(note.deletedAt),
          ),
        );
      if (!r) throw notFound('Card');
      return toStudyCard(
        r.card,
        r.note,
        await examplesFor([r.note.id]),
        scheduler,
        now,
        await imageUrlsFor([r.note]),
      );
    },

    async submit(userId: string, input: SubmitReview, now = new Date()): Promise<ReviewResult> {
      const reviewedAt = new Date(input.reviewedAt);
      if (reviewedAt.getTime() > now.getTime() + MAX_FUTURE_MS)
        throw badRequest('reviewedAt is too far in the future.');
      const settings = await getSettings(userId);
      const scheduler = await getScheduler({ desiredRetention: settings.desiredRetention });

      return db.transaction(async (tx) => {
        // Lock the card first: concurrent submissions of one card (and of one clientReviewId) are serialised.
        const [locked] = await tx
          .select({ card })
          .from(card)
          .innerJoin(note, eq(note.id, card.noteId))
          .where(
            and(
              eq(card.id, input.cardId),
              eq(card.ownerId, userId),
              isNull(card.deletedAt),
              isNull(note.deletedAt),
            ),
          )
          .for('update', { of: card });

        const [existing] = await tx
          .select()
          .from(reviewLog)
          .where(
            and(eq(reviewLog.userId, userId), eq(reviewLog.clientReviewId, input.clientReviewId)),
          );
        if (!locked) {
          // A card the user does not own (or that is gone) is "not found", even if the id was used before.
          if (existing && existing.kind === 'review' && existing.cardId === input.cardId)
            return duplicateResult(existing);
          throw notFound('Card');
        }
        if (existing) {
          if (existing.kind !== 'review' || existing.cardId !== input.cardId)
            throw new HttpError(
              409,
              'Conflict',
              'This clientReviewId was already used for a different event.',
            );
          return duplicateResult(existing);
        }
        const row = locked.card;

        const before = snapshotOf(row);
        let after: CardMemory;
        const inOrder = !row.lastReview || reviewedAt.getTime() >= row.lastReview.getTime();
        if (inOrder) {
          after = scheduler.review(memoryOf(row), input.rating, reviewedAt);
        } else {
          // An older event arrived late (offline device): rebuild the card from its whole log.
          const events = await replayEvents(tx, userId, row.id);
          events.push({ kind: 'review', rating: input.rating, reviewedAt });
          after = scheduler.replay(events, row.createdAt, await loadBase(tx, userId, row.id));
        }
        const leech = row.isLeech || isLeech(after.lapses, settings.leechThreshold);

        const [log] = await tx
          .insert(reviewLog)
          .values({
            userId,
            cardId: row.id,
            clientReviewId: input.clientReviewId,
            kind: 'review',
            rating: input.rating,
            reviewedAt,
            durationMs: input.durationMs ?? null,
            stateBefore: before,
            stateAfter: { ...after, isLeech: leech },
            device: input.device ?? null,
          })
          .onConflictDoNothing()
          .returning({ id: reviewLog.id });
        if (!log)
          throw new HttpError(
            409,
            'Conflict',
            'This clientReviewId was already used for another card.',
          );

        await tx
          .update(card)
          .set({ ...cardColumns(after), isLeech: leech, version: sql`${card.version} + 1` })
          .where(and(eq(card.id, row.id), eq(card.ownerId, userId)));
        return { reviewId: log.id, duplicate: false, memory: after };
      });
    },

    async undo(userId: string, input: UndoReview): Promise<ReviewResult> {
      const settings = await getSettings(userId);
      const scheduler = await getScheduler({ desiredRetention: settings.desiredRetention });

      return db.transaction(async (tx) => {
        const [target] = await tx
          .select()
          .from(reviewLog)
          .where(
            and(
              eq(reviewLog.userId, userId),
              eq(reviewLog.clientReviewId, input.undoesClientReviewId),
              eq(reviewLog.kind, 'review'),
            ),
          );
        if (!target) throw notFound('Review');

        const [locked] = await tx
          .select({ card })
          .from(card)
          .where(and(eq(card.id, target.cardId), eq(card.ownerId, userId), isNull(card.deletedAt)))
          .for('update');
        if (!locked) throw notFound('Card');
        const row = locked.card;

        // Idempotency: this undo event already exists, or the review was already undone by another event.
        const undos = await tx
          .select()
          .from(reviewLog)
          .where(
            and(
              eq(reviewLog.userId, userId),
              sql`(${reviewLog.clientReviewId} = ${input.clientReviewId} or (${reviewLog.kind} = 'undo' and ${reviewLog.undoesReviewId} = ${target.clientReviewId}))`,
            ),
          );
        const same = undos.find((u) => u.clientReviewId === input.clientReviewId);
        if (same && (same.kind !== 'undo' || same.undoesReviewId !== target.clientReviewId))
          throw new HttpError(
            409,
            'Conflict',
            'This clientReviewId was already used for a different event.',
          );
        const prior = same ?? undos[0];
        if (prior) return { reviewId: prior.id, duplicate: true, memory: memoryOf(row) };

        const before = snapshotOf(row);
        const remaining = (await replayLogs(tx, userId, row.id)).filter((l) => l.id !== target.id);
        // The stored snapshot is only right if nothing else happened to the card since: neither a later answer nor an
        // older one that arrived late.
        const later = remaining.some(
          (l) =>
            l.receivedAt.getTime() > target.receivedAt.getTime() ||
            l.reviewedAt.getTime() > target.reviewedAt.getTime() ||
            (l.reviewedAt.getTime() === target.reviewedAt.getTime() &&
              l.receivedAt.getTime() > target.receivedAt.getTime()),
        );
        const stored = parseSnapshot(target.stateBefore);
        let restored: Snapshot;
        if (!later && stored) {
          restored = stored; // exact state from before the review
        } else {
          const events: ReplayEvent[] = remaining.map(toEvent);
          const base = await loadBase(tx, userId, row.id);
          const m = scheduler.replay(events, row.createdAt, base);
          restored = { ...m, isLeech: isLeech(m.lapses, settings.leechThreshold) };
        }
        if (remaining.length === 0 && !stored)
          restored = { ...newMemory(row.createdAt), isLeech: false };

        const { isLeech: leech, ...memory } = restored;
        const [log] = await tx
          .insert(reviewLog)
          .values({
            userId,
            cardId: row.id,
            clientReviewId: input.clientReviewId,
            kind: 'undo',
            undoesReviewId: target.clientReviewId,
            rating: null,
            reviewedAt: new Date(input.at),
            stateBefore: before,
            stateAfter: restored,
          })
          .returning({ id: reviewLog.id });
        if (!log) throw new HttpError(500, 'Internal Server Error', 'Undo could not be stored.');
        await tx
          .update(card)
          .set({ ...cardColumns(memory), isLeech: leech, version: sql`${card.version} + 1` })
          .where(and(eq(card.id, row.id), eq(card.ownerId, userId)));
        return { reviewId: log.id, duplicate: false, memory };
      });
    },
  };
}

export type StudyService = ReturnType<typeof createStudyService>;

function duplicateResult(existing: LogRow): ReviewResult {
  const memory = parseSnapshot(existing.stateAfter);
  if (!memory) throw new HttpError(500, 'Internal Server Error', 'Stored review is invalid.');
  return { reviewId: existing.id, duplicate: true, memory: stripLeech(memory) };
}

function stripLeech(s: Snapshot): CardMemory {
  const { isLeech: _ignored, ...memory } = s;
  return memory;
}

const toEvent = (l: LogRow): ReplayEvent => ({
  kind: l.kind === 'manual_reset' ? 'manual_reset' : 'review',
  rating: l.rating,
  reviewedAt: l.reviewedAt,
});

/** All log rows of one card that still count (reviews, imports, resets; not undo events, not undone ones). */
async function replayLogs(tx: Tx, userId: string, cardId: string): Promise<LogRow[]> {
  return tx
    .select()
    .from(reviewLog)
    .where(
      and(
        eq(reviewLog.userId, userId),
        eq(reviewLog.cardId, cardId),
        inArray(reviewLog.kind, ['review', 'import', 'manual_reset']),
        notUndone,
      ),
    )
    .orderBy(asc(reviewLog.reviewedAt), asc(reviewLog.receivedAt), asc(reviewLog.id));
}

/**
 * What a card looked like before its first logged review: usually new (undefined), but it can be an imported schedule.
 * Undone reviews count here, because their snapshot is just as valid.
 */
export function baseMemory(
  logs: ReadonlyArray<Pick<LogRow, 'stateBefore'>>,
): CardMemory | undefined {
  return logs
    .flatMap((l) => {
      const p = cardMemorySchema.safeParse(l.stateBefore);
      return p.success ? [p.data] : [];
    })
    .reduce<CardMemory | undefined>((a, b) => (!a || b.reps < a.reps ? b : a), undefined);
}

async function loadBase(tx: Tx, userId: string, cardId: string): Promise<CardMemory | undefined> {
  return baseMemory(
    await tx
      .select({ stateBefore: reviewLog.stateBefore })
      .from(reviewLog)
      .where(
        and(
          eq(reviewLog.userId, userId),
          eq(reviewLog.cardId, cardId),
          inArray(reviewLog.kind, ['review', 'import', 'manual_reset']),
        ),
      )
      .orderBy(asc(reviewLog.receivedAt), asc(reviewLog.reviewedAt), asc(reviewLog.id)),
  );
}

async function replayEvents(tx: Tx, userId: string, cardId: string): Promise<ReplayEvent[]> {
  return (await replayLogs(tx, userId, cardId)).map(toEvent);
}
