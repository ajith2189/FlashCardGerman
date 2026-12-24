import { z } from 'zod';
import { ratingSchema } from './common.js';

/** FSRS-6 has 21 weights. They come from the optimiser on the server, never from a client. */
export const FSRS_WEIGHTS = 21;
export const personalScheduleSchema = z.object({
  weights: z.array(z.number()).length(FSRS_WEIGHTS),
  /** How many of the user's answers they were calculated from. */
  answers: z.number().int().min(0),
  calculatedAt: z.iso.datetime(),
});
export type PersonalSchedule = z.infer<typeof personalScheduleSchema>;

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
  /** Single keys without a modifier (1 to 4, Z) in study and practice. Speech input can press them by accident. */
  keyboardShortcuts: z.boolean().default(true),
  /** Practice goes to the next question by itself after a right answer. */
  practiceAutoNext: z.boolean().default(true),
  /* Learning boosters (Phase 9). Each one can be switched off; see BOOSTER_SETTINGS in schemas/boosters.ts. */
  articleTrainer: z.boolean().default(true),
  /** Type the German answer on English → German cards instead of only revealing it. */
  typingMode: z.boolean().default(false),
  /** Accept ae/oe/ue/ss for ä/ö/ü/ß when an answer is typed. */
  typingAcceptAscii: z.boolean().default(true),
  clozeCards: z.boolean().default(true),
  textReader: z.boolean().default(true),
  leechRescue: z.boolean().default(true),
  shadowing: z.boolean().default(true),
  wordFamilies: z.boolean().default(true),
  separableHighlight: z.boolean().default(true),
  confusablePairs: z.boolean().default(true),
  listeningDrill: z.boolean().default(true),
  weeklyReport: z.boolean().default(true),
  /** One rest day per week does not break the streak. */
  streakRestDay: z.boolean().default(false),
  /** The schedule fitted to the user's own answers; null = the standard one. Only changed by /study/schedule. */
  personalSchedule: personalScheduleSchema.nullable().default(null),
});
export type UserSettings = z.infer<typeof userSettingsSchema>;

export const defaultUserSettings: UserSettings = userSettingsSchema.parse({});

const { personalSchedule: _serverOnly, ...editable } = userSettingsSchema.shape;
type SettingsShape = typeof editable;
type WithoutDefaults = {
  [K in keyof SettingsShape]: z.ZodOptional<ReturnType<SettingsShape[K]['unwrap']>>;
};

/** Without the defaults: `.partial()` alone would fill in every missing key and reset the saved settings. */
export const updateUserSettingsSchema = z.object(
  Object.fromEntries(
    Object.entries(editable).map(([key, s]) => [key, s.unwrap().optional()]),
  ) as WithoutDefaults,
);
export type UpdateUserSettingsInput = z.infer<typeof updateUserSettingsSchema>;
