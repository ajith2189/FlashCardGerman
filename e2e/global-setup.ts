import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { E2E_DATABASE_URL } from '../playwright.config';

export const ADMIN = {
  email: 'owner-e2e@example.com',
  name: 'Owner',
  password: 'owner e2e passphrase',
};

/** Recreates the e2e database and seeds the admin (the seed script applies migrations). */
export default async function globalSetup() {
  const url = new URL(E2E_DATABASE_URL);
  const dbName = url.pathname.slice(1);
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const client = new pg.Client({ connectionString: adminUrl.toString() });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await client.query(`CREATE DATABASE "${dbName}"`);
  await client.end();

  execFileSync(
    'pnpm',
    ['--filter', '@gvs/api', 'exec', 'tsx', '--conditions=@gvs/source', 'src/cli/seed-admin.ts'],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: E2E_DATABASE_URL,
        BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123456789',
        ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
        ADMIN_EMAIL: ADMIN.email,
        ADMIN_NAME: ADMIN.name,
        ADMIN_PASSWORD: ADMIN.password,
      },
    },
  );
}
