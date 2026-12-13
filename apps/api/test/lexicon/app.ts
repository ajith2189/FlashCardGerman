import request from 'supertest';
import type { Role } from '@gvs/shared';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createDb } from '../../src/db/client.js';
import type { JobQueue } from '../../src/jobs/queue.js';
import { createMemoryQueue } from '../../src/jobs/queue.js';
import { createLogger } from '../../src/lib/logger.js';
import type { Logger } from '../../src/lib/logger.js';
import type { SafeFetch } from '../../src/security/safe-fetch.js';
import { createInviteService } from '../../src/services/invites.js';

/** Test app with injectable queue, logger and safeFetch (used by the lexicon and ai tests). */
export function makeApp(
  opts: {
    jobs?: ReturnType<typeof createMemoryQueue>;
    logger?: Logger;
    safeFetch?: SafeFetch;
  } = {},
) {
  const config = loadConfig();
  const { db, pool } = createDb(config.DATABASE_URL);
  const logger = opts.logger ?? createLogger(config);
  const jobs: JobQueue & { drain(): Promise<void> } = opts.jobs ?? createMemoryQueue();
  const built = createApp({ config, db, logger, jobs, safeFetch: opts.safeFetch });
  const invites = createInviteService(db);
  let n = 0;
  async function createUser(role: Role = 'member') {
    n += 1;
    const email = `u${n}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const invite = await invites.create(null, { role, expiresInDays: 1 });
    const agent = request.agent(built.app);
    const res = await agent
      .post('/api/invites/redeem')
      .send({ code: invite.code, name: `User ${n}`, email, password: 'a long test passphrase' });
    if (res.status !== 201) throw new Error(`registration failed: ${res.status}`);
    return { agent, id: res.body.id as string };
  }
  return { ...built, db, pool, jobs, config, logger, createUser, close: () => pool.end() };
}
