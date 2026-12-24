import type { CardMemory } from '@gvs/shared';

/** A card is leech once its lapse count reaches the threshold (default 8, user setting `leechThreshold`). */
export function isLeech(lapses: number, threshold = 8): boolean {
  return lapses >= threshold;
}

/** Stability (days) from which a card counts as learned; the same border as "mature" in the statistics. */
export const RECOVERED_STABILITY_DAYS = 21;

/**
 * The leech flag after an answer. It stays while the card is weak, even if the threshold is raised, and goes once the
 * card has recovered. Forgetting the card again brings it back.
 */
export function leechAfter(
  was: boolean,
  memory: Pick<CardMemory, 'state' | 'stability' | 'lapses'>,
  threshold?: number,
): boolean {
  if (memory.state === 'review' && memory.stability >= RECOVERED_STABILITY_DAYS) return false;
  return was || isLeech(memory.lapses, threshold);
}

/** Suspended and soft-deleted cards are never offered (reviews of suspended cards are still accepted, ADR-011). */
export function isStudyable(card: { suspended: boolean; deletedAt?: Date | null }): boolean {
  return !card.suspended && !card.deletedAt;
}

export function isLearningState(state: CardMemory['state']): boolean {
  return state === 'learning' || state === 'relearning';
}

/**
 * Orders cards of a queue so that siblings (cards of the same note) are not adjacent when avoidable.
 * Keeps the input order as far as possible: each step takes the first card that is not a sibling of the previous
 * one AND still leaves an arrangement without adjacent siblings (so siblings are not pushed to the tail).
 * When no such arrangement exists at all, the remaining siblings stay in input order.
 */
export function spreadSiblings<T extends { noteId: string }>(cards: readonly T[]): T[] {
  const rest = [...cards];
  const counts = new Map<string, number>();
  for (const c of rest) counts.set(c.noteId, (counts.get(c.noteId) ?? 0) + 1);

  // After placing a card of note `last`, can the `total` remaining cards still be arranged without adjacency?
  const feasible = (total: number, last: string | undefined): boolean => {
    for (const [note, n] of counts) {
      const max = note === last ? Math.floor(total / 2) : Math.ceil(total / 2);
      if (n > max) return false;
    }
    return true;
  };

  const out: T[] = [];
  while (rest.length > 0) {
    const prev = out[out.length - 1]?.noteId;
    let idx = -1;
    let firstFree = -1;
    for (let i = 0; i < rest.length; i++) {
      const id = rest[i]!.noteId;
      if (id === prev) continue;
      if (firstFree === -1) firstFree = i;
      counts.set(id, counts.get(id)! - 1);
      const ok = feasible(rest.length - 1, id);
      counts.set(id, counts.get(id)! + 1);
      if (ok) {
        idx = i;
        break;
      }
    }
    if (idx === -1) idx = firstFree !== -1 ? firstFree : 0;
    const [picked] = rest.splice(idx, 1);
    counts.set(picked!.noteId, counts.get(picked!.noteId)! - 1);
    out.push(picked!);
  }
  return out;
}
