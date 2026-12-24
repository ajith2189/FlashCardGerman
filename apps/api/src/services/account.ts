import fs from 'node:fs/promises';
import { and, desc, eq, gt, isNotNull, ne } from 'drizzle-orm';
import type { SessionInfo } from '@gvs/shared';
import type { Db } from '../db/client.js';
import { importJob, mediaAsset, session, user } from '../db/schema.js';
import { notFound } from '../lib/errors.js';
import type { Workspace } from '../modules/imports/workspace.js';

export function createAccountService(db: Db, files: Pick<Workspace, 'importedPath' | 'removeJob'>) {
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

    /**
     * Permanently deletes the user. All user-owned rows cascade (FK ON DELETE CASCADE); private files (imported
     * pictures, uploads that were never committed) go right after. A file that cannot be removed now is found by
     * the import module's clean-up, so it does not make the deletion fail.
     */
    async deleteUser(userId: string): Promise<void> {
      const pictures = await db
        .select({ path: mediaAsset.storedPath })
        .from(mediaAsset)
        .where(and(eq(mediaAsset.ownerId, userId), isNotNull(mediaAsset.storedPath)));
      const uploads = await db
        .select({ id: importJob.id })
        .from(importJob)
        .where(eq(importJob.userId, userId));
      await db.delete(user).where(eq(user.id, userId));
      await Promise.allSettled([
        ...pictures.map(async ({ path }) => {
          const file = files.importedPath(path!);
          if (file) await fs.rm(file, { force: true });
        }),
        ...uploads.map(({ id }) => files.removeJob(id)),
      ]);
    },
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
