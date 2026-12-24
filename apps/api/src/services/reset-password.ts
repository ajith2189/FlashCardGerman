import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { emailSchema } from '@gvs/shared';
import type { Db } from '../db/client.js';
import { account, session, user } from '../db/schema.js';
import { hashPassword } from '../security/password.js';

/**
 * Gives an account a new random password and signs it out everywhere. There is no e-mail sending in this app, so
 * only somebody with access to the server can do this. Returns null when there is no such account.
 */
export async function resetPassword(db: Db, rawEmail: string): Promise<string | null> {
  const email = emailSchema.parse(rawEmail);
  const password = randomBytes(12).toString('base64url');
  const hash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const [found] = await tx.select({ id: user.id }).from(user).where(eq(user.email, email));
    if (!found) return null;
    const changed = await tx
      .update(account)
      .set({ password: hash, updatedAt: new Date() })
      .where(and(eq(account.userId, found.id), eq(account.providerId, 'credential')))
      .returning({ id: account.id });
    if (changed.length === 0) return null;
    await tx.delete(session).where(eq(session.userId, found.id));
    return password;
  });
}
