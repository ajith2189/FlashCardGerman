import { afterAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { session, user, userSettings } from '../src/db/schema.js';
import { createTestContext } from './helpers.js';

/** Proves that one user can never read or modify another user's data (MASTER_PROMPT §2). */
const ctx = createTestContext();
afterAll(() => ctx.close());

describe('cross-user data isolation', () => {
  it('keeps settings per user', async () => {
    const alice = await ctx.createUser();
    const bob = await ctx.createUser();
    await alice.agent
      .patch('/api/me/settings')
      .send({ desiredRetention: 0.85, swipeLeft: 'again' });
    const bobs = await bob.agent.get('/api/me/settings');
    expect(bobs.body.desiredRetention).toBe(0.9);
    expect(bobs.body.swipeLeft).toBe('hard');
  });

  it("cannot see or revoke another user's sessions", async () => {
    const alice = await ctx.createUser();
    const bob = await ctx.createUser();
    const [aliceSession] = await ctx.db.select().from(session).where(eq(session.userId, alice.id));
    const list = await bob.agent.get('/api/me/sessions');
    expect(list.body.map((s: { id: string }) => s.id)).not.toContain(aliceSession!.id);
    const res = await bob.agent.delete(`/api/me/sessions/${aliceSession!.id}`);
    expect(res.status).toBe(404);
    expect((await alice.agent.get('/api/me')).status).toBe(200);
  });

  it("sign out everywhere only affects the caller's sessions", async () => {
    const alice = await ctx.createUser();
    const bob = await ctx.createUser();
    await bob.agent.post('/api/me/sessions/revoke-all').send({});
    expect((await alice.agent.get('/api/me')).status).toBe(200);
  });

  it('account deletion removes only the caller and their data', async () => {
    const alice = await ctx.createUser();
    const bob = await ctx.createUser();
    await alice.agent.patch('/api/me/settings').send({ audioRate: 1.1 });
    const wrong = await alice.agent.delete('/api/me').send({ password: 'not the password' });
    expect(wrong.status).toBe(403);
    const res = await alice.agent.delete('/api/me').send({ password: alice.password });
    expect(res.status).toBe(204);
    expect(await ctx.db.select().from(user).where(eq(user.id, alice.id))).toHaveLength(0);
    expect(
      await ctx.db.select().from(userSettings).where(eq(userSettings.userId, alice.id)),
    ).toHaveLength(0);
    expect(await ctx.db.select().from(session).where(eq(session.userId, alice.id))).toHaveLength(0);
    expect((await bob.agent.get('/api/me')).status).toBe(200);
  });
});
