import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { CreateInviteInput, CreatedInvite, Invite, Role } from '@gvs/shared';
import type { Db } from '../db/client.js';
import { invite, user } from '../db/schema.js';
import { randomToken, sha256Hex } from '../security/crypto.js';
import { notFound } from '../lib/errors.js';

type InviteRow = typeof invite.$inferSelect & { usedByEmail: string | null };

function toDto(row: InviteRow, now = new Date()): Invite {
  const status: Invite['status'] = row.revokedAt
    ? 'revoked'
    : row.usedAt
      ? 'used'
      : row.expiresAt <= now
        ? 'expired'
        : 'active';
  return {
    id: row.id,
    role: row.role,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    usedAt: row.usedAt?.toISOString() ?? null,
    usedByEmail: row.usedByEmail,
    status,
  };
}

export function createInviteService(db: Db) {
  return {
    async create(createdBy: string | null, input: CreateInviteInput): Promise<CreatedInvite> {
      const code = randomToken(24);
      const expiresAt = new Date(Date.now() + input.expiresInDays * 86_400_000);
      const [row] = await db
        .insert(invite)
        .values({
          codeHash: sha256Hex(code),
          role: input.role,
          note: input.note ?? null,
          createdBy,
          expiresAt,
        })
        .returning();
      return { ...toDto({ ...row!, usedByEmail: null }), code };
    },

    async list(): Promise<Invite[]> {
      const rows = await db
        .select({ inv: invite, usedByEmail: user.email })
        .from(invite)
        .leftJoin(user, eq(user.id, invite.usedBy))
        .orderBy(desc(invite.createdAt));
      return rows.map((r) => toDto({ ...r.inv, usedByEmail: r.usedByEmail }));
    },

    async revoke(id: string): Promise<void> {
      const res = await db
        .update(invite)
        .set({ revokedAt: new Date() })
        .where(and(eq(invite.id, id), isNull(invite.usedAt), isNull(invite.revokedAt)))
        .returning({ id: invite.id });
      if (res.length === 0) throw notFound('Active invite');
    },

    async isValid(code: string): Promise<boolean> {
      const [row] = await db
        .select({ id: invite.id })
        .from(invite)
        .where(
          and(
            eq(invite.codeHash, sha256Hex(code)),
            isNull(invite.usedAt),
            isNull(invite.revokedAt),
            gt(invite.expiresAt, sql`now()`),
          ),
        );
      return Boolean(row);
    },

    /**
     * Atomically claims an invite (single use). Concurrent claims race on one UPDATE;
     * only one can win. Returns null when the code is invalid, used, revoked or expired.
     */
    async claim(code: string): Promise<{ id: string; role: Role } | null> {
      const [row] = await db
        .update(invite)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(invite.codeHash, sha256Hex(code)),
            isNull(invite.usedAt),
            isNull(invite.revokedAt),
            gt(invite.expiresAt, sql`now()`),
          ),
        )
        .returning({ id: invite.id, role: invite.role });
      return row ?? null;
    },

    /** Releases a claim when registration failed after the claim. */
    async release(id: string): Promise<void> {
      await db
        .update(invite)
        .set({ usedAt: null })
        .where(and(eq(invite.id, id), isNull(invite.usedBy)));
    },

    async markUsed(id: string, userId: string): Promise<void> {
      await db.update(invite).set({ usedBy: userId }).where(eq(invite.id, id));
    },
  };
}

export type InviteService = ReturnType<typeof createInviteService>;
