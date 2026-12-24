/** Pure rules: what queued answers do to a card, and what a deck's queue looks like without the server. */
import type { CardMemory, StudyCard, StudyQueue, UserSettings } from '@gvs/shared';
import {
  remainingAllowance,
  spreadSiblings,
  studyDayEnd,
  studyDayStart,
  type StudyScheduler,
} from '@gvs/study';
import type {
  FileRow,
  HistoryRow,
  MediaAsset,
  OfflineCard,
  OfflineNote,
  OutboxRow,
  Snapshot,
} from './types';

export const mediaPath = (assetId: string) => `/api/sync/media/${encodeURIComponent(assetId)}`;

export const memoryOf = (c: OfflineCard): CardMemory => ({
  due: c.due,
  stability: c.stability,
  difficulty: c.difficulty,
  scheduledDays: c.scheduledDays,
  learningSteps: c.learningSteps,
  reps: c.reps,
  lapses: c.lapses,
  state: c.state,
  lastReview: c.lastReview,
});

/**
 * The card as the user should see it: the last state from the server plus this device's unconfirmed answers.
 * It is a prediction; the server recomputes the state from the complete log and its result replaces this one.
 */
export function applyEvents(
  scheduler: StudyScheduler,
  start: CardMemory,
  events: readonly OutboxRow[],
  before: (clientReviewId: string) => CardMemory | null,
): CardMemory {
  const own = new Set(events.filter((e) => e.event.type === 'review').map((e) => e.id));
  const undone = new Set(
    events.flatMap((e) => (e.event.type === 'undo' ? [e.event.body.undoesClientReviewId] : [])),
  );
  let memory = start;
  for (const { id, event } of events) {
    if (event.type === 'undo') {
      const target = event.body.undoesClientReviewId;
      if (!own.has(target)) memory = before(target) ?? memory; // the review was already part of `start`
    } else if (!undone.has(id)) {
      const at = new Date(event.body.reviewedAt);
      // Older than what another device already did: only the server can merge that.
      if (memory.lastReview && at.getTime() < Date.parse(memory.lastReview)) continue;
      memory = scheduler.review(memory, event.body.rating, at);
    }
  }
  return memory;
}

/** What is left of today's limits: the server's last answer minus what was studied here since then. */
export function offlineAllowance(
  settings: Pick<UserSettings, 'newCardsPerDay' | 'reviewsPerDay' | 'timeZone' | 'dayStartHour'>,
  snapshot: Pick<Snapshot, 'history' | 'meta'>,
  now: Date,
): { new: number; review: number } {
  const dayStart = studyDayStart(now, settings.timeZone, settings.dayStartHour).getTime();
  const known = snapshot.meta.allowance;
  const current = known && Date.parse(known.at) >= dayStart ? known : null;
  const since = current ? Date.parse(current.at) : dayStart;
  const done = { newDone: 0, reviewsDone: 0 };
  for (const h of snapshot.history) {
    if (h.undone || !h.before || Date.parse(h.reviewedAt) < since) continue;
    if (h.before.state === 'new') done.newDone += 1;
    else if (h.before.state === 'review') done.reviewsDone += 1;
  }
  return remainingAllowance(
    current
      ? { newCardsPerDay: current.remaining.new, reviewsPerDay: current.remaining.review }
      : settings,
    done,
  );
}

export interface UnavailableMedia {
  type: MediaAsset['type'];
  licence: string;
  /** 'licence': may not be stored. 'missing': not downloaded (yet). */
  reason: 'licence' | 'missing';
}

const isStored = (f: FileRow | undefined) => f?.status === 'cached' || f?.status === 'recheck';

export const assetIdsOf = (n: OfflineNote): string[] =>
  [n.imageAssetId, n.audioAssetId, ...n.examples.map((e) => e.audioAssetId)].filter(
    (v): v is string => v !== null,
  );

/** Media of these notes that will not work without a connection, and why. */
export function unavailableMedia(
  notes: readonly OfflineNote[],
  snapshot: Pick<Snapshot, 'media' | 'files'>,
): Record<string, UnavailableMedia> {
  const files = new Map(snapshot.files.map((f) => [f.id, f]));
  const assets = new Map(snapshot.media.map((m) => [m.id, m]));
  const out: Record<string, UnavailableMedia> = {};
  for (const id of notes.flatMap(assetIdsOf)) {
    const asset = assets.get(id);
    if (!asset || isStored(files.get(id))) continue;
    out[id] = {
      type: asset.type,
      licence: asset.licence,
      reason: files.get(id)?.status === 'blocked' ? 'licence' : 'missing',
    };
  }
  return out;
}

