/** CONTRACT for the learning boosters (Phase 9). Boosters never change the FSRS schedule. */
import { z } from 'zod';
import type { UserSettings } from './settings.js';

/** Exercises whose answers are recorded (separately from the FSRS review log). */
export const BOOSTER_KINDS = ['article-quiz', 'listening', 'typing', 'confusables'] as const;
export const boosterKindSchema = z.enum(BOOSTER_KINDS);
export type BoosterKind = z.infer<typeof boosterKindSchema>;

export const boosterResultSchema = z.object({
  /** Made by the client: sending a result again stores it once. */
  clientResultId: z.uuid(),
  kind: boosterKindSchema,
  noteId: z.uuid(),
  correct: z.boolean(),
  /** What the user chose or typed ("die", "lehren"); used to find words that are mixed up. */
  answer: z.string().trim().max(500).optional(),
  durationMs: z.number().int().min(0).max(600_000).optional(),
  answeredAt: z.iso.datetime(),
});
export type BoosterResult = z.infer<typeof boosterResultSchema>;

/** Body of POST /api/boosters/results. */
export const boosterResultsSchema = z.object({
  results: z.array(boosterResultSchema).min(1).max(200),
});
export const boosterResultsResponseSchema = z.object({
  recorded: z.number().int(),
  /** Already stored earlier (a repeated request). */
  duplicates: z.number().int(),
});
export type BoosterResultsResponse = z.infer<typeof boosterResultsResponseSchema>;

/** The on/off settings of the boosters, for the settings page. */
export const BOOSTER_SETTINGS = [
  'articleTrainer',
  'typingMode',
  'typingAcceptAscii',
  'clozeCards',
  'textReader',
  'leechRescue',
  'shadowing',
  'wordFamilies',
  'separableHighlight',
  'confusablePairs',
  'listeningDrill',
  'weeklyReport',
  'streakRestDay',
] as const satisfies readonly (keyof UserSettings)[];
export type BoosterSetting = (typeof BOOSTER_SETTINGS)[number];

export * from './boosters/practice.js';
export * from './boosters/cards.js';
export * from './boosters/reader.js';
export * from './boosters/insights.js';
