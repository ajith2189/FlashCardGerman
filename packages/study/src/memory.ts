import { State } from 'ts-fsrs';
import type { CardMemory, CardState } from '@gvs/shared';

/** DB / DTO card state <-> ts-fsrs `State`. */
const TO_FSRS: Record<CardState, State> = {
  new: State.New,
  learning: State.Learning,
  review: State.Review,
  relearning: State.Relearning,
};
const FROM_FSRS: Record<number, CardState> = {
  [State.New]: 'new',
  [State.Learning]: 'learning',
  [State.Review]: 'review',
  [State.Relearning]: 'relearning',
};

export function toFsrsState(state: CardState): State {
  return TO_FSRS[state];
}

export function fromFsrsState(state: number): CardState {
  const s = FROM_FSRS[state];
  if (!s) throw new Error(`Unknown FSRS state ${state}`);
  return s;
}

/** The memory of a card that has never been studied. `due` is when it was created (or "now"). */
export function newMemory(due: Date): CardMemory {
  return {
    due: due.toISOString(),
    stability: 0,
    difficulty: 0,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    state: 'new',
    lastReview: null,
  };
}
