import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { UserSettings, WeeklyReport } from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import { boosterResult, note } from '../../../db/schema.js';
import { badRequest } from '../../../lib/errors.js';
import { addDays, createDayKey, mondayOf, weekStart } from '../../stats/days.js';
import { loadAnswers, loadCards } from '../../stats/service.js';
import { computeReport } from './report.js';

export function createReportService(
  db: Db,
  getSettings: (userId: string) => Promise<UserSettings>,
) {
  return {
    async weekly(
      userId: string,
      week: string | undefined,
      now = new Date(),
    ): Promise<WeeklyReport> {
      const settings = await getSettings(userId);
      const dayKey = createDayKey(settings.timeZone, settings.dayStartHour);
      const today = dayKey(now);
      const monday = week ? mondayOf(week) : addDays(weekStart(today), -7);
      if (!monday) throw badRequest('This year has no such week.');
      if (monday > today) throw badRequest('This week has not started yet.');

      const [answers, cards, categories, articleAnswers] = await Promise.all([
        loadAnswers(db, userId),
        loadCards(db, userId),
        // Deleted words too: their answers still belong to the week.
        db
          .select({
            id: note.id,
            category: sql<string | null>`nullif(btrim(${note.category}), '')`,
          })
          .from(note)
          .where(eq(note.ownerId, userId)),
        settings.articleTrainer
          ? db
              .select({ at: boosterResult.answeredAt, correct: boosterResult.correct })
              .from(boosterResult)
              .where(
                and(
                  eq(boosterResult.userId, userId),
                  eq(boosterResult.kind, 'article-quiz'),
                  // Wider than any time zone needs; the exact study day is decided by dayKey.
                  gte(boosterResult.answeredAt, new Date(`${addDays(monday, -1)}T00:00:00Z`)),
                  lt(boosterResult.answeredAt, new Date(`${addDays(monday, 9)}T00:00:00Z`)),
                ),
              )
          : [],
      ]);
      return computeReport({
        monday,
        today,
        dayKey,
        answers,
        categoryOf: new Map(categories.map((c) => [c.id, c.category])),
        cards,
        articleAnswers,
        settings,
      });
    },
  };
}
