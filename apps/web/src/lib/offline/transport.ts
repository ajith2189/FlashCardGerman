import { httpTransport, type ReviewTransport } from '../study/review-sender';
import type { OfflineEngine } from './engine';

/**
 * Stores every answer on the device and lets the engine send it. If the device cannot store it (private mode, disk
 * full) the answer goes to the server directly; its id makes a double delivery harmless.
 */
export function createOfflineTransport(engine: OfflineEngine | null): ReviewTransport {
  if (!engine) return httpTransport;
  return {
    submitReview: (body) =>
      engine.enqueue({ type: 'review', body }).catch(() => httpTransport.submitReview(body)),
    undoReview: (body) =>
      engine.enqueue({ type: 'undo', body }).catch(() => httpTransport.undoReview(body)),
  };
}
