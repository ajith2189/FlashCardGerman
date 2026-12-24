/**
 * Article trainer. Only nouns whose article is certain enough to call another answer wrong are asked: the article comes
 * from the dictionary or from the user, and the dictionary does not contradict it.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { ARTICLES, cleanText, stripArticle } from '@gvs/shared';
import type {
  ArticleQuiz,
  ArticleQuizItem,
  GenderMastery,
  LeftOutReason,
  PracticeQuery,
} from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import { deck, dictionaryEntry, mediaAsset, note } from '../../../db/schema.js';
import { loadHistory, requireOwnDeck } from './history.js';
import { pickRound, priority } from './select.js';

type Article = (typeof ARTICLES)[number];

export interface NounRow {
  id: string;
  german: string;
  english: string;
  article: Article | null;
  lemma: string;
  fieldMeta: Record<string, unknown>;
  imageAssetId: string | null;
  audioAssetId: string | null;
}

/** A dictionary entry of a noun; `article` is null when the entry names several genders or none. */
export interface DictionaryNoun {
  lemma: string;
  article: Article | null;
  english: string[];
}

/** Minimum number of answers before a share is shown. */
export const MIN_OVERALL = 20;
export const MIN_PER_ARTICLE = 10;
const LEFT_OUT_SHOWN = 10;

const ARTICLE_WORD = /(^|[^\p{L}])(der|die|das)(?![\p{L}])/iu;

/** Single meanings of an English field: "sea; ocean (large)" → {sea, ocean}. */
export function meanings(english: string): Set<string> {
  return new Set(
    english
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .split(/[;,/]| or /)
      .map((m) =>
        m
          .replace(/[^\p{L}\p{N}' -]/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .replace(/^(a|an|the) /, ''),
      )
      .filter(Boolean),
  );
}

const overlap = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));

/** Removes bracketed notes that name the article ("lake (der)"). "die" outside brackets is an English word. */
export function withoutArticleHints(english: string): string {
  const out = cleanText(
    english.replace(/\([^)]*\)|\[[^\]]*\]/g, (part) =>
      ARTICLE_WORD.test(part) || /^[([]\s*[mfn]\.?\s*[)\]]$/i.test(part) ? ' ' : part,
    ),
  );
  return out || english;
}

/** Null: the article may be asked. */
export function leftOutReason(
  n: Pick<NounRow, 'german' | 'article' | 'fieldMeta'>,
  entries: readonly DictionaryNoun[],
): LeftOutReason | null {
  if (!n.article) return 'no-article';
  const word = stripArticle(n.german);
  const exact = entries.filter((e) => e.lemma === word);
  if (exact.some((e) => e.article === n.article)) return null;
  if (exact.some((e) => e.article === null)) return 'several-articles';
  if (exact.length > 0) return 'dictionary-disagrees';
  const source = (n.fieldMeta.article as { source?: unknown } | undefined)?.source;
  return source === 'ai' ? 'ai-only' : null;
}

/** The question for one noun, given the user's other nouns and the dictionary entries with the same spelling. */
export function toQuizItem(
  n: NounRow & { article: Article },
  sameSpelling: readonly NounRow[],
  entries: readonly DictionaryNoun[],
): Omit<ArticleQuizItem, 'imageUrl' | 'imageAttribution'> {
  const word = stripArticle(n.german);
  const own = meanings(n.english);
  const accepted = new Set<Article>([n.article]);
  const homonyms = new Map<Article, string>();
  const others = [
    ...sameSpelling.map((o) => ({
      lemma: stripArticle(o.german),
      article: o.article,
      text: o.english,
      set: meanings(o.english),
    })),
    ...entries.map((e) => ({
      lemma: e.lemma,
      article: e.article,
      text: e.english.slice(0, 2).join('; '),
      set: meanings(e.english.join('; ')),
    })),
  ].filter((o) => o.lemma === word && o.article !== null && o.article !== n.article);
  for (const o of others) if (overlap(own, o.set)) accepted.add(o.article!);
  for (const o of others)
    if (!accepted.has(o.article!) && o.text && !homonyms.has(o.article!))
      homonyms.set(o.article!, o.text);
  return {
    noteId: n.id,
    german: word,
    english: withoutArticleHints(n.english),
    article: n.article,
    accepted: [...accepted],
    homonyms: [...homonyms].map(([article, english]) => ({ article, english })),
    audioAssetId: n.audioAssetId,
  };
}

const groupBy = <T>(rows: readonly T[], key: (row: T) => string) => {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
};

