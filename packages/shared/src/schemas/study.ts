/**
 * CONTRACT for Stream A (study screen + FSRS) and Wave 3 sync/stats.
 * Reviews are an event log: the client sends events with a UUIDv7 `clientReviewId`, the server is idempotent
 * on it and replays events to derive card state (ADR-011). Undo is its own event.
 */
import { z } from 'zod';
import { CARD_DIRECTIONS, CARD_STATES } from '../constants.js';
import { ratingSchema } from './common.js';
import {
  articleSchema,
  cefrSchema,
  clozeSchema,
  memoryHookSchema,
  wordTypeSchema,
} from './note.js';

/** FSRS memory state of one card, as stored in `card` and exchanged with the client. */
export const cardMemorySchema = z.object({
  due: z.string(),
  stability: z.number(),
  difficulty: z.number(),
  scheduledDays: z.number().int(),
  learningSteps: z.number().int(),
  reps: z.number().int(),
  lapses: z.number().int(),
  state: z.enum(CARD_STATES),
  lastReview: z.string().nullable(),
});
export type CardMemory = z.infer<typeof cardMemorySchema>;

/** What the study screen needs to render one card (front/back decided by `direction`). */
export const studyCardSchema = z.object({
  cardId: z.string(),
  noteId: z.string(),
  deckId: z.string(),
  direction: z.enum(CARD_DIRECTIONS),
  memory: cardMemorySchema,
  isLeech: z.boolean().default(false),
  /** Set for `direction: 'cloze'` only. */
  cloze: clozeSchema.nullable().default(null),
  note: z.object({
    german: z.string(),
    english: z.string(),
    article: articleSchema.nullable(),
    plural: z.string().nullable(),
    infinitive: z.string().nullable(),
    wordType: wordTypeSchema,
    cefrLevel: cefrSchema.nullable(),
    usageNotes: z.string().nullable(),
    memoryHook: memoryHookSchema.nullable().default(null),
    /** As in the note: principalParts, separable, auxiliary, ... (dictionary data only). */
    grammar: z.record(z.string(), z.unknown()).default({}),
    audioAssetId: z.string().nullable(),
    imageAssetId: z.string().nullable(),
    /** Hotlink URL of the image (never cached on our side). */
    imageUrl: z.string().nullable().default(null),
    examples: z.array(
      z.object({
        german: z.string(),
        english: z.string(),
        audioAssetId: z.string().nullable(),
        licence: z.string().nullable(),
      }),
    ),
  }),
  /** Predicted next due date per rating, for the buttons ("10 min", "3 d"). */
  preview: z.record(ratingSchema, z.string()),
});
export type StudyCard = z.infer<typeof studyCardSchema>;

export const studyQueueQuerySchema = z.object({
  deckId: z.uuid().optional(),
  /** Max cards to return in one batch (the client prefetches a window). */
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const studyQueueSchema = z.object({
  cards: z.array(studyCardSchema),
  counts: z.object({ new: z.number().int(), learning: z.number().int(), review: z.number().int() }),
  /** Remaining allowance today after the user's daily limits. */
  remaining: z.object({ new: z.number().int(), review: z.number().int() }),
});
export type StudyQueue = z.infer<typeof studyQueueSchema>;

export const submitReviewSchema = z.object({
  clientReviewId: z.uuid(),
  cardId: z.uuid(),
  rating: ratingSchema,
  reviewedAt: z.iso.datetime(),
  durationMs: z.number().int().min(0).max(3_600_000).optional(),
  device: z.string().max(60).optional(),
});
export type SubmitReview = z.infer<typeof submitReviewSchema>;

export const reviewResultSchema = z.object({
  reviewId: z.string(),
  /** True when this clientReviewId had already been applied (idempotent retry). */
  duplicate: z.boolean(),
  memory: cardMemorySchema,
});
export type ReviewResult = z.infer<typeof reviewResultSchema>;

export const undoReviewSchema = z.object({
  clientReviewId: z.uuid(),
  /** The `clientReviewId` of the review to undo. */
  undoesClientReviewId: z.uuid(),
  at: z.iso.datetime(),
});
export type UndoReview = z.infer<typeof undoReviewSchema>;

/* ---- personal schedule: FSRS weights fitted to the user's own answers ---- */

/** Fewer answers than this say more about chance than about the person. */
export const SCHEDULE_MIN_ANSWERS = 400;

export const scheduleCheckSchema = z.discriminatedUnion('result', [
  z.object({
    result: z.literal('not_enough'),
    /** Answers given on a later day than the one before; only these show how fast somebody forgets. */
    answers: z.number().int(),
    needed: z.number().int(),
  }),
  z.object({ result: z.literal('no_better'), answers: z.number().int() }),
  z.object({
    result: z.literal('better'),
    proposalId: z.uuid(),
    answers: z.number().int(),
    /** Typical difference between predicted and real recall on the newest answers, 0 to 1. */
    errorNow: z.number(),
    errorNew: z.number(),
    /** Days between reviews of a new word that is always answered "good". */
    intervalsNow: z.array(z.number()),
    intervalsNew: z.array(z.number()),
  }),
]);
export type ScheduleCheck = z.infer<typeof scheduleCheckSchema>;

export const applyScheduleSchema = z.object({ proposalId: z.uuid() });
