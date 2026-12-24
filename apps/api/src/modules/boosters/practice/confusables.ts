/** Words the user mixes up, or is likely to: from recorded answers, similar spellings and a short list of false friends. */
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { cleanText, normalizeLemma } from '@gvs/shared';
import type {
  Article,
  ConfusablePair,
  ConfusableReason,
  Confusables,
  ConfusableWord,
  SaveConfusable,
  SavedConfusable,
} from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import {
  boosterResult,
  card,
  confusablePair,
  deck,
  note,
  noteExample,
} from '../../../db/schema.js';
import { notFound } from '../../../lib/errors.js';
import { FALSE_FRIENDS } from './false-friends.js';
import { similarPairs } from './similar.js';

export interface WordRow {
  id: string;
  german: string;
  english: string;
  article: Article | null;
  wordType: ConfusableWord['wordType'];
  infinitive: string | null;
  lapses: number;
}

/** Wrong answers that were typed for one note, grouped by text. */
export interface WrongAnswer {
  noteId: string;
  answer: string;
  times: number;
  lastAt: Date;
}

export interface DetectedPair {
  a: WordRow;
  b: WordRow;
  reasons: ConfusableReason[];
  score: number;
}

const MAX_ANSWERS = 2000;
const MAX_DISMISSED = 100;
const EXAMPLES_SHOWN = 2;

const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);
const foldAscii = (s: string) =>
  s.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
