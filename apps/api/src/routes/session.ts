import { Router } from 'express';
import type { RequestHandler } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { loginSchema } from '@gvs/shared';
import type { Me } from '@gvs/shared';
import type { Auth } from '../auth/auth.js';
import { forwardSetCookies, fromAuthError } from '../lib/auth-errors.js';

/**
 * Login without exposing the session token: Better Auth's own sign-in endpoint returns the
 * token in the JSON body, which would let injected script read it. We call it server-side and
 * return only the user; the token travels solely in the HttpOnly cookie.
 */
export function sessionRoutes({ auth, limiter }: { auth: Auth; limiter: RequestHandler }) {
  const r = Router();
  r.post('/session', limiter, async (req, res) => {
    const input = loginSchema.parse(req.body);
    try {
      const result = await auth.api.signInEmail({
        body: { email: input.email, password: input.password, rememberMe: true },
        headers: fromNodeHeaders(req.headers),
        returnHeaders: true,
      });
      forwardSetCookies(result.headers, res);
      const u = result.response.user as typeof result.response.user & { role?: Me['role'] };
      const me: Me = {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role ?? 'member',
        createdAt: new Date(u.createdAt).toISOString(),
      };
      res.json(me);
    } catch (err) {
      throw fromAuthError(err);
    }
  });
  return r;
}
