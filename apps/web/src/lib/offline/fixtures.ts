/** Builders for unit tests. */
import type { MediaAsset, SubmitReview } from '@gvs/shared';
import { newMemory } from '@gvs/study';
import { uuidv7 } from '../study/uuidv7';
import type { StudyEvent } from '../study/review-sender';
import type { OfflineCard, OfflineDeck, OfflineNote } from './types';

export const T0 = new Date('2026-05-04T10:00:00.000Z');
export const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

export const deck = (id: string, over: Partial<OfflineDeck> = {}): OfflineDeck => ({
  id,
  name: `Deck ${id}`,
  description: null,
  reverseEnabled: false,
  updatedAt: T0.toISOString(),
  deleted: false,
  ...over,
});

export const note = (id: string, deckId: string, over: Partial<OfflineNote> = {}): OfflineNote => ({
  id,
  deckId,
  inputType: 'word',
  originalInput: null,
  german: `de-${id}`,
  english: `en-${id}`,
  wordType: 'other',
  article: null,
  plural: null,
  infinitive: null,
  grammar: {},
  usageNotes: null,
  memoryHook: null,
  cefrLevel: null,
  cefrEstimated: false,
  category: null,
  tags: [],
  fieldMeta: {},
  sources: [],
  imageAssetId: null,
  audioAssetId: null,
  examples: [],
  version: 1,
  createdAt: T0.toISOString(),
  updatedAt: T0.toISOString(),
  deleted: false,
  ...over,
});

export const card = (id: string, noteId: string, over: Partial<OfflineCard> = {}): OfflineCard => ({
  ...newMemory(T0),
  id,
  noteId,
  direction: 'en_to_de',
  suspended: false,
  isLeech: false,
  cloze: null,
  variant: 0,
  version: 1,
  updatedAt: T0.toISOString(),
  deleted: false,
  ...over,
});

export const asset = (id: string, over: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  type: 'audio',
  provider: 'tatoeba',
  mime: 'audio/mpeg',
  licence: 'CC BY 4.0',
  licenceUrl: null,
  attribution: null,
  author: null,
  exactText: null,
  altText: null,
  ncLicence: false,
  aiGenerated: false,
  url: null,
  ...over,
});

export const reviewEvent = (
  cardId: string,
  at: Date,
  rating: SubmitReview['rating'] = 'good',
): StudyEvent & { type: 'review' } => ({
  type: 'review',
  body: { clientReviewId: uuidv7(at.getTime()), cardId, rating, reviewedAt: at.toISOString() },
});

export const undoEvent = (target: StudyEvent, at: Date): StudyEvent & { type: 'undo' } => ({
  type: 'undo',
  body: {
    clientReviewId: uuidv7(at.getTime()),
    undoesClientReviewId: target.body.clientReviewId,
    at: at.toISOString(),
  },
});
