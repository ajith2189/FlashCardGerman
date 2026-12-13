/** CONTRACT for Wave 4 learning boosters (Phase 9). Boosters never alter FSRS scheduling unless stated. */
import { z } from 'zod';

export const BOOSTER_KINDS = [
  'article-quiz',
  'plural-quiz',
  'listening',
  'typing',
  'sentence-building',
  'minimal-pairs',
] as const;
export const boosterKindSchema = z.enum(BOOSTER_KINDS);
export type BoosterKind = z.infer<typeof boosterKindSchema>;

export const boosterResultSchema = z.object({
  kind: boosterKindSchema,
  noteId: z.uuid(),
  correct: z.boolean(),
  durationMs: z.number().int().min(0).max(600_000).optional(),
  answeredAt: z.iso.datetime(),
});
export type BoosterResult = z.infer<typeof boosterResultSchema>;
