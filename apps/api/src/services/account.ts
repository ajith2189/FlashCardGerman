import { and, desc, eq, gt, ne } from 'drizzle-orm';
import type { SessionInfo } from '@gvs/shared';
import type { Db } from '../db/client.js';
import { session, user } from '../db/schema.js';
import { notFound } from '../lib/errors.js';

export function createAccountService(db: Db) {
  return {
    async listSessions(userId: string, currentSessionId: string): Promise<SessionInfo[]> {
      const rows = await db
        .select({
          id: session.id,
          userAgent: session.userAgent,
          ipAddress: session.ipAddress,
          createdAt: session.createdAt,
          expiresAt: session.expiresAt,
        })
        .from(session)
        .where(and(eq(session.userId, userId), gt(session.expiresAt, new Date())))
        .orderBy(desc(session.createdAt));
      return rows.map((r) => ({
        id: r.id,
        current: r.id === currentSessionId,
        userAgent: r.userAgent,
        ipAddress: r.ipAddress,
        createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
      }));
    },

    /** Revokes one of the user's own sessions; another user's session id is "not found". */
    async revokeSession(userId: string, sessionId: string): Promise<void> {
      const res = await db
        .delete(session)
        .where(and(eq(session.id, sessionId), eq(session.userId, userId)))
        .returning({ id: session.id });
      if (res.length === 0) throw notFound('Session');
    },

    /** "Sign out everywhere": deletes every session, optionally keeping the current one. */
    async revokeAllSessions(userId: string, keepSessionId?: string): Promise<number> {
      const where = keepSessionId
        ? and(eq(session.userId, userId), ne(session.id, keepSessionId))
        : eq(session.userId, userId);
      const res = await db.delete(session).where(where).returning({ id: session.id });
      return res.length;
    },

    /** Permanently deletes the user. All user-owned rows cascade (FK ON DELETE CASCADE). */
    async deleteUser(userId: string): Promise<void> {
      await db.delete(user).where(eq(user.id, userId));
    },
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
