/** CONTRACT for Stream B's AI provider layer and its settings API. API keys are write-only: never returned. */
import { z } from 'zod';

export const AI_PROVIDER_IDS = ['gemini', 'anthropic', 'openai', 'ollama'] as const;
export const aiProviderIdSchema = z.enum(AI_PROVIDER_IDS);
export type AiProviderId = z.infer<typeof aiProviderIdSchema>;

export const aiProviderConfigSchema = z.object({
  provider: aiProviderIdSchema,
  enabled: z.boolean(),
  /** Lower number = tried first. */
  priority: z.number().int(),
  model: z.string().nullable(),
  baseUrl: z.string().nullable(),
  /** True when a key is stored. The key itself is never returned. */
  hasKey: z.boolean(),
  dailyLimitPerUser: z.number().int().nullable(),
  /** Shown in Settings: the Gemini free tier may use submitted content to improve Google products. */
  notice: z.string().nullable(),
});
export type AiProviderConfig = z.infer<typeof aiProviderConfigSchema>;

export const updateAiProviderSchema = z.object({
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(100).optional(),
  model: z.string().trim().min(1).max(100).nullable().optional(),
  baseUrl: z.url().nullable().optional(),
  /** Write-only. Empty string / null clears the stored key. */
  apiKey: z.string().max(500).nullable().optional(),
  dailyLimitPerUser: z.number().int().min(0).max(10_000).nullable().optional(),
});
export type UpdateAiProvider = z.infer<typeof updateAiProviderSchema>;

export const aiTestResultSchema = z.object({
  ok: z.boolean(),
  /** Safe message: never contains the key. */
  message: z.string(),
  latencyMs: z.number().int().nullable(),
});
export type AiTestResult = z.infer<typeof aiTestResultSchema>;

export const aiUsageSchema = z.object({
  today: z.number().int(),
  limit: z.number().int().nullable(),
  byProvider: z.record(z.string(), z.number().int()),
});
export type AiUsage = z.infer<typeof aiUsageSchema>;
