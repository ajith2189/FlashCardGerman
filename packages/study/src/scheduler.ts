import { DefaultScheduler, Rating } from 'ts-fsrs';
import type { CardMemory, Rating as RatingName } from '@gvs/shared';
import { fromFsrsState, newMemory, toFsrsState } from './memory.js';

/**
 * Scheduler configuration (documented here, see docs/worklogs/study.md).
 *
 * - Model: FSRS-6 (ts-fsrs 6.0.1). FSRS-7 (the ts-fsrs default) also needs a `stabilityFast` memory value and
 *   fractional `scheduledDays`, neither of which exists in the `card` table; see the worklog for the shared change.
 * - Desired retention: user setting, default 0.9.
 * - Learning steps 1m, 10m; relearning steps 10m (ts-fsrs defaults); short-term scheduling enabled.
 * - Fuzzing disabled: every result is deterministic, so a replay of the event log reproduces the stored state.
 * - Maximum interval: 36500 days (ts-fsrs default).
 */
export const DEFAULT_DESIRED_RETENTION = 0.9;
export const DEFAULT_LEECH_THRESHOLD = 8;
export const SCHEDULER_MODEL = 'FSRS-6' as const;
export const RATING_NAMES = ['again', 'hard', 'good', 'easy'] as const;

const GRADE: Record<RatingName, 1 | 2 | 3 | 4> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

export interface SchedulerOptions {
  desiredRetention?: number;
}

/** One review event, as needed for replay. */
export interface ReplayEvent {
  kind: 'review' | 'manual_reset';
  rating?: RatingName | null;
  reviewedAt: Date;
}

export interface StudyScheduler {
  /** Next memory state per rating, without changing anything. */
  preview(memory: CardMemory, now: Date): Record<RatingName, CardMemory>;
  /** Next due date per rating (ISO), the DTO field `preview`. */
  previewDue(memory: CardMemory, now: Date): Record<RatingName, string>;
  review(memory: CardMemory, rating: RatingName, now: Date): CardMemory;
  /**
   * Rebuilds a card's memory from its event log: events are sorted by `reviewedAt` (stable for ties), a
   * `manual_reset` returns the card to "new". Used after an undo and for out-of-order (offline) events.
   * `base` is the state the log starts from when that is not a new card (for example an imported schedule);
   * events older than the base's last review are already part of it and are skipped.
   */
  replay(events: readonly ReplayEvent[], createdAt: Date, base?: CardMemory): CardMemory;
}

type Fsrs = Awaited<ReturnType<typeof DefaultScheduler<'FSRS-6'>>>;

function toCard(fsrs: Fsrs, m: CardMemory) {
  const card = fsrs.newCard({ now: new Date(m.due) });
  return {
    ...card,
    stability: m.stability,
    difficulty: m.difficulty,
    state: toFsrsState(m.state),
    scheduledDays: m.scheduledDays,
    learningStep: m.learningSteps,
    reps: m.reps,
    lapses: m.lapses,
    dueAt: new Date(m.due),
    lastReviewAt: m.lastReview ? new Date(m.lastReview) : null,
    scheduleStatus: m.state === 'relearning' ? ('learning' as const) : m.state,
  };
}

function fromCard(card: {
  stability: number;
  difficulty: number;
  state: number;
  scheduledDays: number;
  learningStep: number;
  reps: number;
  lapses: number;
  dueAt: Date;
  lastReviewAt: Date | null;
}): CardMemory {
  return {
    due: card.dueAt.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduledDays: Math.round(card.scheduledDays),
    learningSteps: card.learningStep,
    reps: card.reps,
    lapses: card.lapses,
    state: fromFsrsState(card.state),
    lastReview: card.lastReviewAt ? card.lastReviewAt.toISOString() : null,
  };
}

const cache = new Map<number, Promise<StudyScheduler>>();

/** Cached per desired retention. Async because ts-fsrs 6 loads its model lazily. */
export function getScheduler(options: SchedulerOptions = {}): Promise<StudyScheduler> {
  const retention = options.desiredRetention ?? DEFAULT_DESIRED_RETENTION;
  let s = cache.get(retention);
  if (!s) {
    s = createScheduler(retention);
    cache.set(retention, s);
  }
  return s;
}

async function createScheduler(desiredRetention: number): Promise<StudyScheduler> {
  const fsrs = await DefaultScheduler({
    version: SCHEDULER_MODEL,
    desiredRetention,
    enableFuzz: false,
    enableShortTerm: true,
    learningSteps: ['1m', '10m'],
    relearningSteps: ['10m'],
  });

  const review = (memory: CardMemory, rating: RatingName, now: Date): CardMemory => {
    const result = fsrs.review({ card: toCard(fsrs, memory), grade: GRADE[rating], now });
    return fromCard(result.card);
  };

  const preview = (memory: CardMemory, now: Date) => {
    const out = {} as Record<RatingName, CardMemory>;
    for (const name of RATING_NAMES) out[name] = review(memory, name, now);
    return out;
  };

  return {
    preview,
    previewDue(memory, now) {
      const p = preview(memory, now);
      return { again: p.again.due, hard: p.hard.due, good: p.good.due, easy: p.easy.due };
    },
    review,
    replay(events, createdAt, base) {
      const ordered = events
        .map((e, i) => ({ e, i }))
        .sort((a, b) => a.e.reviewedAt.getTime() - b.e.reviewedAt.getTime() || a.i - b.i)
        .map((x) => x.e);
      let memory = base ?? newMemory(createdAt);
      for (const ev of ordered) {
        if (memory.lastReview && ev.reviewedAt.getTime() < Date.parse(memory.lastReview)) continue;
        if (ev.kind === 'manual_reset') memory = newMemory(ev.reviewedAt);
        else if (ev.rating) memory = review(memory, ev.rating, ev.reviewedAt);
      }
      return memory;
    },
  };
}
