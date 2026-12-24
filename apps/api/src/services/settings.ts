import { eq } from 'drizzle-orm';
import { defaultUserSettings, userSettingsSchema } from '@gvs/shared';
import type { PersonalSchedule, UpdateUserSettingsInput, UserSettings } from '@gvs/shared';
import type { Db } from '../db/client.js';
import { userSettings } from '../db/schema.js';

export function createSettingsService(db: Db) {
  async function save(userId: string, next: UserSettings): Promise<UserSettings> {
    await db
      .insert(userSettings)
      .values({ userId, settings: next })
      .onConflictDoUpdate({ target: userSettings.userId, set: { settings: next } });
    return next;
  }

  return {
    async get(userId: string): Promise<UserSettings> {
      const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, userId));
      // Parse through the schema so settings added in later versions get their defaults.
      return userSettingsSchema.parse({ ...defaultUserSettings, ...(row?.settings ?? {}) });
    },

    async update(userId: string, patch: UpdateUserSettingsInput): Promise<UserSettings> {
      const current = await this.get(userId);
      return save(userId, userSettingsSchema.parse({ ...current, ...patch }));
    },

    /** Separate from `update`, whose input comes from the client. */
    async setPersonalSchedule(
      userId: string,
      personalSchedule: PersonalSchedule | null,
    ): Promise<UserSettings> {
      const current = await this.get(userId);
      return save(userId, userSettingsSchema.parse({ ...current, personalSchedule }));
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
