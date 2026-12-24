/**
 * Turns the raw review_log into the list of answers that count, in the order they were given. Pure.
 *
 * - Undo events and the answers they undo are dropped.
 * - `stateBefore` in the log is a snapshot taken when the server RECEIVED the event. For an answer that arrived late
 *   (offline device), or next to an undone one, that is not the state the card had when the answer was given. The
 *   history of such cards is replayed chronologically with the scheduler instead.
 */
import type { CardMemory, CardState, Rating } from '@gvs/shared';
import { newMemory, type StudyScheduler } from '@gvs/study';

export interface LogEvent {
  id: string;
  cardId: string;
  noteId: string;
  kind: 'review' | 'import' | 'manual_reset';
  rating: Rating | null;
  reviewedAt: Date;
  receivedAt: Date;
  durationMs: number | null;
  stateBefore: CardState | null;
  stateAfter: CardState | null;
  undone: boolean;
}

export interface Answer {
  cardId: string;
  noteId: string;
  imported: boolean;
  rating: Rating;
  at: Date;
  durationMs: number | null;
  /** State of the card just before this answer, in chronological order. */
  stateBefore: CardState;
  /** State right after it; null when the log does not say. */
  stateAfter: CardState | null;
}

function byTime(a: LogEvent, b: LogEvent): number {
  return (
    a.reviewedAt.getTime() - b.reviewedAt.getTime() ||
    a.receivedAt.getTime() - b.receivedAt.getTime() ||
    (a.id < b.id ? -1 : 1)
  );
}

function groupByCard(events: readonly LogEvent[]): Map<string, LogEvent[]> {
  const cards = new Map<string, LogEvent[]>();
  for (const e of events) {
    const list = cards.get(e.cardId);
    if (list) list.push(e);
    else cards.set(e.cardId, [e]);
  }
  for (const list of cards.values()) list.sort(byTime);
  return cards;
}

/** True when the snapshots of a card (sorted by time) cannot be trusted as chronological states. */
function snapshotsUnreliable(events: readonly LogEvent[]): boolean {
  return events.some((e, i) => {
    if (e.undone) return true;
    if (e.kind === 'manual_reset') return false;
    if (e.stateBefore === null) return true;
    const prev = events[i - 1];
    if (!prev) return false;
    if (prev.receivedAt.getTime() > e.receivedAt.getTime()) return true;
    return prev.kind !== 'manual_reset' && prev.stateAfter !== e.stateBefore;
  });
}

/** Cards whose history has to be replayed; the caller loads their initial memory. */
export function cardsToReplay(events: readonly LogEvent[]): string[] {
  return [...groupByCard(events)].filter(([, l]) => snapshotsUnreliable(l)).map(([id]) => id);
}

/** `initial` holds the memory a card had before its first logged event (missing = never studied). */
export function answersFromLog(
  events: readonly LogEvent[],
  initial: ReadonlyMap<string, CardMemory>,
  scheduler: StudyScheduler,
): Answer[] {
  const out: Answer[] = [];
  for (const [cardId, all] of groupByCard(events)) {
    const replay = snapshotsUnreliable(all);
    const list = all.filter((e) => !e.undone);
    const first = list[0];
    if (!first) continue;
    let memory = initial.get(cardId);
    if (!memory || (memory.lastReview && new Date(memory.lastReview) > first.reviewedAt))
      memory = newMemory(first.reviewedAt);
    for (const e of list) {
      if (e.kind === 'manual_reset') {
        memory = newMemory(e.reviewedAt);
        continue;
      }
      if (!e.rating) continue;
      const stateBefore = replay ? memory.state : e.stateBefore!;
      if (replay) memory = scheduler.review(memory, e.rating, e.reviewedAt);
      out.push({
        cardId,
        noteId: e.noteId,
        imported: e.kind === 'import',
        rating: e.rating,
        at: e.reviewedAt,
        durationMs: e.durationMs,
        stateBefore,
        stateAfter: replay ? memory.state : e.stateAfter,
      });
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.cardId < b.cardId ? -1 : 1));
}
