import { z } from 'zod';
import { roleSchema } from './common.js';

export const createInviteSchema = z.object({
  role: roleSchema.default('member'),
  expiresInDays: z.number().int().min(1).max(30).default(7),
  note: z.string().trim().max(120).optional(),
});
export type CreateInviteInput = z.infer<typeof createInviteSchema>;

export const inviteSchema = z.object({
  id: z.string(),
  role: roleSchema,
  note: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  usedAt: z.string().nullable(),
  usedByEmail: z.string().nullable(),
  status: z.enum(['active', 'used', 'expired', 'revoked']),
});
export type Invite = z.infer<typeof inviteSchema>;

/** Returned once, at creation: the plain code is never stored or shown again. */
export const createdInviteSchema = inviteSchema.extend({ code: z.string() });
export type CreatedInvite = z.infer<typeof createdInviteSchema>;

export const inviteCheckSchema = z.object({ valid: z.boolean() });
