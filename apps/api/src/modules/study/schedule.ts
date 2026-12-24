import { randomUUID } from 'node:crypto';
import {
  FSRSBinding,
  computeParameters,
  convertCsvToFsrsItems,
} from '@open-spaced-repetition/binding';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { SCHEDULE_MIN_ANSWERS } from '@gvs/shared';
import type { CardState, PersonalSchedule, ScheduleCheck, UserSettings } from '@gvs/shared';
import { DEFAULT_WEIGHTS, SCHEDULER_MODEL, newMemory, schedulerFor } from '@gvs/study';
import type { Db } from '../../db/client.js';
import { reviewLog } from '../../db/schema.js';
import { HttpError } from '../../lib/errors.js';
import { notUndone } from './service.js';

/** The newest fifth of the answers is kept out of the training and decides whether the result is any better. */
const TEST_SHARE = 0.2;
/** Smaller gains are chance: a learner who fits the standard schedule exactly reached 0.8 % in simulations. */
const MIN_GAIN = 0.01;
const PROPOSAL_MS = 60 * 60_000;
const DAY_MS = 86_400_000;

const GRADE = { again: 1, hard: 2, good: 3, easy: 4 } as const;
const STATE: Record<CardState, number> = { new: 0, learning: 1, review: 2, relearning: 3 };
const OPTIONS = {
  enableShortTerm: true,
  modelVersion: SCHEDULER_MODEL,
  numRelearningSteps: 1,
  timeout: 100,
} as const;

/** Days between the reviews of a new word that is always answered "good". */
export async function exampleIntervals(
  settings: Pick<UserSettings, 'desiredRetention'>,
  weights: readonly number[] | undefined,
): Promise<number[]> {
  const scheduler = await schedulerFor({
    desiredRetention: settings.desiredRetention,
    personalSchedule: weights ? { weights: [...weights], answers: 0, calculatedAt: '' } : null,
  });
  const days: number[] = [];
  let at = new Date('2026-01-01T12:00:00Z');
  let memory = newMemory(at);
  for (let i = 0; i < 20 && days.length < 5; i++) {
    memory = scheduler.review(memory, 'good', at);
    const due = new Date(memory.due);
    if (memory.state === 'review') days.push(Math.round((due.getTime() - at.getTime()) / DAY_MS));
    at = due;
  }
  return days;
}

/** Fits the FSRS weights to one person's answers (ADR-025). Nothing changes until the person accepts. */
export function createScheduleService(
  db: Db,
  settings: {
    get(userId: string): Promise<UserSettings>;
    setPersonalSchedule(userId: string, value: PersonalSchedule | null): Promise<UserSettings>;
  },
) {
  // In memory: there is one API process, and a lost proposal only has to be calculated again.
  const proposals = new Map<string, { id: string; expires: number; value: PersonalSchedule }>();
  let busy = false;

  /** The answers as the optimiser reads them. It works out the study days itself. */
  async function history(userId: string): Promise<string> {
    const rows = await db
      .select({
        cardId: reviewLog.cardId,
        rating: reviewLog.rating,
        reviewedAt: reviewLog.reviewedAt,
        before: reviewLog.stateBefore,
      })
      .from(reviewLog)
      .where(
        and(eq(reviewLog.userId, userId), inArray(reviewLog.kind, ['review', 'import']), notUndone),
      )
      .orderBy(asc(reviewLog.cardId), asc(reviewLog.reviewedAt), asc(reviewLog.id));
    const lines = ['card_id,review_time,review_rating,review_state,review_duration'];
    let last = '';
    for (const r of rows) {
      if (!r.rating) continue;
      const state = STATE[(r.before as { state?: CardState } | null)?.state ?? 'review'];
      const known = r.before ? state : r.cardId === last ? STATE.review : STATE.new;
      lines.push(`${r.cardId},${r.reviewedAt.getTime()},${GRADE[r.rating]},${known},0`);
      last = r.cardId;
    }
    return lines.join('\n');
  }

  return {
    async check(userId: string): Promise<ScheduleCheck> {
      if (busy)
        throw new HttpError(
          429,
          'Too Many Requests',
          'Another calculation is running. Try again soon.',
        );
      busy = true;
      try {
        proposals.delete(userId);
        const current = await settings.get(userId);
        const items = convertCsvToFsrsItems(
          Buffer.from(await history(userId)),
          current.dayStartHour,
          current.timeZone,
          SCHEDULER_MODEL,
        ); // oldest first
        const answers = items.length;
        if (answers < SCHEDULE_MIN_ANSWERS)
          return { result: 'not_enough', answers, needed: SCHEDULE_MIN_ANSWERS };

        const cut = Math.floor(answers * (1 - TEST_SHARE));
        const test = items.slice(cut);
        const now = current.personalSchedule?.weights;
        const before = new FSRSBinding([...(now ?? DEFAULT_WEIGHTS)]).evaluate(test);
        const trained = await computeParameters(items.slice(0, cut), OPTIONS);
        const after = new FSRSBinding(trained).evaluate(test);
        const better =
          after.logLoss < before.logLoss * (1 - MIN_GAIN) && after.rmseBins < before.rmseBins;
        if (!better) return { result: 'no_better', answers };

        const weights = await computeParameters(items, OPTIONS);
        const id = randomUUID();
        proposals.set(userId, {
          id,
          expires: Date.now() + PROPOSAL_MS,
          value: { weights, answers, calculatedAt: new Date().toISOString() },
        });
        return {
          result: 'better',
          proposalId: id,
          answers,
          errorNow: before.rmseBins,
          errorNew: after.rmseBins,
          intervalsNow: await exampleIntervals(current, now),
          intervalsNew: await exampleIntervals(current, weights),
        };
      } finally {
        busy = false;
      }
    },

    async apply(userId: string, proposalId: string): Promise<UserSettings> {
      const p = proposals.get(userId);
      if (!p || p.id !== proposalId || p.expires < Date.now())
        throw new HttpError(409, 'Conflict', 'This calculation is too old. Please run it again.');
      const saved = await settings.setPersonalSchedule(userId, p.value);
      proposals.delete(userId);
      return saved;
    },

    reset: (userId: string) => settings.setPersonalSchedule(userId, null),
  };
}
