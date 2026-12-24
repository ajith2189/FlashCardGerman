/** Which items a practice round asks. Pure, with injected randomness. */

/** The answers one note got in one kind of exercise, newest first. */
export interface PracticeHistory {
  answers: boolean[];
  lastAt: Date;
}

const RECENT = 5;
const DAY = 86_400_000;

/**
 * Higher = asked sooner. Weak (wrong lately) counts most, then rarely practised, then long ago. A word that was never
 * asked sits between "known" and "wrong lately".
 */
export function priority(h: PracticeHistory | undefined, now: Date): number {
  if (!h || h.answers.length === 0) return 1;
  const recent = h.answers.slice(0, RECENT);
  // The newest answer weighs most: 1, 1/2, 1/3, ...
  let wrong = 0;
  let weight = 0;
  recent.forEach((ok, i) => {
    weight += 1 / (i + 1);
    if (!ok) wrong += 1 / (i + 1);
  });
  const rare = 0.5 / h.answers.length;
  const stale = Math.min((now.getTime() - h.lastAt.getTime()) / (30 * DAY), 1) * 0.3;
  return (wrong / weight) * 1.5 + rare + Math.max(stale, 0);
}

export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Share of a round that is drawn from all remaining items, so that rounds do not repeat themselves. */
const VARIETY = 0.25;

/** The weakest items plus a few random others, in random order. `score` is higher for items to ask sooner. */
export function pickRound<T>(
  items: readonly T[],
  score: (item: T) => number,
  limit: number,
  random: () => number = Math.random,
): T[] {
  if (items.length <= limit) return shuffle(items, random);
  const ranked = shuffle(items, random)
    .map((item) => ({ item, s: score(item) }))
    .sort((a, b) => b.s - a.s) // stable: equal scores stay shuffled
    .map((x) => x.item);
  const weak = limit - Math.floor(limit * VARIETY);
  const others = shuffle(ranked.slice(weak), random).slice(0, limit - weak);
  return shuffle([...ranked.slice(0, weak), ...others], random);
}
