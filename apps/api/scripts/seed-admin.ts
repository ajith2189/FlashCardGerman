/**
 * Creates the first admin account. Usage:
 *   ADMIN_EMAIL=you@example.com ADMIN_NAME="You" ADMIN_PASSWORD='long passphrase' pnpm seed:admin
 * Refuses to run if an admin already exists (use the app's invite flow instead).
 */
import { eq } from 'drizzle-orm';
import { registerWithInviteSchema } from '@gvs/shared';
import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { user } from '../src/db/schema.js';
import { createAuth } from '../src/auth/auth.js';
import { createInviteService } from '../src/services/invites.js';
import { registerWithInvite } from '../src/services/registration.js';

const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL);
try {
  await runMigrations(db);
  const [existing] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.role, 'admin'))
    .limit(1);
  if (existing) {
    console.error('An admin already exists. Create further accounts with invites in the app.');
    process.exitCode = 1;
  } else {
    const invites = createInviteService(db);
    const auth = createAuth(db, config);
    const invite = await invites.create(null, {
      role: 'admin',
      expiresInDays: 1,
      note: 'initial admin (seed script)',
    });
    const input = registerWithInviteSchema.parse({
      code: invite.code,
      name: process.env.ADMIN_NAME ?? 'Admin',
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
    });
    const result = await registerWithInvite({ db, auth, invites }, input);
    console.log(`Admin created: ${input.email} (id ${result.userId})`);
  }
} finally {
  await pool.end();
}
