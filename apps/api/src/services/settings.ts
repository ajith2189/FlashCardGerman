import { eq } from 'drizzle-orm';
import { defaultUserSettings, userSettingsSchema } from '@gvs/shared';
import type { UpdateUserSettingsInput, UserSettings } from '@gvs/shared';
import type { Db } from '../db/client.js';
import { userSettings } from '../db/schema.js';

export function createSettingsService(db: Db) {
  return {
    async get(userId: string): Promise<UserSettings> {
      const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, userId));
      // Parse through the schema so settings added in later versions get their defaults.
      return userSettingsSchema.parse({ ...defaultUserSettings, ...(row?.settings ?? {}) });
    },

    async update(userId: string, patch: UpdateUserSettingsInput): Promise<UserSettings> {
      const current = await this.get(userId);
      const next = userSettingsSchema.parse({ ...current, ...patch });
      await db
        .insert(userSettings)
        .values({ userId, settings: next })
        .onConflictDoUpdate({ target: userSettings.userId, set: { settings: next } });
      return next;
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
