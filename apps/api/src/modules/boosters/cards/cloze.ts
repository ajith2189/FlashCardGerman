import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { cleanText, clozeReasonText, clozeSchema, findClozeGaps } from '@gvs/shared';
import type { CardSummary, ClozeOptions, CreateCloze, CreatedCloze } from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import { card, note, noteExample } from '../../../db/schema.js';
import { HttpError, notFound } from '../../../lib/errors.js';
import { dictionaryFormsOf, type Tx } from './dictionary.js';

type CardRow = typeof card.$inferSelect;

const toSummary = (c: CardRow): CardSummary => ({
  id: c.id,
  direction: c.direction,
  state: c.state,
  due: c.due.toISOString(),
  suspended: c.suspended,
  isLeech: c.isLeech,
  cloze: c.cloze,
});

export const ownNote = (userId: string, noteId: string) =>
  and(eq(note.id, noteId), eq(note.ownerId, userId), isNull(note.deletedAt));

const clozeCards = (db: Db | Tx, noteId: string) =>
  db
    .select()
    .from(card)
    .where(and(eq(card.noteId, noteId), eq(card.direction, 'cloze'), isNull(card.deletedAt)));

/** Gap cards: made from an example sentence of a note, which is stored on the card as a snapshot. */
export function createClozeService(db: Db) {
  return {
    async options(userId: string, noteId: string): Promise<ClozeOptions> {
      const [n] = await db.select().from(note).where(ownNote(userId, noteId));
      if (!n) throw notFound('Note');
      const examples = await db
        .select()
        .from(noteExample)
        .where(eq(noteExample.noteId, noteId))
        .orderBy(asc(noteExample.position));
      const cards = await clozeCards(db, noteId);
      const dictionary = await dictionaryFormsOf(db, n);
      return {
        options: examples.map((e) => {
          const german = cleanText(e.german);
          const found = findClozeGaps(german, n, dictionary);
          return {
            exampleId: e.id,
            german,
            english: e.english,
            gaps: 'gaps' in found ? found.gaps : null,
            reason: 'reason' in found ? found.reason : null,
            cardId: cards.find((c) => c.cloze?.text === german)?.id ?? null,
          };
        }),
      };
    },

    async create(userId: string, { noteId, exampleId }: CreateCloze): Promise<CreatedCloze> {
      return db.transaction(async (tx) => {
        // The lock makes requests for one note wait for each other: same sentence, one card; no variant twice.
        const [n] = await tx.select().from(note).where(ownNote(userId, noteId)).for('update');
        if (!n) throw notFound('Note');
        const [example] = await tx
          .select()
          .from(noteExample)
          .where(and(eq(noteExample.id, exampleId), eq(noteExample.noteId, noteId)));
        if (!example) throw notFound('Example');

        const text = cleanText(example.german);
        const cards = await clozeCards(tx, noteId);
        const existing = cards.find((c) => c.cloze?.text === text);
        if (existing) return { created: false, card: toSummary(existing) };

        const found = findClozeGaps(text, n, await dictionaryFormsOf(tx, n));
        if ('reason' in found)
          throw new HttpError(
            422,
            'No gap possible',
            clozeReasonText[found.reason],
            'about:blank',
            { reason: found.reason },
          );
        const used = new Set(cards.map((c) => c.variant));
        let variant = 0;
        while (used.has(variant)) variant += 1;
        const [row] = await tx
          .insert(card)
          .values({
            noteId,
            ownerId: userId,
            direction: 'cloze',
            variant,
            cloze: clozeSchema.parse({
              text,
              english: example.english,
              gaps: found.gaps,
              source: example.source,
              sourceId: example.sourceId,
              author: example.author,
              licence: example.licence,
            }),
          })
          .returning();
        return { created: true, card: toSummary(row!) };
      });
    },

    /** Deleted softly, so that offline devices learn about it. Other kinds of cards are not touched. */
    async remove(userId: string, cardId: string): Promise<void> {
      const rows = await db
        .update(card)
        .set({ deletedAt: new Date(), version: sql`${card.version} + 1` })
        .where(
          and(
            eq(card.id, cardId),
            eq(card.ownerId, userId),
            eq(card.direction, 'cloze'),
            isNull(card.deletedAt),
          ),
        )
        .returning({ id: card.id });
      if (rows.length === 0) throw notFound('Gap card');
    },
  };
}
