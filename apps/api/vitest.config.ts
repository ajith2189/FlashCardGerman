import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['@gvs/source'] },
  ssr: { resolve: { conditions: ['@gvs/source'] } },
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/empty-database.ts'],
    // Integration tests share one database: run files sequentially.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      APP_ORIGIN: 'http://localhost:5173',
      BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-0123456789',
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://gvs:gvs@localhost:5432/gvs_test',
    },
  },
});
