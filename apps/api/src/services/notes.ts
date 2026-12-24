import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  inputTypeOf,
  lemmaOf,
  normalizeLemma,
  normalizeTags,
  validateNoteForms,
} from '@gvs/shared';
import type {
  BulkAction,
  CreateNoteInput,
  DuplicateResult,
  Note,
  NoteList,
  NoteSearch,
  UpdateNoteInput,
} from '@gvs/shared';
import type { Db } from '../db/client.js';
import { card, deck, note, noteExample } from '../db/schema.js';
import { HttpError, notFound } from '../lib/errors.js';

type NoteRow = typeof note.$inferSelect;
type ExampleRow = typeof noteExample.$inferSelect;
type CardRow = typeof card.$inferSelect;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');

/** A Postgres text[] expression from JS strings (drizzle would expand a plain array into a row list). */
const textArray = (values: string[]) =>
  sql`array[${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )}]::text[]`;

export const toMemoryHook = (row: Pick<NoteRow, 'memoryHook' | 'memoryHookSource'>) =>
  row.memoryHook && row.memoryHookSource
    ? { text: row.memoryHook, source: row.memoryHookSource }
    : null;

/** `shared`: the note is shown to somebody else, so personal content is left out. */
export function toNoteDto(
  row: NoteRow,
  examples: ExampleRow[],
  cards?: CardRow[],
  { shared = false } = {},
): Note {
  return {
    id: row.id,
    deckId: row.deckId,
    inputType: row.inputType,
    originalInput: row.originalInput,
    german: row.german,
    english: row.english,
    wordType: row.wordType,
    article: row.article,
    plural: row.plural,
    infinitive: row.infinitive,
    grammar: row.grammar,
    usageNotes: row.usageNotes,
    memoryHook: shared ? null : toMemoryHook(row),
    cefrLevel: row.cefrLevel,
    cefrEstimated: row.cefrEstimated,
    category: row.category,
    tags: row.tags,
    fieldMeta: row.fieldMeta,
    sources: row.sources,
    imageAssetId: row.imageAssetId,
    audioAssetId: row.audioAssetId,
    examples: examples
      .sort((a, b) => a.position - b.position)
      .map((e) => ({
        id: e.id,
        german: e.german,
        english: e.english,
        source: e.source,
        sourceId: e.sourceId,
        author: e.author,
        licence: e.licence,
        audioAssetId: e.audioAssetId,
        position: e.position,
      })),
    ...(cards && {
      cards: cards.map((c) => ({
        id: c.id,
        direction: c.direction,
        state: c.state,
        due: c.due.toISOString(),
        suspended: c.suspended,
        isLeech: c.isLeech,
        cloze: c.cloze,
      })),
    }),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function createNoteService(db: Db) {
  async function ownedDeck(ownerId: string, deckId: string) {
    const [row] = await db
      .select()
      .from(deck)
      .where(and(eq(deck.id, deckId), eq(deck.ownerId, ownerId), isNull(deck.deletedAt)));
    if (!row) throw notFound('Deck');
    return row;
  }

  async function hydrate(rows: NoteRow[], includeProgress: boolean): Promise<Note[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const examples = await db.select().from(noteExample).where(inArray(noteExample.noteId, ids));
    const cards = includeProgress
      ? await db
          .select()
          .from(card)
          .where(and(inArray(card.noteId, ids), isNull(card.deletedAt)))
          .orderBy(asc(card.direction))
      : undefined;
    return rows.map((r) =>
      toNoteDto(
        r,
        examples.filter((e) => e.noteId === r.id),
        cards?.filter((c) => c.noteId === r.id),
        { shared: !includeProgress },
      ),
    );
  }

  const cardExists = (cond: SQL) =>
    sql`exists (select 1 from ${card} where ${card.noteId} = ${note.id} and ${card.deletedAt} is null and ${cond})`;

  function searchConditions(ownerId: string, s: NoteSearch): SQL[] {
    const conds: SQL[] = [eq(note.ownerId, ownerId), isNull(note.deletedAt)];
    if (s.deckId) conds.push(eq(note.deckId, s.deckId));
    if (s.q) {
      const like = `%${escapeLike(s.q)}%`;
      conds.push(
        or(
          ilike(note.german, like),
          ilike(note.english, like),
          ilike(note.infinitive, like),
          ilike(note.plural, like),
        )!,
      );
    }
    if (s.tag) conds.push(sql`${note.tags} @> ARRAY[${s.tag.toLocaleLowerCase('de')}]::text[]`);
    if (s.category) conds.push(eq(note.category, s.category));
    if (s.cefr) conds.push(eq(note.cefrLevel, s.cefr));
    if (s.wordType) conds.push(eq(note.wordType, s.wordType));
    switch (s.state) {
      case 'new':
        conds.push(cardExists(sql`${card.state} = 'new'`));
        break;
      case 'learning':
        conds.push(cardExists(sql`${card.state} in ('learning', 'relearning')`));
        break;
      case 'review':
        conds.push(cardExists(sql`${card.state} = 'review'`));
        break;
      case 'due':
        conds.push(
          cardExists(
            sql`${card.state} <> 'new' and ${card.due} <= now() and not ${card.suspended}`,
          ),
        );
        break;
      case 'suspended':
        conds.push(cardExists(sql`${card.suspended}`));
        break;
      case 'leech':
        conds.push(cardExists(sql`${card.isLeech}`));
        break;
    }
    switch (s.difficulty) {
      case 'unrated':
        conds.push(sql`not ${cardExists(sql`${card.state} <> 'new'`)}`);
        break;
      case 'easy':
        conds.push(cardExists(sql`${card.state} <> 'new' and ${card.difficulty} < 4`));
        break;
      case 'medium':
        conds.push(
          cardExists(
            sql`${card.state} <> 'new' and ${card.difficulty} >= 4 and ${card.difficulty} <= 7`,
          ),
        );
        break;
      case 'hard':
        conds.push(cardExists(sql`${card.state} <> 'new' and ${card.difficulty} > 7`));
        break;
    }
    return conds;
  }

  async function getRow(ownerId: string, id: string): Promise<NoteRow> {
    const [row] = await db
      .select()
      .from(note)
      .where(and(eq(note.id, id), eq(note.ownerId, ownerId), isNull(note.deletedAt)));
    if (!row) throw notFound('Note');
    return row;
  }

  return {
    ownedDeck,
    hydrate,

    async list(
      ownerId: string,
      search: NoteSearch,
      opts: { includeProgress?: boolean } = {},
    ): Promise<NoteList> {
      const where = and(...searchConditions(ownerId, search));
      const [{ total } = { total: 0 }] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(note)
        .where(where);
      const order =
        search.sort === 'alpha'
          ? [asc(sql`lower(${note.german})`), asc(note.id)]
          : [desc(note.updatedAt), asc(note.id)];
      const rows = await db
        .select()
        .from(note)
        .where(where)
        .orderBy(...order)
        .limit(search.pageSize)
        .offset((search.page - 1) * search.pageSize);
      return {
        items: await hydrate(rows, opts.includeProgress ?? true),
        total,
        page: search.page,
        pageSize: search.pageSize,
      };
    },

    async get(ownerId: string, id: string): Promise<Note> {
      const row = await getRow(ownerId, id);
      return (await hydrate([row], true))[0]!;
    },

    async create(ownerId: string, input: CreateNoteInput): Promise<Note> {
      const d = await ownedDeck(ownerId, input.deckId);
      const reverse = input.createReverse ?? d.reverseEnabled;
      const id = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(note)
          .values({
            ownerId,
            deckId: d.id,
            inputType: inputTypeOf(input.wordType),
            originalInput: input.originalInput ?? null,
            german: input.german,
            english: input.english,
            wordType: input.wordType,
            article: input.article ?? null,
            plural: input.plural ?? null,
            infinitive: input.infinitive ?? null,
            grammar: input.grammar,
            usageNotes: input.usageNotes ?? null,
            cefrLevel: input.cefrLevel ?? null,
            category: input.category ?? null,
            cefrEstimated: input.cefrEstimated ?? false,
            fieldMeta: input.fieldMeta ?? {},
            sources: input.sources ?? [],
            tags: input.tags,
            lemmaNormalised: lemmaOf(input),
          })
          .returning({ id: note.id });
        const noteId = row!.id;
        if (input.examples.length > 0) {
          await tx.insert(noteExample).values(
            input.examples.map((e, i) => ({
              noteId,
              german: e.german,
              english: e.english,
              source: e.source ?? ('user' as const),
              sourceId: e.sourceId ?? null,
              author: e.author ?? null,
              licence: e.licence ?? null,
              position: i,
            })),
          );
        }
        await tx
          .insert(card)
          .values([
            { noteId, ownerId, direction: 'en_to_de' as const },
            ...(reverse ? [{ noteId, ownerId, direction: 'de_to_en' as const }] : []),
          ]);
        return noteId;
      });
      return this.get(ownerId, id);
    },

    async update(ownerId: string, id: string, patch: UpdateNoteInput): Promise<Note> {
      const current = await getRow(ownerId, id);
      if (patch.version !== undefined && patch.version !== current.version) {
        const currentDto = (await hydrate([current], true))[0]!;
        throw new HttpError(
          409,
          'Conflict',
          'This note was changed elsewhere. Review the latest version and try again.',
          'about:blank',
          { current: currentDto },
        );
      }
      if (patch.deckId) await ownedDeck(ownerId, patch.deckId);

      const merged = {
        wordType: patch.wordType ?? current.wordType,
        article: patch.article === undefined ? current.article : patch.article,
        plural: patch.plural === undefined ? current.plural : patch.plural,
        infinitive: patch.infinitive === undefined ? current.infinitive : patch.infinitive,
      };
      z.object({
        wordType: z.string(),
        article: z.string().nullable(),
        plural: z.string().nullable(),
        infinitive: z.string().nullable(),
      })
        .superRefine((n, ctx) => validateNoteForms({ ...n, wordType: merged.wordType }, ctx))
        .parse(merged);

      const german = patch.german ?? current.german;
      await db.transaction(async (tx) => {
        await tx
          .update(note)
          .set({
            ...(patch.deckId && { deckId: patch.deckId }),
            german,
            ...(patch.english !== undefined && { english: patch.english }),
            wordType: merged.wordType,
            inputType: inputTypeOf(merged.wordType),
            article: merged.article,
            plural: merged.plural,
            infinitive: merged.infinitive,
            ...(patch.grammar !== undefined && { grammar: patch.grammar }),
            // An article the user changed is the user's statement, no longer the AI's or the dictionary's.
            ...(merged.article !== current.article && {
              fieldMeta: {
                ...current.fieldMeta,
                article: { source: 'user', confidence: 1, warnings: [], reference: null },
              },
            }),
            ...(patch.usageNotes !== undefined && { usageNotes: patch.usageNotes }),
            ...(patch.cefrLevel !== undefined && {
              cefrLevel: patch.cefrLevel,
              cefrEstimated: false,
            }),
            ...(patch.category !== undefined && { category: patch.category }),
            ...(patch.tags !== undefined && { tags: patch.tags }),
            lemmaNormalised: lemmaOf({
              german,
              infinitive: merged.infinitive,
              wordType: merged.wordType,
            }),
            version: sql`${note.version} + 1`,
          })
          .where(and(eq(note.id, id), eq(note.ownerId, ownerId)));
        if (patch.examples !== undefined) {
          // A recording belongs to exactly its sentence, so it survives as long as the sentence is unchanged.
          const audio = new Map(
            (
              await tx
                .delete(noteExample)
                .where(eq(noteExample.noteId, id))
                .returning({ german: noteExample.german, audioAssetId: noteExample.audioAssetId })
            ).map((e) => [e.german, e.audioAssetId]),
          );
          if (patch.examples.length > 0) {
            await tx.insert(noteExample).values(
              patch.examples.map((e, i) => ({
                noteId: id,
                german: e.german,
                english: e.english,
                source: e.source ?? ('user' as const),
                sourceId: e.sourceId ?? null,
                author: e.author ?? null,
                licence: e.licence ?? null,
                audioAssetId: audio.get(e.german) ?? null,
                position: i,
              })),
            );
          }
        }
      });
      return this.get(ownerId, id);
    },

    async remove(ownerId: string, id: string): Promise<void> {
      await getRow(ownerId, id);
      const now = new Date();
      await db.transaction(async (tx) => {
        await tx
          .update(card)
          .set({ deletedAt: now })
          .where(and(eq(card.noteId, id), eq(card.ownerId, ownerId), isNull(card.deletedAt)));
        await tx
          .update(note)
          .set({ deletedAt: now })
          .where(and(eq(note.id, id), eq(note.ownerId, ownerId)));
      });
    },

    /** Existing notes with the same lemma (article ignored), to warn before adding a duplicate. */
    async duplicates(ownerId: string, lemma: string): Promise<DuplicateResult> {
      const rows = await db
        .select({
          noteId: note.id,
          deckId: note.deckId,
          deckName: deck.name,
          german: note.german,
          english: note.english,
        })
        .from(note)
        .innerJoin(deck, eq(deck.id, note.deckId))
        .where(
          and(
            eq(note.ownerId, ownerId),
            isNull(note.deletedAt),
            isNull(deck.deletedAt),
            eq(note.lemmaNormalised, normalizeLemma(lemma)),
          ),
        );
      return { duplicates: rows };
    },

    /** Applies one bulk action to notes the user owns. Any unknown/foreign id fails the whole request. */
    async bulk(ownerId: string, action: BulkAction): Promise<{ affected: number }> {
      const ids = [...new Set(action.noteIds)];
      const owned = await db
        .select({ id: note.id })
        .from(note)
        .where(and(inArray(note.id, ids), eq(note.ownerId, ownerId), isNull(note.deletedAt)));
      if (owned.length !== ids.length) throw notFound('Some of the selected notes');
      const where = and(inArray(note.id, ids), eq(note.ownerId, ownerId));
      const bump = { version: sql`${note.version} + 1` };

      switch (action.action) {
        case 'move': {
          await ownedDeck(ownerId, action.deckId);
          await db
            .update(note)
            .set({ deckId: action.deckId, ...bump })
            .where(where);
          break;
        }
        case 'add_tags': {
          const add = normalizeTags(action.tags);
          await db
            .update(note)
            .set({
              tags: sql`array(select distinct t from unnest(${note.tags} || ${textArray(add)}) as t order by t)`,
              ...bump,
            })
            .where(where);
          break;
        }
        case 'remove_tags': {
          const remove = normalizeTags(action.tags);
          await db
            .update(note)
            .set({
              tags: sql`array(select t from unnest(${note.tags}) as t where t <> all(${textArray(remove)}))`,
              ...bump,
            })
            .where(where);
          break;
        }
        case 'suspend': {
          await db
            .update(card)
            .set({ suspended: action.suspended, version: sql`${card.version} + 1` })
            .where(
              and(inArray(card.noteId, ids), eq(card.ownerId, ownerId), isNull(card.deletedAt)),
            );
          break;
        }
        case 'delete': {
          const now = new Date();
          await db.transaction(async (tx) => {
            await tx
              .update(card)
              .set({ deletedAt: now })
              .where(
                and(inArray(card.noteId, ids), eq(card.ownerId, ownerId), isNull(card.deletedAt)),
              );
            await tx.update(note).set({ deletedAt: now }).where(where);
          });
          break;
        }
      }
      return { affected: ids.length };
    },

    /** Adds German → English cards to every note in the deck that lacks one (after enabling reverse cards). */
    async ensureReverseCards(ownerId: string, deckId: string): Promise<{ created: number }> {
      await ownedDeck(ownerId, deckId);
      const res = await db.execute(sql`
        insert into card (note_id, owner_id, direction)
        select n.id, n.owner_id, 'de_to_en'
        from note n
        where n.deck_id = ${deckId} and n.owner_id = ${ownerId} and n.deleted_at is null
          and not exists (
            select 1 from card c
            where c.note_id = n.id and c.direction = 'de_to_en' and c.variant = 0 and c.deleted_at is null
          )
        returning id`);
      return { created: res.rows.length };
    },
  };
}

export type NoteService = ReturnType<typeof createNoteService>;
