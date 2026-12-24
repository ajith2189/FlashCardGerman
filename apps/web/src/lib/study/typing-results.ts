import type { BoosterResult } from '@gvs/shared';
import { api } from '../api';
import { uuidv7 } from './uuidv7';

/**
 * Records a typed answer for the practice statistics. Fire and forget: without a connection it is dropped, because
 * nothing depends on it; the rating of the card goes through the offline queue.
 */
export function sendTypingResult(
  answer: Pick<BoosterResult, 'noteId' | 'correct' | 'answer'> & { durationMs: number },
) {
  const result: BoosterResult = {
    clientResultId: uuidv7(),
    kind: 'typing',
    ...answer,
    durationMs: Math.round(Math.min(600_000, Math.max(0, answer.durationMs))),
    answeredAt: new Date().toISOString(),
  };
  void api('POST', '/api/boosters/results', { results: [result] }).catch(() => undefined);
}
