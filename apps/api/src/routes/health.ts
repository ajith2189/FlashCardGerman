import { Router } from 'express';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';

export function healthRoutes(db: Db) {
  const r = Router();
  /** Liveness: the process is up. */
  r.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  /** Readiness: the database answers. */
  r.get('/health/ready', async (_req, res) => {
    try {
      await db.execute(sql`select 1`);
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  return r;
}