const withoutMarks = (s: string) => s.replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '');
const trimPunctuation = (s: string) => s.replace(/^[\s"'„“”«».,;:!?…]+|[\s"'„“”«».,;:!?…]+$/g, '');

/**
 * The same word saved twice (two decks) is one word here. Its smallest note id stands for it, so that a decision about
 * a pair stays with the pair.
 */
export function mergeDuplicates(rows: readonly WordRow[]) {
  const groups = new Map<string, WordRow>();
  const idOf = new Map<string, string>();
  for (const row of [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const key = JSON.stringify([normalizeLemma(row.german), row.article, row.wordType]);
    const first = groups.get(key);
    if (first) first.lapses += row.lapses;
    else groups.set(key, { ...row });
    idOf.set(row.id, first?.id ?? row.id);
  }
  return { words: [...groups.values()], idOf };
}

/** Pure detection over the user's words, best pairs first. `idOf` maps every note to the one that stands for it. */
export function detectPairs(
  words: readonly WordRow[],
  idOf: ReadonlyMap<string, string>,
  answers: readonly WrongAnswer[],
): DetectedPair[] {
  const byId = new Map(words.map((w) => [w.id, w]));
  const spelling = new Map(words.map((w) => [w.id, normalizeLemma(w.german)]));
  const byText = new Map<string, WordRow[]>();
  const index = (text: string, w: WordRow) => {
    const key = trimPunctuation(text);
    const list = byText.get(key);
    if (!list) byText.set(key, [w]);
    else if (!list.includes(w)) list.push(w);
  };
  for (const w of words) {
    index(spelling.get(w.id)!, w);
    if (w.infinitive) index(normalizeLemma(w.infinitive), w);
  }
  // "schoen" typed for "schön" means the same word; an exact spelling always wins.
  const byAscii = new Map<string, WordRow[]>();
  for (const [text, list] of byText) byAscii.set(foldAscii(text), list);

  const pairs = new Map<string, DetectedPair>();
  const add = (x: WordRow, y: WordRow, reason: ConfusableReason, score: number) => {
    const key = pairKey(x.id, y.id);
    const found = pairs.get(key);
    if (found) {
      found.reasons.push(reason);
      found.score += score;
      return;
    }
    const [a, b] = x.id < y.id ? [x, y] : [y, x];
    // Words that are forgotten often come first within each kind.
    const lapses = Math.min(a.lapses + b.lapses, 10) * 0.1;
    pairs.set(key, { a, b, reasons: [reason], score: score + lapses });
  };

  // (a) What was really mixed up.
  const mixed = new Map<string, { asked: WordRow; given: WordRow; times: number; lastAt: Date }>();
  for (const r of answers) {
    const asked = byId.get(idOf.get(r.noteId) ?? '');
    if (!asked) continue;
    const typed = trimPunctuation(cleanText(r.answer)).toLocaleLowerCase('de');
    const article = /^(der|die|das) /.exec(typed)?.[1];
    const lemma = normalizeLemma(typed);
    const candidates = byText.get(lemma) ?? byAscii.get(lemma) ?? [];
    const others = candidates.filter((w) => w.id !== asked.id);
    // The right word, perhaps with a wrong article: only another word if that one has exactly this article.
    const given = candidates.includes(asked)
      ? others.find(
          (w) => article !== undefined && w.article === article && w.article !== asked.article,
        )
      : (others.find((w) => w.article === (article ?? null)) ?? others[0]);
    if (!given) continue;
    const key = `${asked.id}>${given.id}`;
    const m = mixed.get(key);
    if (!m) mixed.set(key, { asked, given, times: r.times, lastAt: r.lastAt });
    else {
      m.times += r.times;
      if (r.lastAt > m.lastAt) m.lastAt = r.lastAt;
    }
  }
  for (const m of mixed.values())
    add(
      m.asked,
      m.given,
      {
        type: 'mixed-up',
        askedNoteId: m.asked.id,
        answeredNoteId: m.given.id,
        times: m.times,
        lastAt: m.lastAt.toISOString(),
      },
      10 + Math.min(m.times, 20),
    );

  // (b) The same spelling with two articles, then similar spellings (single words only).
  const single = words
    .filter((w) => w.wordType !== 'sentence' && w.wordType !== 'phrase')
    .filter((w) => /^\p{L}[\p{L}-]*$/u.test(spelling.get(w.id)!))
    .sort((a, b) => b.lapses - a.lapses || (a.id < b.id ? -1 : 1));
  const bySpelling = new Map<string, WordRow[]>();
  for (const w of single) {
    const list = bySpelling.get(spelling.get(w.id)!) ?? [];
    for (const other of list)
      if (w.article && other.article && w.article !== other.article)
        add(w, other, { type: 'two-articles' }, 3);
    list.push(w);
    bySpelling.set(spelling.get(w.id)!, list);
  }
  const spellings = [...bySpelling.keys()];
  for (const { a, b, distance } of similarPairs(spellings)) {
    const [x, y] = [spellings[a]!, spellings[b]!];
    for (const v of bySpelling.get(x)!)
      for (const w of bySpelling.get(y)!)
        add(
          v,
          w,
          { type: 'similar', distance },
          1 -
            distance / Math.max(x.length, y.length) +
            (withoutMarks(x) === withoutMarks(y) ? 0.5 : 0) + // schon / schön
            (v.wordType === w.wordType ? 0.3 : 0) +
            (x[0] === y[0] ? 0.3 : 0),
        );
  }

  // (c) False friends.
  for (const [german, english, meant] of FALSE_FRIENDS)
    for (const v of byText.get(german) ?? [])
      for (const w of byText.get(meant) ?? [])
        if (v.id !== w.id) add(v, w, { type: 'false-friend', noteId: v.id, english }, 4);

  return [...pairs.values()].sort((x, y) => y.score - x.score || (x.a.id < y.a.id ? -1 : 1));
}

export function createConfusableService(db: Db) {
  const live = (userId: string) =>
    and(eq(note.ownerId, userId), isNull(note.deletedAt), isNull(deck.deletedAt));

  async function wordsOf(userId: string): Promise<WordRow[]> {
    const lapses = db
      .select({
        noteId: card.noteId,
        lapses: sql<number>`sum(${card.lapses})::int`.as('note_lapses'),
      })
      .from(card)
      .where(and(eq(card.ownerId, userId), isNull(card.deletedAt)))
      .groupBy(card.noteId)
      .as('note_lapses_by_note');
    return db
      .select({
        id: note.id,
        german: note.german,
        english: note.english,
        article: note.article,
        wordType: note.wordType,
        infinitive: note.infinitive,
        lapses: sql<number>`coalesce(${lapses.lapses}, 0)`,
      })
      .from(note)
      .innerJoin(deck, eq(deck.id, note.deckId))
      .leftJoin(lapses, eq(lapses.noteId, note.id))
      .where(live(userId));
  }

  async function wrongAnswers(userId: string): Promise<WrongAnswer[]> {
    const answer = sql<string>`${boosterResult.payload}->>'answer'`;
    const last = sql<Date>`max(${boosterResult.answeredAt})`.mapWith(boosterResult.answeredAt);
    const rows = await db
      .select({
        noteId: boosterResult.noteId,
        answer,
        times: sql<number>`count(*)::int`,
        lastAt: last,
      })
      .from(boosterResult)
      .where(
        and(
          eq(boosterResult.userId, userId),
          // Not the article trainer (its answers are articles) and not the exercise on this very page.
          inArray(boosterResult.kind, ['typing', 'listening']),
          eq(boosterResult.correct, false),
          isNotNull(boosterResult.noteId),
          sql`${answer} <> ''`,
        ),
      )
      .groupBy(boosterResult.noteId, answer)
      .orderBy(desc(last))
      .limit(MAX_ANSWERS);
    return rows.map((r) => ({ ...r, noteId: r.noteId! }));
  }

  return {
    async list(userId: string, limit: number): Promise<Confusables> {
      const [rows, answers, saved] = await Promise.all([
        wordsOf(userId),
        wrongAnswers(userId),
        db
          .select()
          .from(confusablePair)
          .where(eq(confusablePair.userId, userId))
          .orderBy(desc(confusablePair.updatedAt)),
      ]);
      const { words, idOf } = mergeDuplicates(rows);
      const byId = new Map(words.map((w) => [w.id, w]));
      const detected = detectPairs(words, idOf, answers);
      const found = new Map(detected.map((p) => [pairKey(p.a.id, p.b.id), p]));

      const dismissed: DetectedPair[] = [];
      const notes = new Map<string, string>();
      const hidden = new Set<string>();
      const extra: DetectedPair[] = [];
      for (const s of saved) {
        // A saved pair may name a copy of the word; both stand for the same pair.
        const a = byId.get(idOf.get(s.noteAId) ?? '');
        const b = byId.get(idOf.get(s.noteBId) ?? '');
        if (!a || !b || a === b) continue;
        const key = pairKey(a.id, b.id);
        if (notes.has(key) || hidden.has(key)) continue;
        if (s.contrastNote) notes.set(key, s.contrastNote);
        const [x, y] = a.id < b.id ? [a, b] : [b, a];
        const pair = found.get(key) ?? { a: x, b: y, reasons: [{ type: 'saved' }], score: 2 };
        if (s.dismissed) {
          hidden.add(key);
          dismissed.push(pair);
        } else if (s.contrastNote && !found.has(key)) extra.push(pair);
      }
      const open = [...detected, ...extra]
        .filter((p) => !hidden.has(pairKey(p.a.id, p.b.id)))
        .sort((x, y) => y.score - x.score);
      const shown = open.slice(0, limit);
      const away = dismissed.slice(0, MAX_DISMISSED);

      const ids = [...new Set([...shown, ...away].flatMap((p) => [p.a.id, p.b.id]))];
      const examples = ids.length
        ? await db
            .select()
            .from(noteExample)
            .where(inArray(noteExample.noteId, ids))
            .orderBy(noteExample.position)
        : [];
      const examplesOf = new Map<string, ConfusableWord['examples']>();
      for (const e of examples) {
        const list = examplesOf.get(e.noteId) ?? [];
        if (list.length < EXAMPLES_SHOWN)
          list.push({
            german: e.german,
            english: e.english,
            author: e.author,
            licence: e.licence,
          });
        examplesOf.set(e.noteId, list);
      }
      const wordDto = (w: WordRow): ConfusableWord => ({
        noteId: w.id,
        german: w.german,
        english: w.english,
        article: w.article,
        wordType: w.wordType,
        lapses: w.lapses,
        examples: examplesOf.get(w.id) ?? [],
      });
      const dto = (p: DetectedPair): ConfusablePair => ({
        a: wordDto(p.a),
        b: wordDto(p.b),
        reasons: p.reasons,
        contrastNote: notes.get(pairKey(p.a.id, p.b.id)) ?? null,
      });
      return { pairs: shown.map(dto), total: open.length, dismissed: away.map(dto) };
    },

    async save(userId: string, input: SaveConfusable): Promise<SavedConfusable> {
      const [x, y] = [input.noteAId.toLowerCase(), input.noteBId.toLowerCase()];
      const [noteAId, noteBId] = x < y ? [x, y] : [y, x];
      const owned = await db
        .select({ id: note.id })
        .from(note)
        .innerJoin(deck, eq(deck.id, note.deckId))
        .where(and(or(eq(note.id, noteAId), eq(note.id, noteBId)), live(userId)));
      if (owned.length !== 2) throw notFound('Note');
      const { contrastNote, dismissed } = input;
      if (!contrastNote && !dismissed) {
        // Nothing decided any more: a pair without a decision has no row.
        await db
          .delete(confusablePair)
          .where(
            and(
              eq(confusablePair.userId, userId),
              eq(confusablePair.noteAId, noteAId),
              eq(confusablePair.noteBId, noteBId),
            ),
          );
      } else {
        await db
          .insert(confusablePair)
          .values({ userId, noteAId, noteBId, contrastNote, dismissed })
          .onConflictDoUpdate({
            target: [confusablePair.userId, confusablePair.noteAId, confusablePair.noteBId],
            set: { contrastNote, dismissed, updatedAt: new Date() },
          });
      }
      return { noteAId, noteBId, contrastNote, dismissed };
    },
  };
}
