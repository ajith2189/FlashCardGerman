import { and, eq, gte, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { generationJob } from '../../db/schema.js';

/** "Today" is the UTC calendar day (documented in Settings and the worklog). */
export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Successful AI generations of one user today, per provider. This is counted from generation_job rows
 * (status = succeeded, provider_used set), so the same rows serve the daily limit, the usage endpoint and cost
 * reporting. Failed attempts never use up the limit.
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
        eq(generationJob.status, 'succeeded'),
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
