import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the real API + a dedicated Postgres database (gvs_e2e)
 * and the Vite dev server on separate ports, so they never touch development data.
 */
// Overridable so parallel worktree workers never collide (docs/OWNERSHIP.md).
const API_PORT = Number(process.env.E2E_API_PORT ?? 3100);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5180);
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgres://gvs:gvs@localhost:5432/gvs_e2e';
export const WEB_URL = `http://localhost:${WEB_PORT}`;

const apiEnv = {
  NODE_ENV: 'test',
  PORT: String(API_PORT),
  APP_ORIGIN: WEB_URL,
  DATABASE_URL: E2E_DATABASE_URL,
  BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123456789',
  ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
  LOG_LEVEL: 'warn',
  JOBS_ENABLED: 'false',
};

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: WEB_URL, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // The primary target device: iPad (WebKit, touch). Real-iPad QA remains a Phase 10 task.
    { name: 'ipad-webkit', use: { ...devices['iPad Pro 11 landscape'] } },
  ],
  webServer: [
    {
      command: 'pnpm --filter @gvs/api exec tsx --conditions=@gvs/source src/server.ts',
      // Liveness only: globalSetup (which creates the e2e database) runs after the servers start.
      url: `http://localhost:${API_PORT}/api/health`,
      env: apiEnv,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm --filter @gvs/web exec vite --port ${WEB_PORT} --strictPort --bypass-lock`,
      url: WEB_URL,
      env: { VITE_API_PROXY: `http://localhost:${API_PORT}` },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
