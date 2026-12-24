import type { Router } from 'express';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { boosterResultsSchema } from '@gvs/shared';
import type { BoosterResultsResponse } from '@gvs/shared';
import { authOf } from '../../auth/middleware.js';
import type { AppContext } from '../../context.js';
import { boosterResult, note } from '../../db/schema.js';
import { notFound } from '../../lib/errors.js';

const MAX_CLOCK_AHEAD_MS = 5 * 60_000;

/** POST /boosters/results: answers of practice exercises. They never touch cards or the review log. */
export function addResultRoutes(r: Router, ctx: AppContext) {
  r.post('/boosters/results', async (req, res) => {
    const { userId } = authOf(req);
    const { results } = boosterResultsSchema.parse(req.body);
    const noteIds = [...new Set(results.map((x) => x.noteId))];
    const owned = await ctx.db
      .select({ id: note.id })
      .from(note)
      .where(and(inArray(note.id, noteIds), eq(note.ownerId, userId), isNull(note.deletedAt)));
    if (owned.length !== noteIds.length) throw notFound('Note');

    const latest = Date.now() + MAX_CLOCK_AHEAD_MS;
    const stored = await ctx.db
      .insert(boosterResult)
      .values(
        results.map((x) => ({
          userId,
          clientResultId: x.clientResultId,
          kind: x.kind,
          noteId: x.noteId,
          correct: x.correct,
          durationMs: x.durationMs ?? null,
          payload: x.answer === undefined ? null : { answer: x.answer },
          // A device clock that runs ahead must not create results in the future.
          answeredAt: Date.parse(x.answeredAt) > latest ? new Date() : new Date(x.answeredAt),
        })),
      )
      .onConflictDoNothing({ target: [boosterResult.userId, boosterResult.clientResultId] })
      .returning({ id: boosterResult.id });
    const body: BoosterResultsResponse = {
      recorded: stored.length,
      duplicates: results.length - stored.length,
    };
    res.status(201).json(body);
  });
}
