import { z } from 'zod';
import { ratingSchema } from './common.js';

export const userSettingsSchema = z.object({
  interfaceLanguage: z.enum(['en', 'de']).default('en'),
  timeZone: z.string().min(1).max(64).default('Europe/Berlin'),
  /** Hour (0–23) at which a new study day starts, in the user's time zone. */
  dayStartHour: z.number().int().min(0).max(23).default(4),
  /** FSRS desired retention. */
  desiredRetention: z.number().min(0.7).max(0.99).default(0.9),
  newCardsPerDay: z.number().int().min(0).max(500).default(20),
  reviewsPerDay: z.number().int().min(0).max(5000).default(200),
  leechThreshold: z.number().int().min(3).max(30).default(8),
  frontLayout: z.enum(['image_english', 'english_only', 'image_only']).default('image_english'),
  reverseCardsByDefault: z.boolean().default(false),
  swipeLeft: ratingSchema.default('hard'),
  swipeRight: ratingSchema.default('easy'),
  showImages: z.boolean().default(true),
  articleColors: z.boolean().default(true),
  audioRate: z.number().min(0.5).max(1.5).default(1),
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  reminders: z.boolean().default(false),
});
export type UserSettings = z.infer<typeof userSettingsSchema>;

export const defaultUserSettings: UserSettings = userSettingsSchema.parse({});

export const updateUserSettingsSchema = userSettingsSchema.partial();
export type UpdateUserSettingsInput = z.infer<typeof updateUserSettingsSchema>;
