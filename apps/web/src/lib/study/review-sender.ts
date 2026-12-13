import type { ReviewResult, SubmitReview, UndoReview } from '@gvs/shared';
import { api, ApiError } from '../api';

/**
 * How events reach the server. The Wave 3 offline queue replaces this with an IndexedDB-backed transport
 * (same interface); the study screen only talks to a `ReviewSender`.
 */
export interface ReviewTransport {
  submitReview(review: SubmitReview): Promise<ReviewResult>;
  undoReview(undo: UndoReview): Promise<ReviewResult>;
}

export const httpTransport: ReviewTransport = {
  submitReview: (review) => api<ReviewResult>('POST', '/api/study/reviews', review),
  undoReview: (undo) => api<ReviewResult>('POST', '/api/study/reviews/undo', undo),
};

export type StudyEvent =
  { type: 'review'; body: SubmitReview } | { type: 'undo'; body: UndoReview };

/** Errors worth retrying: no connection, timeouts, server errors, rate limits. Everything else is final. */
export function isRetryable(error: unknown): boolean {
  if (error instanceof ApiError)
    return error.status >= 500 || error.status === 429 || error.status === 408;
  return true; // fetch() failed (offline)
}

export interface SenderSnapshot {
  pending: number;
  /** Events the server refused for good (for example a card deleted elsewhere). */
  rejected: number;
}

/**
 * Sends events one at a time, in order (an undo must never overtake its review). Events stay in memory until the
 * server confirms them; transient failures are retried with backoff. Every event carries a UUIDv7, so a retry
 * after a lost response is harmless (the server answers `duplicate: true`).
 */
export class ReviewSender {
  private queue: StudyEvent[] = [];
  private rejected = 0;
  private running: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private listeners = new Set<() => void>();
  private snapshot: SenderSnapshot = { pending: 0, rejected: 0 };

  constructor(
    private readonly transport: ReviewTransport = httpTransport,
    private readonly backoffMs: (attempt: number) => number = (n) =>
      Math.min(30_000, 1000 * 2 ** n),
  ) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): SenderSnapshot => this.snapshot;

  private emit() {
    this.snapshot = { pending: this.queue.length, rejected: this.rejected };
    for (const l of this.listeners) l();
  }

  /** Queue an event and try to send it right away. */
  send(event: StudyEvent): Promise<void> {
    this.queue.push(event);
    this.emit();
    return this.flush();
  }

  /** Resolves when the queue is empty or the first retryable failure stopped it (a retry is then scheduled). */
  flush(): Promise<void> {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (!this.running) {
      this.running = this.run().finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  /** Card ids that still have an unconfirmed review (the queue must not offer them again as new). */
  pendingCardIds(): Set<string> {
    return new Set(
      this.queue.filter((e) => e.type === 'review').map((e) => (e.body as SubmitReview).cardId),
    );
  }

  dispose() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.listeners.clear();
  }

  private async run(): Promise<void> {
    while (this.queue.length > 0) {
      const event = this.queue[0]!;
      try {
        if (event.type === 'review') await this.transport.submitReview(event.body);
        else await this.transport.undoReview(event.body);
        this.queue.shift();
        this.attempts = 0;
      } catch (error) {
        if (isRetryable(error)) {
          this.scheduleRetry();
          return;
        }
        this.queue.shift();
        this.rejected += 1;
      }
      this.emit();
    }
    this.emit();
  }

  private scheduleRetry() {
    const delay = this.backoffMs(this.attempts++);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush();
    }, delay);
    this.emit();
  }
}