function studyNote(n: OfflineNote, stored: (id: string) => boolean): StudyCard['note'] {
  return {
    german: n.german,
    english: n.english,
    article: n.article,
    plural: n.plural,
    infinitive: n.infinitive,
    wordType: n.wordType,
    cefrLevel: n.cefrLevel,
    usageNotes: n.usageNotes,
    // Rows stored by an earlier version of the app lack the newer fields.
    memoryHook: n.memoryHook ?? null,
    grammar: n.grammar ?? {},
    audioAssetId: n.audioAssetId,
    imageAssetId: n.imageAssetId,
    imageUrl: n.imageAssetId && stored(n.imageAssetId) ? mediaPath(n.imageAssetId) : null,
    examples: n.examples.map((e) => ({
      german: e.german,
      english: e.english,
      audioAssetId: e.audioAssetId,
      licence: e.licence,
    })),
  };
}

export interface OfflineQueue extends StudyQueue {
  unavailable: Record<string, UnavailableMedia>;
}

const byDue = (a: { memory: CardMemory; card: OfflineCard }, b: typeof a) =>
  Date.parse(a.memory.due) - Date.parse(b.memory.due) || (a.card.id < b.card.id ? -1 : 1);

/**
 * The same queue the server builds (learning due now, reviews due today, new cards within the daily limits), from
 * downloaded decks. Null when the deck is not downloaded.
 */
export function buildOfflineQueue(
  snapshot: Snapshot,
  settings: UserSettings,
  scheduler: StudyScheduler,
  deckId: string | undefined,
  now: Date,
  limit = 50,
): OfflineQueue | null {
  const decks = new Set(snapshot.decks.map((d) => d.id));
  const wanted = new Set(
    snapshot.downloads.filter((id) => decks.has(id) && (deckId === undefined || id === deckId)),
  );
  if (!snapshot.meta.readyAt || wanted.size === 0) return null;

  const history = new Map<string, HistoryRow>(snapshot.history.map((h) => [h.id, h]));
  const events = new Map<string, OutboxRow[]>();
  for (const e of snapshot.outbox)
    if (e.cardId) events.set(e.cardId, [...(events.get(e.cardId) ?? []), e]);
  const notes = new Map(snapshot.notes.filter((n) => wanted.has(n.deckId)).map((n) => [n.id, n]));
  const files = new Map(snapshot.files.map((f) => [f.id, f]));

  const cards = snapshot.cards.flatMap((card) => {
    const note = notes.get(card.noteId);
    if (!note || card.suspended) return [];
    const memory = applyEvents(
      scheduler,
      memoryOf(card),
      events.get(card.id) ?? [],
      (id) => history.get(id)?.before ?? null,
    );
    return [{ card, note, memory, noteId: note.id }];
  });

  const dayEnd = studyDayEnd(now, settings.timeZone, settings.dayStartHour).getTime();
  const learning = cards
    .filter(
      (c) =>
        (c.memory.state === 'learning' || c.memory.state === 'relearning') &&
        Date.parse(c.memory.due) <= now.getTime(),
    )
    .sort(byDue);
  const reviews = cards
    .filter((c) => c.memory.state === 'review' && Date.parse(c.memory.due) < dayEnd)
    .sort(byDue);
  const fresh = cards
    .filter((c) => c.memory.state === 'new')
    .sort(
      (a, b) =>
        Date.parse(a.note.createdAt) - Date.parse(b.note.createdAt) ||
        (a.card.id < b.card.id ? -1 : 1),
    );

  const remaining = offlineAllowance(settings, snapshot, now);
  const picked = spreadSiblings(
    [...learning, ...reviews.slice(0, remaining.review), ...fresh.slice(0, remaining.new)].slice(
      0,
      limit,
    ),
  );
  return {
    cards: picked.map(({ card, note, memory }) => ({
      cardId: card.id,
      noteId: note.id,
      deckId: note.deckId,
      direction: card.direction,
      memory,
      isLeech: card.isLeech,
      cloze: card.cloze ?? null,
      note: studyNote(note, (id) => isStored(files.get(id))),
      preview: scheduler.previewDue(memory, now),
    })),
    counts: {
      new: Math.min(fresh.length, remaining.new),
      learning: learning.length,
      review: Math.min(reviews.length, remaining.review),
    },
    remaining,
    unavailable: unavailableMedia(
      picked.map((p) => p.note),
      snapshot,
    ),
  };
}
