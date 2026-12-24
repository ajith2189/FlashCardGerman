import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  cardMemorySchema,
  type CardMemory,
  type CardState,
  type UserSettings,
  type StatsPageData,
  type StatsWord,
} from '@gvs/shared';
import { getScheduler, validTimeZone } from '@gvs/study';
import type { Db } from '../../db/client.js';
import { card, deck, note, reviewLog } from '../../db/schema.js';
import {
  LIMITS,
  computeCards,
  computeHistory,
  rankForgotten,
  rankHardest,
  type CardRow,
  type WordCounts,
} from './compute.js';
import { createDayKey } from './days.js';
import { answersFromLog, cardsToReplay, type Answer, type LogEvent } from './history.js';

/** All answers of a user that count, oldest first. Shared by the statistics and the recommendations. */
export async function loadAnswers(db: Db, userId: string): Promise<Answer[]> {
  const undone = new Set(
    (
      await db
        .select({ id: reviewLog.undoesReviewId })
        .from(reviewLog)
        .where(and(eq(reviewLog.userId, userId), eq(reviewLog.kind, 'undo')))
    ).map((r) => r.id),
  );
  // Two plain queries instead of a join: right after a large import, before Postgres has fresh statistics, the join got
  // a plan that took a minute for 80,000 answers.
  const noteOf = new Map(
    (
      await db
        .select({ id: card.id, noteId: card.noteId })
        .from(card)
        .where(eq(card.ownerId, userId))
    ).map((c) => [c.id, c.noteId]),
  );
  const rows = await db
    .select({
      id: reviewLog.id,
      clientReviewId: reviewLog.clientReviewId,
      cardId: reviewLog.cardId,
      kind: reviewLog.kind,
      rating: reviewLog.rating,
      reviewedAt: reviewLog.reviewedAt,
      receivedAt: reviewLog.receivedAt,
      durationMs: reviewLog.durationMs,
      stateBefore: sql<CardState | null>`${reviewLog.stateBefore}->>'state'`,
      stateAfter: sql<CardState | null>`${reviewLog.stateAfter}->>'state'`,
    })
    .from(reviewLog)
    .where(
      and(
        eq(reviewLog.userId, userId),
        inArray(reviewLog.kind, ['review', 'import', 'manual_reset']),
      ),
    );
  const events: LogEvent[] = rows.flatMap(({ clientReviewId, kind, ...r }) => {
    const noteId = noteOf.get(r.cardId);
    return noteId === undefined
      ? []
      : [{ ...r, noteId, kind: kind as LogEvent['kind'], undone: undone.has(clientReviewId) }];
  });

  const replay = cardsToReplay(events);
  const initial = new Map<string, CardMemory>();
  for (let i = 0; i < replay.length; i += 1000) {
    const firsts = await db
      .selectDistinctOn([reviewLog.cardId], {
        cardId: reviewLog.cardId,
        before: reviewLog.stateBefore,
      })
      .from(reviewLog)
      .where(
        and(
          eq(reviewLog.userId, userId),
          inArray(reviewLog.cardId, replay.slice(i, i + 1000)),
          inArray(reviewLog.kind, ['review', 'import', 'manual_reset']),
        ),
      )
      .orderBy(asc(reviewLog.cardId), asc(reviewLog.receivedAt), asc(reviewLog.reviewedAt));
    for (const f of firsts) {
      const parsed = cardMemorySchema.safeParse(f.before);
      if (parsed.success) initial.set(f.cardId, parsed.data);
    }
  }
  return answersFromLog(events, initial, await getScheduler());
}

/** Notes the user can still see: not deleted, in a deck that is not deleted. */
const activeNotes = (userId: string) =>
  and(
    eq(note.ownerId, userId),
    isNull(note.deletedAt),
    eq(deck.ownerId, userId),
    isNull(deck.deletedAt),
  );

/** The user's current cards. Shared by the statistics and the weekly report. */
export async function loadCards(db: Db, userId: string): Promise<CardRow[]> {
  return db
    .select({
      noteId: card.noteId,
      state: card.state,
      due: card.due,
      scheduledDays: card.scheduledDays,
      suspended: card.suspended,
      isLeech: card.isLeech,
    })
    .from(card)
    .innerJoin(note, eq(note.id, card.noteId))
    .innerJoin(deck, eq(deck.id, note.deckId))
    .where(and(activeNotes(userId), eq(card.ownerId, userId), isNull(card.deletedAt)));
}

