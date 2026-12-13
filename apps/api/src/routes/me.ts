import { Router } from 'express';
import type { RequestHandler } from 'express';
import { and, count, eq } from 'drizzle-orm';
import { fromNodeHeaders } from 'better-auth/node';
import { z } from 'zod';
import { changePasswordSchema, updateUserSettingsSchema } from '@gvs/shared';
import type { Me } from '@gvs/shared';
import type { Auth } from '../auth/auth.js';
import { authOf } from '../auth/middleware.js';
import type { Db } from '../db/client.js';
import { account, user } from '../db/schema.js';
import type { AccountService } from '../services/account.js';
import type { SettingsService } from '../services/settings.js';
import { HttpError, notFound } from '../lib/errors.js';
import { forwardSetCookies, fromAuthError } from '../lib/auth-errors.js';
import { verifyPassword } from '../security/password.js';

interface Deps {
  db: Db;
  auth: Auth;
  settings: SettingsService;
  accounts: AccountService;
  requireAuth: RequestHandler;
  passwordLimiter: RequestHandler;
}

export function meRoutes({ db, auth, settings, accounts, requireAuth, passwordLimiter }: Deps) {
  const r = Router();
  r.use('/me', requireAuth);

  r.get('/me', async (req, res) => {
    const { userId } = authOf(req);
    const [row] = await db.select().from(user).where(eq(user.id, userId));
    if (!row) throw notFound('User');
    const me: Me = {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      createdAt: row.createdAt.toISOString(),
    };
    res.json(me);
  });

  r.get('/me/settings', async (req, res) => {
    res.json(await settings.get(authOf(req).userId));
  });

  r.patch('/me/settings', async (req, res) => {
    const patch = updateUserSettingsSchema.parse(req.body);
    res.json(await settings.update(authOf(req).userId, patch));
  });

  r.get('/me/sessions', async (req, res) => {
    const { userId, sessionId } = authOf(req);
    res.json(await accounts.listSessions(userId, sessionId));
  });

  r.delete('/me/sessions/:id', async (req, res) => {
    await accounts.revokeSession(authOf(req).userId, String(req.params.id));
    res.status(204).end();
  });

  /** Sign out everywhere (including this device unless keepCurrent is true). */
  r.post('/me/sessions/revoke-all', async (req, res) => {
    const { keepCurrent } = z
      .object({ keepCurrent: z.boolean().default(false) })
      .parse(req.body ?? {});
    const { userId, sessionId } = authOf(req);
    const revoked = await accounts.revokeAllSessions(userId, keepCurrent ? sessionId : undefined);
    res.json({ revoked });
  });

  r.post('/me/password', passwordLimiter, async (req, res) => {
    const input = changePasswordSchema.parse(req.body);
    try {
      const result = await auth.api.changePassword({
        body: input,
        headers: fromNodeHeaders(req.headers),
        returnHeaders: true,
      });
      forwardSetCookies(result.headers, res);
      res.status(204).end();
    } catch (err) {
      throw fromAuthError(err);
    }
  });

  /** Permanently deletes the account and all of the user's data. Requires the password. */
  r.delete('/me', passwordLimiter, async (req, res) => {
    const { password } = z.object({ password: z.string().min(1).max(128) }).parse(req.body);
    const { userId, role } = authOf(req);
    const [cred] = await db
      .select({ hash: account.password })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, 'credential')));
    if (!cred?.hash || !(await verifyPassword({ hash: cred.hash, password }))) {
      throw new HttpError(403, 'Forbidden', 'Password is incorrect.');
    }
    if (role === 'admin') {
      const [admins] = await db.select({ n: count() }).from(user).where(eq(user.role, 'admin'));
      if ((admins?.n ?? 0) <= 1) {
        throw new HttpError(
          409,
          'Conflict',
          'You are the only admin. Promote another admin first.',
        );
      }
    }
    await accounts.deleteUser(userId);
    res.clearCookie('better-auth.session_token');
    res.status(204).end();
  });

  return r;
}
