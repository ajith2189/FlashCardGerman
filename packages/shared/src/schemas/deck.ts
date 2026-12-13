import { z } from 'zod';
import { normalizeTags } from '../german.js';

const tagsSchema = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .transform((t) => normalizeTags(t));

export const createDeckSchema = z.object({
  name: z.string().trim().min(1, 'Enter a deck name.').max(80),
  description: z.string().trim().max(500).optional(),
  tags: tagsSchema.default([]),
  reverseEnabled: z.boolean().default(false),
});
export type CreateDeckInput = z.infer<typeof createDeckSchema>;

export const updateDeckSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  tags: tagsSchema.optional(),
  reverseEnabled: z.boolean().optional(),
});
export type UpdateDeckInput = z.infer<typeof updateDeckSchema>;

export const deckCountsSchema = z.object({
  notes: z.number().int(),
  cards: z.number().int(),
  new: z.number().int(),
  learning: z.number().int(),
  due: z.number().int(),
});
export type DeckCounts = z.infer<typeof deckCountsSchema>;

export const deckSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  tags: z.array(z.string()),
  reverseEnabled: z.boolean(),
  starterKey: z.string().nullable(),
  /** Number of people this deck is shared with (owner view). */
  shareCount: z.number().int(),
  counts: deckCountsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Deck = z.infer<typeof deckSchema>;

export const createStarterDecksSchema = z.object({
  keys: z.array(z.string()).min(1).max(20),
});
export type CreateStarterDecksInput = z.infer<typeof createStarterDecksSchema>;
