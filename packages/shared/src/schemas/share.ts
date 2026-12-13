import { z } from 'zod';
import { emailSchema } from './auth.js';

/** Read-only sharing. Recipients can view and copy a deck, never edit it, and never see progress. */
export const shareDeckSchema = z.object({ email: emailSchema });
export type ShareDeckInput = z.infer<typeof shareDeckSchema>;

export const deckShareSchema = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  createdAt: z.string(),
});
export type DeckShare = z.infer<typeof deckShareSchema>;

export const createShareLinkSchema = z.object({
  expiresInDays: z.number().int().min(1).max(30).default(7),
});

export const shareLinkSchema = z.object({
  id: z.string(),
  expiresAt: z.string(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ShareLink = z.infer<typeof shareLinkSchema>;

/** Returned once at creation; the token is never stored in plain text. */
export const createdShareLinkSchema = shareLinkSchema.extend({ token: z.string() });
export type CreatedShareLink = z.infer<typeof createdShareLinkSchema>;

export const shareLinkPreviewSchema = z.object({
  deckName: z.string(),
  ownerName: z.string(),
  noteCount: z.number().int(),
  alreadyAccepted: z.boolean(),
});
export type ShareLinkPreview = z.infer<typeof shareLinkPreviewSchema>;

export const sharedDeckSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  ownerName: z.string(),
  noteCount: z.number().int(),
  sharedAt: z.string(),
});
export type SharedDeck = z.infer<typeof sharedDeckSchema>;

export const copyDeckSchema = z.object({ name: z.string().trim().min(1).max(80).optional() });
