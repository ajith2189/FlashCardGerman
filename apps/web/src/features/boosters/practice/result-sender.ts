import type { BoosterResult, BoosterResultsResponse } from '@gvs/shared';
import { api, ApiError } from '@/lib/api';
import { practiceResultPrefix } from '@/lib/offline/practice-results';
import { isRetryable } from '@/lib/study/review-sender';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
type Send = (results: BoosterResult[]) => Promise<unknown>;

export interface ResultSnapshot {
  /** Answers the server has not confirmed yet. */
  pending: number;
  /** Requests that stored something; changes when the statistics may have changed. */
  sent: number;
}

const BATCH = 100;
/** Quick answers travel together. */
const COLLECT_MS = 800;

const post: Send = (results) =>
  api<BoosterResultsResponse>('POST', '/api/boosters/results', { results });

const deviceStore = (): Store | null => {
  try {
    return window.localStorage;
  } catch {
    return null; // blocked by the browser: answers are kept in memory only
  }
};

/**
 * Sends answers of the practice exercises in the background. An answer is written to the device first and removed when
 * the server has confirmed it, so neither a lost connection nor closing the page loses it. Every answer has its own
 * id, which makes sending it again harmless. The stored answers belong to one user and are never sent for another.
 */
export class ResultSender {
  private readonly pending = new Map<string, BoosterResult>();
  private readonly prefix: string;
  private readonly listeners = new Set<() => void>();
  private snapshot: ResultSnapshot;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;

  constructor(
    userId: string,
    private readonly send: Send = post,
    private readonly store: Store | null = deviceStore(),
    private readonly backoffMs: (attempt: number) => number = (n) =>
      Math.min(60_000, 2000 * 2 ** n),
  ) {
    this.prefix = practiceResultPrefix(userId);
    this.load();
    this.snapshot = { pending: this.pending.size, sent: 0 };
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getSnapshot = () => this.snapshot;

  record(result: BoosterResult) {
    this.pending.set(result.clientResultId, result);
    try {
      this.store?.setItem(this.prefix + result.clientResultId, JSON.stringify(result));
    } catch {
      // Storage is full: the answer stays in memory and is still sent.
    }
    this.emit();
    if (!this.timer) this.schedule(COLLECT_MS);
  }

  /** Sends what is waiting now. Never rejects. */
  flush = (): Promise<void> => {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.running ??= this.run().finally(() => {
      this.running = null;
      // Something was answered while the last request was on its way.
      if (this.pending.size > 0 && !this.timer && this.attempts === 0) this.schedule(COLLECT_MS);
    });
    return this.running;
  };

  private load() {
    if (!this.store) return;
    for (let i = 0; i < this.store.length; i++) {
      const key = this.store.key(i);
      if (!key?.startsWith(this.prefix)) continue;
      try {
        const result = JSON.parse(this.store.getItem(key)!) as BoosterResult;
        this.pending.set(result.clientResultId, result);
      } catch {
        // Not readable: ignored.
      }
    }
  }

  private emit(sent = 0) {
    this.snapshot = { pending: this.pending.size, sent: this.snapshot.sent + sent };
    for (const fn of this.listeners) fn();
  }

  private schedule(ms: number) {
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  private done(results: BoosterResult[]) {
    for (const { clientResultId } of results) {
      this.pending.delete(clientResultId);
      try {
        this.store?.removeItem(this.prefix + clientResultId);
      } catch {
        // Sent again next time; the server stores it once.
      }
    }
  }

  private async run() {
    let size = BATCH;
    while (this.pending.size > 0) {
      const batch = [...this.pending.values()].slice(0, size);
      try {
        await this.send(batch);
        this.done(batch);
        this.attempts = 0;
        this.emit(1);
      } catch (error) {
        const signedOut =
          error instanceof ApiError && (error.status === 401 || error.status === 403);
        if (signedOut || isRetryable(error)) {
          this.attempts += 1;
          if (!signedOut) this.schedule(this.backoffMs(this.attempts - 1));
          return;
        }
        // One bad answer (its word was deleted) must not hold up the others: send them one by one.
        if (batch.length > 1) size = 1;
        else {
          this.done(batch);
          this.emit();
        }
      }
    }
    this.attempts = 0;
  }
}

const senders = new Map<string, ResultSender>();

/** One sender per user for the lifetime of the page, so that leaving an exercise does not stop the sending. */
export function resultSender(userId: string): ResultSender {
  let sender = senders.get(userId);
  if (!sender) {
    sender = new ResultSender(userId);
    senders.set(userId, sender);
    window.addEventListener('online', sender.flush);
  }
  return sender;
}
