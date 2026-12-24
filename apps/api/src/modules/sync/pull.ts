import { eq, inArray, sql } from 'drizzle-orm';
import type { SyncPullResult } from '@gvs/shared';
import type { Db } from '../../db/client.js';
import { card, deck, mediaAsset, note, noteExample } from '../../db/schema.js';
import { toNoteDto } from '../../services/notes.js';
import { toAssetDto } from '../media/service.js';
import { memoryOf } from '../study/service.js';
import {
  currentPosition,
  cursorExpired,
  decodeCursor,
  encodeCursor,
  fullXid,
  type PullCursor,
} from './cursor.js';

type Position = NonNullable<PullCursor['page']>['at'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const DECK = 0;
const NOTE = 1;
const CARD = 2;

/** One change source per kind: id and the newest transaction that touched the row (or what it embeds). */
function changesOf(kind: number, userId: string) {
  switch (kind) {
    case DECK:
      return sql`select d.id, ${fullXid(sql`d.xmin`)} as x, d.deleted_at
                 from deck d, cur where d.owner_id = ${userId}`;
    case NOTE:
      // Examples and media are embedded in / delivered with the note, so their changes count as note changes.
      return sql`select n.id, greatest(
                   ${fullXid(sql`n.xmin`)},
                   (select max(${fullXid(sql`e.xmin`)}) from note_example e where e.note_id = n.id),
                   (select max(${fullXid(sql`m.xmin`)}) from media_asset m
                     where m.id in (n.image_asset_id, n.audio_asset_id)
                        or m.id in (select ea.audio_asset_id from note_example ea where ea.note_id = n.id))
                 ) as x, n.deleted_at
                 from note n, cur where n.owner_id = ${userId}`;
    default:
      return sql`select c.id, ${fullXid(sql`c.xmin`)} as x, c.deleted_at
                 from card c, cur where c.owner_id = ${userId}`;
  }
}

async function changedIds(
  tx: Tx,
  userId: string,
  kind: number,
  range: { from: string | null; hi: string; after: Position | null; limit: number },
): Promise<Position[]> {
  const { from, hi, after, limit } = range;
  const res = await tx.execute<{ id: string; x: string }>(sql`
    with cur as materialized (select pg_snapshot_xmax(pg_current_snapshot())::text::bigint as x),
         changes as (${changesOf(kind, userId)})
    select id, x::text as x from changes
    where changes.x < ${hi}::bigint
      ${from === null ? sql`and deleted_at is null` : sql`and changes.x >= ${from}::bigint`}
      ${after ? sql`and (changes.x, id) > (${after.x}::bigint, ${after.id}::uuid)` : sql``}
    order by changes.x, id
    limit ${limit}`);
  return res.rows.map((r) => ({ kind, x: r.x, id: r.id }));
}

const inOrder = <T extends { id: string }>(ids: string[], rows: T[]): T[] => {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => byId.get(id) ?? []);
};

/** Everything of the user that changed since the cursor. Decks first, then notes, then cards. */
export async function pull(
  db: Db,
  userId: string,
  rawCursor: string | undefined,
  limit: number,
): Promise<SyncPullResult> {
  const cursor = rawCursor === undefined ? null : decodeCursor(rawCursor);

  return db.transaction(
    async (tx) => {
      const now = await currentPosition(tx);
      if (cursor) {
        // Another database, or one that was rewound behind the cursor.
        const newest = BigInt(cursor.page?.hi ?? cursor.from ?? '0');
        if (cursor.db !== now.db || newest > BigInt(now.hi)) throw cursorExpired();
      }
      const from = cursor?.from ?? null;
      const { lo, hi } = cursor?.page ?? now;
      const at = cursor?.page?.at ?? null;

      const found: Position[] = [];
      for (let kind = at?.kind ?? DECK; kind <= CARD && found.length <= limit; kind++) {
        found.push(
          ...(await changedIds(tx, userId, kind, {
            from,
            hi,
            after: at?.kind === kind ? at : null,
            limit: limit + 1 - found.length, // one extra row tells whether there is another page
          })),
        );
      }
      const hasMore = found.length > limit;
      const page = found.slice(0, limit);
      const ids = (kind: number) => page.filter((p) => p.kind === kind).map((p) => p.id);
      const next: PullCursor = hasMore
        ? { v: 1, db: now.db, from, page: { lo, hi, at: page[page.length - 1]! } }
        : { v: 1, db: now.db, from: lo };

      const [deckIds, noteIds, cardIds] = [ids(DECK), ids(NOTE), ids(CARD)];
      const decks = deckIds.length
        ? inOrder(deckIds, await tx.select().from(deck).where(inArray(deck.id, deckIds)))
        : [];
      const notes = noteIds.length
        ? inOrder(noteIds, await tx.select().from(note).where(inArray(note.id, noteIds)))
        : [];
      const examples = noteIds.length
        ? await tx.select().from(noteExample).where(inArray(noteExample.noteId, noteIds))
        : [];
      const cards = cardIds.length
        ? inOrder(cardIds, await tx.select().from(card).where(inArray(card.id, cardIds)))
        : [];
      const assetIds = [
        ...new Set(
          [
            ...notes.filter((n) => !n.deletedAt).flatMap((n) => [n.imageAssetId, n.audioAssetId]),
            ...examples.map((e) => e.audioAssetId),
          ].filter((v): v is string => v !== null),
        ),
      ];
      const media = assetIds.length
        ? await tx.select().from(mediaAsset).where(inArray(mediaAsset.id, assetIds))
        : [];

      return {
        cursor: encodeCursor(next),
        hasMore,
        decks: decks.map((d) => ({
          id: d.id,
          name: d.name,
          description: d.description,
          reverseEnabled: d.reverseEnabled,
          updatedAt: d.updatedAt.toISOString(),
          deleted: d.deletedAt !== null,
        })),
        notes: notes.map((n) => ({
          ...toNoteDto(
            n,
            examples.filter((e) => e.noteId === n.id),
          ),
          deleted: n.deletedAt !== null,
        })),
        cards: cards.map((c) => ({
          ...memoryOf(c),
          id: c.id,
          noteId: c.noteId,
          direction: c.direction,
          suspended: c.suspended,
          isLeech: c.isLeech,
          cloze: c.cloze,
          variant: c.variant,
          version: c.version,
          updatedAt: c.updatedAt.toISOString(),
          deleted: c.deletedAt !== null,
        })),
        media: media.filter((m) => m.ownerId === null || m.ownerId === userId).map(toAssetDto),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/** Whether one of the user's own, undeleted notes uses this asset. */
export async function ownsAsset(db: Db, userId: string, assetId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: note.id })
    .from(note)
    .where(
      sql`${eq(note.ownerId, userId)} and ${note.deletedAt} is null and (
        ${note.audioAssetId} = ${assetId} or ${note.imageAssetId} = ${assetId}
        or exists (select 1 from note_example e where e.note_id = ${note.id} and e.audio_asset_id = ${assetId}))`,
    )
    .limit(1);
  return row !== undefined;
}
