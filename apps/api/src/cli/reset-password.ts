/**
 * For somebody who forgot the password: prints a new random one, which should be changed after signing in.
 *   Dev:    pnpm reset:password you@example.com
 *   Docker: docker compose exec api node dist/cli/reset-password.js you@example.com
 */
import { createDb } from '../db/client.js';
import { resetPassword } from '../services/reset-password.js';

const email = process.argv[2];
const url = process.env.DATABASE_URL;
if (!email || !url) {
  console.error('Usage: reset-password <email>   (DATABASE_URL must be set)');
  process.exit(1);
}
const { db, pool } = createDb(url);
try {
  const password = await resetPassword(db, email);
  if (password) {
    console.log(`New password: ${password}`);
    console.log('All devices were signed out. Change it under Settings → Account & security.');
  } else {
    console.error('There is no account with this email address.');
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
