import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { HttpError, badRequest } from '../../lib/errors.js';

/**
 * Pull cursor (ADR proposal in docs/worklogs/offline.md).
 *
 * `updated_at` is not a safe cursor: it is set before the transaction commits, so a slow transaction can become
 * visible with a timestamp that a pull has already passed, and that change would never be delivered. The cursor
 * uses the transaction id that wrote each row version (Postgres' `xmin`) instead:
 *
 *  - `from`: every transaction below it had finished when the previous pull started, so its rows were delivered.
 *  - `lo` / `hi`: oldest running / next unassigned transaction when THIS pull started. The pull delivers rows
 *    written in [from, hi); the next pull starts at `lo`, so anything that was still uncommitted, or that changes
 *    while pages are read, is delivered next time. Rows may arrive twice (harmless upserts), never zero times.
 *  - `at`: position inside this pull (kind, transaction id, row id), which gives stable keyset paging.
 *  - `db`: identity of the database. Transaction ids mean nothing after a restore, so the client starts over (410).
 */
const xid = z.string().regex(/^\d{1,18}$/);
const cursorSchema = z.object({
  v: z.literal(1),
  db: z.string().max(80),
  from: xid.nullable(),
  /** Absent once a pull is complete. */
  page: z
    .object({
      lo: xid,
      hi: xid,
      at: z.object({ kind: z.number().int().min(0).max(2), x: xid, id: z.uuid() }),
    })
    .optional(),
});
export type PullCursor = z.infer<typeof cursorSchema>;

export const encodeCursor = (c: PullCursor): string =>
  Buffer.from(JSON.stringify(c)).toString('base64url');

export function decodeCursor(raw: string): PullCursor {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    throw badRequest('The sync cursor is not valid.');
  }
}

export const cursorExpired = () =>
  new HttpError(
    410,
    'Gone',
    'This sync position is no longer valid. Download everything again.',
    'urn:gvs:sync:cursor-expired',
  );

export interface DbPosition {
  db: string;
  lo: string;
  hi: string;
}

type Executor = Pick<Db, 'execute'>;

export async function currentPosition(db: Executor): Promise<DbPosition> {
  const res = await db.execute<{ db: string; lo: string; hi: string }>(sql`
    select (pg_control_system()).system_identifier::text
             || '.' || (pg_control_checkpoint()).timeline_id::text
             || '.' || (select oid::text from pg_database where datname = current_database()) as db,
           pg_snapshot_xmin(s)::text as lo,
           pg_snapshot_xmax(s)::text as hi
    from pg_current_snapshot() s`);
  return res.rows[0]!;
}

/**
 * The 64-bit transaction id of a row version. `xmin` holds only the low 32 bits; the row is always older than the
 * next unassigned id, which fixes the high bits. (A row untouched for more than 2^32 transactions would look
 * newer than it is, which can only cause a repeated delivery.)
 */
export const fullXid = (xmin: SQL) => sql`(cur.x - ((cur.x - ${xmin}::text::bigint) & 4294967295))`;
