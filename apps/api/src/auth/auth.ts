import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { schema } from '../db/client.js';
import { hashPassword, verifyPassword } from '../security/password.js';

/** Header carrying a one-time registration grant from our invite route to Better Auth. */
export const REGISTRATION_GRANT_HEADER = 'x-gvs-registration-grant';

/**
 * In-process, single-use grants issued by POST /api/invites/redeem after it has atomically
 * claimed an invite. Public sign-up is impossible without one (ADR-003).
 */
export const registrationGrants = new Set<string>();

export function createAuth(db: Db, config: Config) {
  return betterAuth({
    appName: config.APP_NAME,
    baseURL: config.APP_ORIGIN,
    basePath: '/api/auth',
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: [config.APP_ORIGIN],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      autoSignIn: true,
      revokeSessionsOnPasswordReset: true,
      password: { hash: hashPassword, verify: verifyPassword },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days
      updateAge: 60 * 60 * 24, // rotate expiry daily on use
      freshAge: 60 * 10,
      // cookieCache stays disabled so that revocation ("sign out everywhere") is immediate.
    },
    advanced: {
      useSecureCookies: config.NODE_ENV === 'production',
      database: { generateId: 'uuid' },
    },
    rateLimit: { enabled: config.NODE_ENV !== 'test' },
    plugins: [admin({ defaultRole: 'member', adminRoles: ['admin'] })],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-up/email') return;
        const grant = ctx.headers?.get(REGISTRATION_GRANT_HEADER);
        if (!grant || !registrationGrants.delete(grant)) {
          throw new APIError('FORBIDDEN', { message: 'Registration requires an invite.' });
        }
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
