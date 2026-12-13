import type { NextFunction, Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import type { Role } from '@gvs/shared';
import type { Auth } from './auth.js';
import { forbidden, unauthorized } from '../lib/errors.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  role: Role;
  email: string;
  name: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express request augmentation
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function createAuthGuards(auth: Auth) {
  async function requireAuth(req: Request, _res: Response, next: NextFunction) {
    const result = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!result) return next(unauthorized());
    req.auth = {
      userId: result.user.id,
      sessionId: result.session.id,
      role: (result.user.role ?? 'member') as Role,
      email: result.user.email,
      name: result.user.name,
    };
    next();
  }

  function requireAdmin(req: Request, _res: Response, next: NextFunction) {
    if (req.auth?.role !== 'admin') return next(forbidden('Admins only.'));
    next();
  }

  return { requireAuth, requireAdmin };
}

/** Returns the authenticated context; use only behind requireAuth. */
export function authOf(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
