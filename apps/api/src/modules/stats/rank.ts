/** The rule-based ranking: frequency x topic x level x gaps. Pure, deterministic, and explainable. */
import type { WordType } from '@gvs/shared';
import type { Category } from './topics.js';

export interface Profile {
  /** 1 (A1) to 6 (C2): the band most of the user's words come from. */
  band: number;
  /** Words the user has per topic, newest first. */
  topicWords: ReadonlyMap<Category, readonly string[]>;
  /** The user's decks that state a topic. */
  topicDecks: ReadonlyMap<Category, string>;
  /** Set when verbs are answered with Again clearly more often than other words. */
  verbTrouble: { again: number; reviews: number } | null;
}

export interface Candidate {
  lemma: string;
  key: string;
  wordType: WordType;
  category: Category;
  /** The category comes from the topic list, not just from the part of speech. */
  listed: boolean;
  /** Position in the frequency list; null when the word is not in it. */
  rank: number | null;
  band: number | null;
}

export interface Scored extends Candidate {
  score: number;
  reason: string;
}

/** A survival topic with fewer words than this is a gap that comes first. */
export const SURVIVAL_GAP = 5;
/** Ranks up to this are called "frequent" in a reason. */
export const FREQUENT_RANK = 3000;

function levelFit(band: number | null, userBand: number): number {
  if (band === null) return 0.5;
  const d = band - userBand;
  if (d === 0) return 1;
  if (d === 1) return 0.8;
  if (d < 0) return 0.7;
  return d === 2 ? 0.35 : 0.15;
}

const quote = (s: string) => `“${s}”`;

function explain(c: Candidate, p: Profile): string {
  const frequent = c.rank !== null && c.rank <= FREQUENT_RANK;
  const tail = frequent ? ` It is number ${c.rank} in the frequency list.` : '';
  if (c.wordType === 'verb' && p.verbTrouble) {
    const { again, reviews } = p.verbTrouble;
    return `In the last 90 days you answered Again on ${again} of ${reviews} verb reviews, so verbs come first.${tail}`;
  }
  const known = c.listed ? (p.topicWords.get(c.category) ?? []) : [];
  if (known.length > 0) {
    const names = known.slice(0, 2).map(quote).join(' and ');
    return `You have ${names} in your decks. ${quote(c.lemma)} belongs to the same topic, ${c.category}.${tail}`;
  }
  const deck = c.listed ? p.topicDecks.get(c.category) : undefined;
  if (deck) return `It fits the topic of your deck ${quote(deck)}.${tail}`;
  if (c.listed) return `You have no words from the topic ${c.category} yet.${tail}`;
  return `It is number ${c.rank} in the frequency list, and you do not have it yet.`;
}

export function scoreCandidate(c: Candidate, p: Profile): Scored {
  const frequency = c.rank === null ? 0.15 : Math.max(0.1, 1 - Math.log10(c.rank) / 5);
  const most = Math.max(1, ...[...p.topicWords.values()].map((w) => w.length));
  const own = p.topicWords.get(c.category)?.length ?? 0;
  const interest = c.listed
    ? Math.min(1, own / most + (p.topicDecks.has(c.category) ? 0.5 : 0))
    : 0;
  let score = levelFit(c.band, p.band) * (0.3 + frequency) * (1 + interest);
  if (c.listed && c.category === 'Survival in Germany' && own < SURVIVAL_GAP) score += 0.4;
  if (c.wordType === 'verb' && p.verbTrouble) score += 0.3;
  return { ...c, score, reason: explain(c, p) };
}

/** Best first; ties are broken by the lemma so the order never depends on the database. */
export function rankCandidates(candidates: readonly Candidate[], profile: Profile): Scored[] {
  return candidates
    .map((c) => scoreCandidate(c, profile))
    .sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
}

/** Keeps one topic from filling the whole list; skipped words follow at the end. */
export function diversify(ranked: readonly Scored[], perCategory: number): Scored[] {
  const used = new Map<Category, number>();
  const first: Scored[] = [];
  const rest: Scored[] = [];
  for (const c of ranked) {
    const n = used.get(c.category) ?? 0;
    used.set(c.category, n + 1);
    (n < perCategory ? first : rest).push(c);
  }
  return [...first, ...rest];
}
