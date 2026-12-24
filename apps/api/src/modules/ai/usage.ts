import { and, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { generationJob } from '../../db/schema.js';

/** "Today" is the UTC calendar day (documented in Settings and the worklog). */
export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * AI answers of one user today, per provider: rows of generation_job with provider_used set. The same rows serve the
 * daily limit, the usage endpoint and cost reporting. An unusable answer counts too, because the provider charges for
 * it; an attempt without any answer (outage, wrong key) does not.
 */
export async function countUsageToday(
  db: Db,
  userId: string,
  now = new Date(),
): Promise<Record<string, number>> {
  const rows = await db
    .select({ provider: generationJob.providerUsed, n: sql<number>`count(*)::int` })
    .from(generationJob)
    .where(
      and(
        eq(generationJob.userId, userId),
        inArray(generationJob.status, ['succeeded', 'failed']),
        isNotNull(generationJob.providerUsed),
        gte(generationJob.createdAt, startOfUtcDay(now)),
      ),
    )
    .groupBy(generationJob.providerUsed);
  return Object.fromEntries(rows.map((r) => [r.provider!, r.n]));
}

export async function recordUsage(
  db: Db,
  r: {
    userId: string;
    jobId?: string;
    provider: string;
    model: string;
    tokensIn: number | null;
    tokensOut: number | null;
    now?: Date;
  },
): Promise<void> {
  const now = r.now ?? new Date();
  const values = {
    status: 'succeeded' as const,
    providerUsed: r.provider,
    model: r.model,
    tokensIn: r.tokensIn,
    tokensOut: r.tokensOut,
    finishedAt: now,
  };
  if (r.jobId) {
    // The generation pipeline already created its job row: complete it (and keep one row per generation).
    const res = await db
      .update(generationJob)
      .set(values)
      .where(and(eq(generationJob.id, r.jobId), eq(generationJob.userId, r.userId)))
      .returning({ id: generationJob.id });
    if (res.length > 0) return;
  }
  await db.insert(generationJob).values({
    userId: r.userId,
    input: 'ai:generate',
    ...values,
    createdAt: now,
  });
}

/** An answer that was paid for but could not be used. The caller's own job row stays as it is. */
export async function recordUnusable(
  db: Db,
  r: { userId: string; provider: string; model: string; now: Date },
): Promise<void> {
  await db.insert(generationJob).values({
    userId: r.userId,
    input: 'ai:generate',
    status: 'failed',
    providerUsed: r.provider,
    model: r.model,
    createdAt: r.now,
    finishedAt: r.now,
  });
}
