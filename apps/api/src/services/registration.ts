import { eq } from 'drizzle-orm';
import type { RegisterWithInviteInput, Role } from '@gvs/shared';
import type { Auth } from '../auth/auth.js';
import { REGISTRATION_GRANT_HEADER, registrationGrants } from '../auth/auth.js';
import type { Db } from '../db/client.js';
import { user } from '../db/schema.js';
import type { InviteService } from './invites.js';
import { HttpError } from '../lib/errors.js';
import { fromAuthError } from '../lib/auth-errors.js';
import { randomToken } from '../security/crypto.js';

export interface RegistrationResult {
  userId: string;
  role: Role;
  /** Response headers from Better Auth (contains the session Set-Cookie). */
  headers: Headers;
}

/**
 * Invite-only registration (ADR-003):
 * 1. atomically claim the single-use invite,
 * 2. issue a one-time in-process grant that Better Auth's sign-up hook requires,
 * 3. create the user via Better Auth (Argon2id hash, session),
 * 4. apply the invite's role and link the invite to the user.
 * Any failure after the claim releases the invite again.
 */
export async function registerWithInvite(
  deps: { db: Db; auth: Auth; invites: InviteService },
  input: RegisterWithInviteInput,
  userAgent?: string,
): Promise<RegistrationResult> {
  const claimed = await deps.invites.claim(input.code);
  if (!claimed) {
    throw new HttpError(400, 'Invalid invite', 'This invite is invalid, expired or already used.');
  }
  const grant = randomToken();
  registrationGrants.add(grant);
  try {
    const headers = new Headers({ [REGISTRATION_GRANT_HEADER]: grant });
    if (userAgent) headers.set('user-agent', userAgent);
    const result = await deps.auth.api.signUpEmail({
      body: { name: input.name, email: input.email, password: input.password },
      headers,
      returnHeaders: true,
    });
    const userId = result.response.user.id;
    await deps.db.update(user).set({ role: claimed.role }).where(eq(user.id, userId));
    await deps.invites.markUsed(claimed.id, userId);
    return { userId, role: claimed.role, headers: result.headers };
  } catch (err) {
    registrationGrants.delete(grant);
    await deps.invites.release(claimed.id);
    throw fromAuthError(err);
  }
}