export function createStatsService(db: Db, getSettings: (userId: string) => Promise<UserSettings>) {
  return {
    async details(userId: string, now = new Date()): Promise<StatsPageData> {
      const settings = await getSettings(userId);
      const dayKey = createDayKey(settings.timeZone, settings.dayStartHour);
      const today = dayKey(now);

      const history = computeHistory(await loadAnswers(db, userId), dayKey, today, {
        restDay: settings.streakRestDay,
      });

      const cardRows = await loadCards(db, userId);
      const cards = computeCards(cardRows, dayKey, today);

      const levels = await db
        .select({
          level: note.cefrLevel,
          notes: sql<number>`count(*)::int`,
          estimated: sql<number>`count(*) filter (where ${note.cefrEstimated})::int`,
        })
        .from(note)
        .innerJoin(deck, eq(deck.id, note.deckId))
        .where(activeNotes(userId))
        .groupBy(note.cefrLevel)
        .orderBy(note.cefrLevel);

      // Rankings only show words that still exist, so the filter comes before the cut-off.
      const noteIds = [...new Set(cardRows.map((c) => c.noteId))];
      const alive = new Set(noteIds);
      const counted = [...history.words.values()].filter((w) => alive.has(w.noteId));
      const hardest = rankHardest(counted);
      const forgotten = rankForgotten(counted);
      const leechIds = [...new Set(cardRows.filter((c) => c.isLeech).map((c) => c.noteId))];
      const wanted = [...new Set([...hardest, ...forgotten].map((w) => w.noteId).concat(leechIds))];
      const noteRows = wanted.length
        ? await db
            .select({
              noteId: note.id,
              deckId: note.deckId,
              german: note.german,
              english: note.english,
              article: note.article,
            })
            .from(note)
            .where(and(eq(note.ownerId, userId), inArray(note.id, wanted)))
        : [];
      const byId = new Map(noteRows.map((n) => [n.noteId, n]));
      const toWord = (w: WordCounts): StatsWord[] => {
        const n = byId.get(w.noteId);
        return n ? [{ ...n, reviews: w.reviews, again: w.again, lapses: w.lapses }] : [];
      };
      const zero = (noteId: string) => ({ noteId, reviews: 0, again: 0, lapses: 0 });

      const todayRow = history.days.at(-1)!;
      return {
        summary: {
          streakDays: history.streak.current,
          longestStreakDays: history.streak.longest,
          reviewsToday: todayRow.reviews,
          newToday: todayRow.newCards,
          totalNotes: levels.reduce((n, l) => n + l.notes, 0),
          totalCards: cardRows.length,
          retention: history.retention30.ratio,
          daily: history.days.map(({ date, reviews, correct }) => ({ date, reviews, correct })),
          forecast: cards.forecast,
          byState: cards.stages,
          byLevel: Object.fromEntries(levels.map((l) => [l.level ?? 'unknown', l.notes])),
        },
        today,
        timeZone: validTimeZone(settings.timeZone),
        dayStartHour: settings.dayStartHour,
        firstReviewDay: history.firstReviewDay,
        totalReviews: history.totalReviews,
        importedReviews: history.importedReviews,
        cards: { ...cards.stages, suspended: cards.suspended, leeches: cards.leeches },
        dueToday: cards.dueToday,
        overdue: cards.overdue,
        notesWithEstimatedLevel: levels.reduce((n, l) => n + l.estimated, 0),
        retention30: history.retention30,
        time: history.time,
        days: history.days,
        weeks: history.weeks,
        hardest: hardest.flatMap(toWord),
        mostForgotten: forgotten.flatMap(toWord),
        leeches: leechIds
          .map((id) => history.words.get(id) ?? zero(id))
          .sort((a, b) => b.lapses - a.lapses || (a.noteId < b.noteId ? -1 : 1))
          .flatMap(toWord),
        limits: { ...LIMITS },
        streak: {
          restDayOn: settings.streakRestDay,
          restDays: history.streak.restDays,
          usedThisWeek: history.streak.usedThisWeek,
        },
        learnedWords: new Set(
          cardRows
            .filter((c) => c.state === 'review' || c.state === 'relearning')
            .map((c) => c.noteId),
        ).size,
      };
    },
  };
}
export type StatsService = ReturnType<typeof createStatsService>;
