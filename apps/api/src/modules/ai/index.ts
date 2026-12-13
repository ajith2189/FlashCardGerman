import { Router } from 'express';
import { aiProviderIdSchema, updateAiProviderSchema } from '@gvs/shared';
import type { AiProviderId, AiTestResult } from '@gvs/shared';
import { authOf } from '../../auth/middleware.js';
import { notFound } from '../../lib/errors.js';
import type { ModuleFactory } from '../types.js';
import { redactSecrets } from './errors.js';
import { createAiService } from './service.js';

export { createAiService } from './service.js';
export type { AiService, GenerateParams, GenerateResult } from './service.js';
export {
  AiGenerationFailedError,
  AiLimitExceededError,
  AiNotConfiguredError,
  AiProviderError,
} from './errors.js';
export { DEFAULT_MODELS, GEMINI_FREE_TIER_NOTICE } from './providers/defaults.js';

function providerParam(value: unknown): AiProviderId {
  const parsed = aiProviderIdSchema.safeParse(value);
  if (!parsed.success) throw notFound('Provider');
  return parsed.data;
}

/**
 * Module "ai" (Stream B): provider settings (admin only, keys are write-only), connection test and the caller's
 * own usage. The generation pipeline uses `createAiService(ctx).generate(...)`.
 */
export const createAiModule: ModuleFactory = (ctx) => {
  const r = Router();
  const ai = createAiService(ctx);
  r.use('/ai', ctx.requireAuth);
  r.use('/ai/providers', ctx.requireAdmin);

  r.get('/ai/providers', async (_req, res) => {
    res.json((await ai.store.list()).map(ai.store.toDto));
  });

  r.put('/ai/providers/:provider', async (req, res) => {
    const provider = providerParam(req.params.provider);
    const patch = updateAiProviderSchema.parse(req.body);
    const saved = await ai.store.update(provider, patch);
    // Field names only: values (and especially the key) are never logged.
    ctx.logger.info({ provider, changed: Object.keys(patch) }, 'ai provider settings updated');
    res.json(ai.store.toDto(saved));
  });

  r.post('/ai/providers/:provider/test', async (req, res) => {
    const provider = providerParam(req.params.provider);
    const cfg = await ai.store.get(provider);
    let result: AiTestResult;
    if (provider !== 'ollama' && !cfg.apiKey) {
      result = { ok: false, message: 'No API key is stored for this provider.', latencyMs: null };
    } else {
      try {
        result = await (await ai.providerFor(provider)).testConnection();
      } catch {
        result = { ok: false, message: 'The connection test failed.', latencyMs: null };
      }
    }
    res.json({ ...result, message: redactSecrets(result.message, [cfg.apiKey]) });
  });

  r.get('/ai/usage', async (req, res) => {
    res.json(await ai.usage(authOf(req).userId));
  });

  return { name: 'ai', router: r, jobs: [] };
};