export function createArticleService(db: Db) {
  async function nounsOf(userId: string): Promise<(NounRow & { deckId: string })[]> {
    return db
      .select({
        id: note.id,
        deckId: note.deckId,
        german: note.german,
        english: note.english,
        article: note.article,
        lemma: note.lemmaNormalised,
        fieldMeta: note.fieldMeta,
        imageAssetId: note.imageAssetId,
        audioAssetId: note.audioAssetId,
      })
      .from(note)
      .innerJoin(deck, eq(deck.id, note.deckId))
      .where(
        and(
          eq(note.ownerId, userId),
          eq(note.wordType, 'noun'),
          isNull(note.deletedAt),
          isNull(deck.deletedAt),
        ),
      );
  }

  /** Dictionary nouns with the spelling of any of the user's nouns. */
  async function dictionaryNouns(userId: string) {
    const rows = await db
      .select({
        lemma: dictionaryEntry.lemma,
        key: dictionaryEntry.lemmaNormalised,
        article: dictionaryEntry.article,
        senses: dictionaryEntry.senses,
        source: dictionaryEntry.source,
      })
      .from(dictionaryEntry)
      .where(
        and(
          eq(dictionaryEntry.pos, 'noun'),
          inArray(
            dictionaryEntry.lemmaNormalised,
            db
              .select({ lemma: note.lemmaNormalised })
              .from(note)
              .where(
                and(eq(note.ownerId, userId), eq(note.wordType, 'noun'), isNull(note.deletedAt)),
              ),
          ),
        ),
      );
    return groupBy(
      rows.map((r) => ({
        lemma: r.lemma,
        key: r.key,
        article: r.article,
        english: (r.senses as { glosses?: string[]; translations?: string[] }[]).flatMap((s) =>
          r.source === 'de-wiktionary' ? (s.translations ?? []) : (s.glosses ?? []).slice(0, 1),
        ),
      })),
      (r) => r.key,
    );
  }

  return {
    async quiz(
      userId: string,
      query: PracticeQuery,
      random: () => number = Math.random,
      now = new Date(),
    ): Promise<ArticleQuiz> {
      await requireOwnDeck(db, userId, query.deckId);
      const [all, dictionary, history] = await Promise.all([
        nounsOf(userId),
        dictionaryNouns(userId),
        loadHistory(db, userId, ['article-quiz']),
      ]);
      const bySpelling = groupBy(all, (n) => n.lemma);
      const askable: (NounRow & { article: Article })[] = [];
      const leftOut: ArticleQuiz['leftOut']['items'] = [];
      const seen = new Set<string>();
      for (const n of all) {
        if (query.deckId && n.deckId !== query.deckId) continue;
        const word = stripArticle(n.german);
        const reason = leftOutReason(n, dictionary.get(n.lemma) ?? []);
        if (reason) {
          leftOut.push({ noteId: n.id, german: word, reason });
          continue;
        }
        if (ARTICLE_WORD.test(word)) continue; // the text itself would give the answer away
        // The same word in two decks is one question.
        const key = JSON.stringify([word, n.article, n.english.toLowerCase()]);
        if (seen.has(key)) continue;
        seen.add(key);
        askable.push(n as NounRow & { article: Article });
      }
      const round = pickRound(
        askable,
        (n) => priority(history.get(n.id), now),
        query.limit,
        random,
      );
      const imageIds = round.flatMap((n) => (n.imageAssetId ? [n.imageAssetId] : []));
      const images = new Map(
        (imageIds.length === 0
          ? []
          : await db
              .select({
                id: mediaAsset.id,
                url: mediaAsset.originalUrl,
                attribution: mediaAsset.attribution,
                author: mediaAsset.author,
                licence: mediaAsset.licence,
              })
              .from(mediaAsset)
              .where(and(inArray(mediaAsset.id, imageIds), eq(mediaAsset.type, 'image')))
        ).map((i) => [i.id, i] as const),
      );
      return {
        items: round.map((n) => {
          const image = n.imageAssetId ? images.get(n.imageAssetId) : undefined;
          return {
            ...toQuizItem(n, bySpelling.get(n.lemma) ?? [], dictionary.get(n.lemma) ?? []),
            imageUrl: image?.url ?? null,
            imageAttribution: image?.url
              ? (image.attribution ?? [image.author, image.licence].filter(Boolean).join(', '))
              : null,
          };
        }),
        available: askable.length,
        leftOut: { count: leftOut.length, items: leftOut.slice(0, LEFT_OUT_SHOWN) },
      };
    },

    /** From the recorded answers of the article trainer only; the FSRS review log plays no part. */
    async mastery(userId: string): Promise<GenderMastery> {
      const history = await loadHistory(db, userId, ['article-quiz']);
      const ids = [...history.keys()];
      // Deleted words stay in the figures (the answers were given) but are not listed.
      const notes = ids.length
        ? await db
            .select({
              id: note.id,
              german: note.german,
              english: note.english,
              article: note.article,
              listed: sql<boolean>`${note.deletedAt} is null and ${deck.deletedAt} is null`,
            })
            .from(note)
            .innerJoin(deck, eq(deck.id, note.deckId))
            .where(and(inArray(note.id, ids), eq(note.ownerId, userId)))
        : [];
      const tally = new Map(ARTICLES.map((a) => [a, { answers: 0, correct: 0 }]));
      const wrongWords: GenderMastery['oftenWrong'] = [];
      for (const n of notes) {
        const t = n.article && tally.get(n.article);
        if (!n.article || !t) continue;
        const { answers } = history.get(n.id)!;
        const correct = answers.filter(Boolean).length;
        t.answers += answers.length;
        t.correct += correct;
        const wrong = answers.length - correct;
        // Three right answers in a row: not a problem word any more.
        const learned = answers.length >= 3 && answers.slice(0, 3).every(Boolean);
        if (n.listed && wrong > 0 && !learned)
          wrongWords.push({
            noteId: n.id,
            german: stripArticle(n.german),
            english: n.english,
            article: n.article,
            wrong,
            answers: answers.length,
          });
      }
      const figures = (t: { answers: number; correct: number }, min: number) => ({
        ...t,
        accuracy: t.answers >= min ? t.correct / t.answers : null,
      });
      const all = [...tally.values()];
      return {
        minimum: { overall: MIN_OVERALL, perArticle: MIN_PER_ARTICLE },
        overall: figures(
          {
            answers: all.reduce((s, t) => s + t.answers, 0),
            correct: all.reduce((s, t) => s + t.correct, 0),
          },
          MIN_OVERALL,
        ),
        articles: ARTICLES.map((article) => ({
          article,
          ...figures(tally.get(article)!, MIN_PER_ARTICLE),
        })),
        oftenWrong: wrongWords
          .sort((a, b) => b.wrong - a.wrong || a.answers - b.answers)
          .slice(0, 10),
      };
    },
  };
}
