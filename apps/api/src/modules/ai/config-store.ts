import { eq } from 'drizzle-orm';
import { AI_PROVIDER_IDS } from '@gvs/shared';
import type { AiProviderConfig, AiProviderId, UpdateAiProvider } from '@gvs/shared';
import type { Db } from '../../db/client.js';
import { providerConfig } from '../../db/schema.js';
import { HttpError, badRequest } from '../../lib/errors.js';
import { decryptSecret, encryptSecret } from '../../security/crypto.js';
import { DEFAULT_MODELS, DEFAULT_PRIORITY, PROVIDER_NOTICES } from './providers/defaults.js';

export interface StoredProvider {
  provider: AiProviderId;
  model: string;
  baseUrl: string | null;
  enabled: boolean;
  priority: number;
  dailyLimitPerUser: number | null;
  hasKey: boolean;
  /** Decrypted key, only for building a provider client. Never put this in a response or a log. */
  apiKey: string | null;
}

type Row = typeof providerConfig.$inferSelect;

/** For a provider that was never set up. An administrator can change it or switch the limit off. */
const DEFAULT_DAILY_LIMIT = 100;

/** Persistence of provider_config. Keys are AES-256-GCM encrypted at rest and write-only through the API. */
export function createProviderConfigStore(db: Db, encryptionKey: string) {
  const defaults = (provider: AiProviderId): StoredProvider => ({
    provider,
    model: DEFAULT_MODELS[provider],
    baseUrl: null,
    enabled: false,
    priority: DEFAULT_PRIORITY[provider],
    dailyLimitPerUser: DEFAULT_DAILY_LIMIT,
    hasKey: false,
    apiKey: null,
  });

  const fromRow = (row: Row): StoredProvider => {
    let apiKey: string | null = null;
    if (row.apiKeyEnc) {
      try {
        apiKey = decryptSecret(row.apiKeyEnc, encryptionKey);
      } catch {
        apiKey = null; // unreadable (e.g. the encryption key changed): behaves like "no key stored"
      }
    }
    return {
      provider: row.provider as AiProviderId,
      model: row.model,
      baseUrl: row.baseUrl,
      enabled: row.enabled,
      priority: row.priority,
      dailyLimitPerUser: row.dailyLimitPerUser,
      hasKey: Boolean(row.apiKeyEnc),
      apiKey,
    };
  };

  const list = async (): Promise<StoredProvider[]> => {
    const rows = await db.select().from(providerConfig);
    const byId = new Map(rows.map((r) => [r.provider, r]));
    return AI_PROVIDER_IDS.map((p) => {
      const r = byId.get(p);
      return r ? fromRow(r) : defaults(p);
    }).sort((a, b) => a.priority - b.priority || a.provider.localeCompare(b.provider));
  };

  /** The response shape: no key, only `hasKey`. */
  const toDto = (p: StoredProvider): AiProviderConfig => ({
    provider: p.provider,
    enabled: p.enabled,
    priority: p.priority,
    model: p.model,
    baseUrl: p.baseUrl,
    hasKey: p.hasKey,
    dailyLimitPerUser: p.dailyLimitPerUser,
    notice: PROVIDER_NOTICES[p.provider],
  });

  function normaliseBaseUrl(provider: AiProviderId, raw: string | null): string | null {
    if (raw === null) return null;
    if (provider !== 'ollama') throw badRequest('Only Ollama uses a base URL.');
    const u = new URL(raw);
    if (
      (u.protocol !== 'http:' && u.protocol !== 'https:') ||
      u.username ||
      u.password ||
      u.search ||
      u.hash
    )
      throw badRequest('The base URL must be an http(s) URL without credentials or query.');
    return u.toString().replace(/\/+$/, '');
  }

  return {
    list,
    toDto,
    async get(provider: AiProviderId): Promise<StoredProvider> {
      const [row] = await db
        .select()
        .from(providerConfig)
        .where(eq(providerConfig.provider, provider));
      return row ? fromRow(row) : defaults(provider);
    },

    async update(provider: AiProviderId, patch: UpdateAiProvider): Promise<StoredProvider> {
      const current = await this.get(provider);
      if (patch.apiKey && provider === 'ollama')
        throw badRequest('Ollama does not use an API key.');
      const baseUrl =
        patch.baseUrl === undefined ? current.baseUrl : normaliseBaseUrl(provider, patch.baseUrl);
      let apiKeyEnc: string | null | undefined;
      if (patch.apiKey !== undefined) {
        const key = patch.apiKey?.trim() ?? '';
        apiKeyEnc = key ? encryptSecret(key, encryptionKey) : null;
      }
      const next = {
        model: patch.model ?? current.model,
        enabled: patch.enabled ?? current.enabled,
        priority: patch.priority ?? current.priority,
        dailyLimitPerUser:
          patch.dailyLimitPerUser === undefined
            ? current.dailyLimitPerUser
            : patch.dailyLimitPerUser,
        baseUrl,
      };
      const willHaveKey = apiKeyEnc === undefined ? current.hasKey : apiKeyEnc !== null;
      if (next.enabled && provider !== 'ollama' && !willHaveKey)
        throw new HttpError(400, 'Bad Request', 'Store an API key before enabling this provider.');
      await db
        .insert(providerConfig)
        .values({ provider, ...next, ...(apiKeyEnc !== undefined ? { apiKeyEnc } : {}) })
        .onConflictDoUpdate({
          target: providerConfig.provider,
          set: { ...next, ...(apiKeyEnc !== undefined ? { apiKeyEnc } : {}) },
        });
      return this.get(provider);
    },
  };
}

export type ProviderConfigStore = ReturnType<typeof createProviderConfigStore>;
