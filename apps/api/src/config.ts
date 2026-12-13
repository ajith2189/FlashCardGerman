import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().min(1).default('German Vocabulary Studio'),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Public origin of the web app, e.g. https://vocab.example.ts.net */
  APP_ORIGIN: z.url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1).default('postgres://gvs:gvs@localhost:5432/gvs'),
  BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters.'),
  /** base64-encoded 32-byte key for AES-256-GCM (provider API keys at rest). */
  ENCRYPTION_KEY: z
    .string()
    .refine(
      (v) => Buffer.from(v, 'base64').length === 32,
      'ENCRYPTION_KEY must be 32 bytes, base64.',
    ),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Number of reverse proxies in front of the API (Caddy = 1). */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  RUN_MIGRATIONS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** Background jobs (pg-boss). Off only for e2e, where the database is created after the server starts. */
  JOBS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  OUTBOUND_CONTACT: z.string().default(''),
  /** Where attached audio is stored (MP3 only). */
  MEDIA_DIR: z.string().default('./data/media'),
  /** Optional provider keys: the matching provider is simply off when empty. */
  UNSPLASH_ACCESS_KEY: z.string().default(''),
  FORVO_API_KEY: z.string().default(''),
  /** ffmpeg binary used to convert Ogg/WebM audio to MP3 (iPadOS compatibility). */
  FFMPEG_PATH: z.string().default('ffmpeg'),
  /** Directory holding downloaded lexicon files (kaikki, Tatoeba, frequency lists) for admin imports. */
  LEXICON_DATA_DIR: z.string().default('./data/lexicon'),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}
