import type { CardMemory } from '@gvs/shared';

/** A card is leech once its lapse count reaches the threshold (default 8, user setting `leechThreshold`). */
export function isLeech(lapses: number, threshold = 8): boolean {
  return lapses >= threshold;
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
 * Greedy and stable: keeps the input order, but when the next card shares the note of the previous one it takes
 * the first later card of another note instead (siblings are only forced together when nothing else is left).
 */
export function spreadSiblings<T extends { noteId: string }>(cards: readonly T[]): T[] {
  const rest = [...cards];
  const out: T[] = [];
  while (rest.length > 0) {
    const prev = out[out.length - 1];
    let idx = 0;
    if (prev && rest[0]!.noteId === prev.noteId) {
      const other = rest.findIndex((c) => c.noteId !== prev.noteId);
      if (other !== -1) idx = other;
    }
    out.push(rest.splice(idx, 1)[0]!);
  }
  return out;
}
