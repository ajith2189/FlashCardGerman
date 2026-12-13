import { Router } from 'express';
import type { RequestHandler } from 'express';
import { createInviteSchema, inviteCodeSchema, registerWithInviteSchema } from '@gvs/shared';
import { z } from 'zod';
import type { Auth } from '../auth/auth.js';
import { authOf } from '../auth/middleware.js';
import type { Db } from '../db/client.js';
import type { InviteService } from '../services/invites.js';
import { HttpError } from '../lib/errors.js';
import { forwardSetCookies } from '../lib/auth-errors.js';
import { registerWithInvite } from '../services/registration.js';

interface Deps {
  db: Db;
  auth: Auth;
  invites: InviteService;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  limiter: RequestHandler;
}

export function inviteRoutes({ db, auth, invites, requireAuth, requireAdmin, limiter }: Deps) {
  const r = Router();

  // ── Admin ──
  r.post('/admin/invites', requireAuth, requireAdmin, limiter, async (req, res) => {
    const input = createInviteSchema.parse(req.body ?? {});
    res.status(201).json(await invites.create(authOf(req).userId, input));
  });

  r.get('/admin/invites', requireAuth, requireAdmin, async (_req, res) => {
    res.json(await invites.list());
  });

  r.delete('/admin/invites/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) throw new HttpError(404, 'Not Found', 'Active invite not found.');
    await invites.revoke(id.data);
    res.status(204).end();
  });

  // ── Public ──
  r.post('/invites/check', limiter, async (req, res) => {
    const { code } = z.object({ code: inviteCodeSchema }).parse(req.body);
    res.json({ valid: await invites.isValid(code) });
  });

  r.post('/invites/redeem', limiter, async (req, res) => {
    const input = registerWithInviteSchema.parse(req.body);
    const result = await registerWithInvite({ db, auth, invites }, input, req.get('user-agent'));
    forwardSetCookies(result.headers, res);
    res.status(201).json({ id: result.userId, email: input.email, role: result.role });
  });

  return r;
}
