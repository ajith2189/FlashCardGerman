import type { Rating, StudyCard } from '@gvs/shared';

export interface AnsweredCard {
  card: StudyCard;
  rating: Rating;
  clientReviewId: string;
}

export interface SessionState {
  queue: StudyCard[];
  answered: AnsweredCard[];
  revealed: boolean;
  /** Looking at the previous (already rated) card instead of the current one. */
  viewingPrevious: boolean;
  total: number;
}

export type SessionAction =
  | { type: 'reveal' }
  | { type: 'rate'; cardId: string; rating: Rating; clientReviewId: string }
  | { type: 'undo' }
  | { type: 'previous' }
  | { type: 'current' };

export function initSession(cards: StudyCard[]): SessionState {
  return {
    queue: cards,
    answered: [],
    revealed: false,
    viewingPrevious: false,
    total: cards.length,
  };
}

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  const current = state.queue[0];
  switch (action.type) {
    case 'reveal':
      return current && !state.viewingPrevious ? { ...state, revealed: true } : state;
    case 'rate':
      // One rating per card: a swipe and a button (or a double tap) can never both count.
      if (!current || state.viewingPrevious || !state.revealed || current.cardId !== action.cardId)
        return state;
      return {
        ...state,
        queue: state.queue.slice(1),
        answered: [
          ...state.answered,
          { card: current, rating: action.rating, clientReviewId: action.clientReviewId },
        ],
        revealed: false,
      };
    case 'undo': {
      const last = state.answered[state.answered.length - 1];
      if (!last) return state;
      return {
        ...state,
        queue: [last.card, ...state.queue],
        answered: state.answered.slice(0, -1),
        revealed: false,
        viewingPrevious: false,
      };
    }
    case 'previous':
      return state.answered.length > 0 ? { ...state, viewingPrevious: true } : state;
    case 'current':
      return { ...state, viewingPrevious: false };
  }
}

export function ratingCounts(answered: AnsweredCard[]): Record<Rating, number> {
  const counts: Record<Rating, number> = { again: 0, hard: 0, good: 0, easy: 0 };
  for (const a of answered) counts[a.rating] += 1;
  return counts;
}
