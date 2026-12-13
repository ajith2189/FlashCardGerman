import request from 'supertest';
import type { Role } from '@gvs/shared';
import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db/client.js';
import { createLogger } from '../src/lib/logger.js';
import { createApp } from '../src/app.js';
import { createInviteService } from '../src/services/invites.js';

export function createTestContext() {
  const config = loadConfig();
  const { db, pool } = createDb(config.DATABASE_URL);
  const logger = createLogger(config);
  const { app, ctx } = createApp({ config, db, logger });
  const invites = createInviteService(db);
  let counter = 0;

  /** Creates a user through the real invite flow and returns a cookie-carrying agent. */
  async function createUser(role: Role = 'member', password = 'a long test passphrase') {
    counter += 1;
    const email = `user${counter}-${Date.now()}@example.com`;
    const invite = await invites.create(null, { role, expiresInDays: 1 });
    const agent = request.agent(app);
    const res = await agent
      .post('/api/invites/redeem')
      .send({ code: invite.code, name: `User ${counter}`, email, password });
    if (res.status !== 201)
      throw new Error(`registration failed: ${res.status} ${JSON.stringify(res.body)}`);
    return { agent, id: res.body.id as string, email, password };
  }

  return { app, ctx, db, pool, invites, createUser, close: () => pool.end() };
}
