/** Media provenance: every image/audio asset with its licence and attribution (ADR-012). */
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './accounts.js';

export const mediaTypeEnum = pgEnum('media_type', ['image', 'audio']);

export const mediaAsset = pgTable(
  'media_asset',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    /** Null for public assets shared by everyone (Commons, Tatoeba); set for user-specific ones (AI images). */
    ownerId: text('owner_id').references(() => user.id, { onDelete: 'cascade' }),
    type: mediaTypeEnum('type').notNull(),
    /** 'wikimedia-commons' | 'tatoeba' | 'openverse' | 'unsplash' | 'ai' | 'upload' | 'anki-import' */
    provider: text('provider').notNull(),
    providerRef: text('provider_ref'),
    originalUrl: text('original_url'),
    /** Relative path under the media volume; null when the asset is only hot-linked (Unsplash). */
    storedPath: text('stored_path'),
    mime: text('mime'),
    licence: text('licence').notNull(),
    licenceUrl: text('licence_url'),
    attribution: text('attribution'),
    author: text('author'),
    /** Audio: the exact text that was spoken. Sentence audio must match exactly (never similar text). */
    exactText: text('exact_text'),
    language: text('language'),
    altText: text('alt_text'),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    retrievedAt: timestamp('retrieved_at', { withTimezone: true }).notNull().defaultNow(),
    /** Whether the file may be cached on the server and offline on the device. */
    cachingAllowed: boolean('caching_allowed').notNull().default(false),
    aiGenerated: boolean('ai_generated').notNull().default(false),
    /** Non-commercial licence (e.g. CC BY-NC): flagged so it can be purged if the app is ever monetised. */
    ncLicence: boolean('nc_licence').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('media_asset_provider_ref_uq')
      .on(t.provider, t.providerRef)
      .where(sql`${t.providerRef} is not null and ${t.ownerId} is null`),
    index('media_asset_owner_idx').on(t.ownerId),
  ],
);
