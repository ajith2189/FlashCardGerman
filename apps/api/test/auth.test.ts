import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { account, invite, user } from '../src/db/schema.js';
import { resetPassword } from '../src/services/reset-password.js';
import { createTestContext } from './helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

describe('invite-only registration', () => {
  it('registers with a valid invite, signs in, and stores an Argon2id hash', async () => {
    const { agent, id } = await ctx.createUser();
    const me = await agent.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.body.role).toBe('member');
    const [cred] = await ctx.db.select().from(account).where(eq(account.userId, id));
    expect(cred?.password).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('rejects a reused invite (single use)', async () => {
    const inv = await ctx.invites.create(null, { role: 'member', expiresInDays: 1 });
    const body = { code: inv.code, name: 'A', password: 'a long test passphrase' };
    const first = await request(ctx.app)
      .post('/api/invites/redeem')
      .send({ ...body, email: `a-${Date.now()}@x.dev` });
    expect(first.status).toBe(201);
    const second = await request(ctx.app)
      .post('/api/invites/redeem')
      .send({ ...body, email: `b-${Date.now()}@x.dev` });
    expect(second.status).toBe(400);
  });

  it('lets only one of two concurrent registrations use an invite', async () => {
    const inv = await ctx.invites.create(null, { role: 'member', expiresInDays: 1 });
    const send = (n: number) =>
      request(ctx.app)
        .post('/api/invites/redeem')
        .send({
          code: inv.code,
          name: 'C',
          email: `c${n}-${Date.now()}@x.dev`,
          password: 'a long test passphrase',
        });
    const results = await Promise.all([send(1), send(2), send(3)]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });

  it('rejects expired and revoked invites', async () => {
    const inv = await ctx.invites.create(null, { role: 'member', expiresInDays: 1 });
    await ctx.db
      .update(invite)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invite.id, inv.id));
    const res = await request(ctx.app)
      .post('/api/invites/redeem')
      .send({
        code: inv.code,
        name: 'E',
        email: `e-${Date.now()}@x.dev`,
        password: 'a long test passphrase',
      });
    expect(res.status).toBe(400);

    const inv2 = await ctx.invites.create(null, { role: 'member', expiresInDays: 1 });
    await ctx.invites.revoke(inv2.id);
    expect(
      (await request(ctx.app).post('/api/invites/check').send({ code: inv2.code })).body.valid,
    ).toBe(false);
  });

  it('releases the invite when registration fails (duplicate email)', async () => {
    const existing = await ctx.createUser();
    const inv = await ctx.invites.create(null, { role: 'member', expiresInDays: 1 });
    const res = await request(ctx.app).post('/api/invites/redeem').send({
      code: inv.code,
      name: 'D',
      email: existing.email,
      password: 'a long test passphrase',
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(
      (await request(ctx.app).post('/api/invites/check').send({ code: inv.code })).body.valid,
    ).toBe(true);
  });

  it('blocks public sign-up through Better Auth', async () => {
    const res = await request(ctx.app)
      .post('/api/auth/sign-up/email')
      .send({ name: 'X', email: `x-${Date.now()}@x.dev`, password: 'a long test passphrase' });
    expect(res.status).toBe(404);
    const [row] = await ctx.db.select().from(user).where(eq(user.name, 'X'));
    expect(row).toBeUndefined();
  });

  it('assigns the admin role from an admin invite', async () => {
    const { agent } = await ctx.createUser('admin');
    expect((await agent.get('/api/me')).body.role).toBe('admin');
  });
});

describe('sessions and login', () => {
  it('signs in with email/password and rejects a wrong password', async () => {
    const u = await ctx.createUser();
    const bad = await request(ctx.app)
      .post('/api/session')
      .send({ email: u.email, password: 'wrong password!!' });
    expect(bad.status).toBe(401);
    const agent = request.agent(ctx.app);
    const ok = await agent.post('/api/session').send({ email: u.email, password: u.password });
    expect(ok.status).toBe(200);
    expect(ok.headers['set-cookie']?.[0]).toMatch(/HttpOnly/i);
    expect(ok.headers['set-cookie']?.[0]).toMatch(/SameSite=Lax/i);
    expect((await agent.get('/api/me')).status).toBe(200);
  });

  it('never returns the session token in a response body', async () => {
    const u = await ctx.createUser();
    const res = await request(ctx.app)
      .post('/api/session')
      .send({ email: u.email, password: u.password });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/token/i);
    expect(res.body.email).toBe(u.email);
  });

  it("closes Better Auth's HTTP endpoints except sign-out", async () => {
    const u = await ctx.createUser();
    expect((await u.agent.get('/api/auth/get-session')).status).toBe(404);
    expect((await u.agent.get('/api/auth/list-sessions')).status).toBe(404);
    expect(
      (
        await request(ctx.app)
          .post('/api/auth/sign-in/email')
          .send({ email: u.email, password: u.password })
      ).status,
    ).toBe(404);
    const out = await u.agent.post('/api/auth/sign-out').send({});
    expect(out.status).toBe(200);
    expect((await u.agent.get('/api/me')).status).toBe(401);
  });

  it('requires authentication for /api/me', async () => {
    expect((await request(ctx.app).get('/api/me')).status).toBe(401);
  });

  it('signs out everywhere', async () => {
    const u = await ctx.createUser();
    const second = request.agent(ctx.app);
    await second.post('/api/session').send({ email: u.email, password: u.password });
    const list = await u.agent.get('/api/me/sessions');
    expect(list.body).toHaveLength(2);
    const res = await u.agent.post('/api/me/sessions/revoke-all').send({});
    expect(res.body.revoked).toBe(2);
    expect((await u.agent.get('/api/me')).status).toBe(401);
    expect((await second.get('/api/me')).status).toBe(401);
  });

  it('changes the password and revokes other sessions', async () => {
    const u = await ctx.createUser();
    const other = request.agent(ctx.app);
    await other.post('/api/session').send({ email: u.email, password: u.password });
    const res = await u.agent.post('/api/me/password').send({
      currentPassword: u.password,
      newPassword: 'another long passphrase',
      revokeOtherSessions: true,
    });
    expect(res.status).toBe(204);
    expect((await other.get('/api/me')).status).toBe(401);
    expect((await u.agent.get('/api/me')).status).toBe(200);
    const login = await request(ctx.app)
      .post('/api/session')
      .send({ email: u.email, password: 'another long passphrase' });
    expect(login.status).toBe(200);
  });

  it('rejects a password change with the wrong current password', async () => {
    const u = await ctx.createUser();
    const res = await u.agent
      .post('/api/me/password')
      .send({ currentPassword: 'not my password', newPassword: 'another long passphrase' });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe('admin invites', () => {
  it('lets admins create, list and revoke invites; the code is shown only once', async () => {
    const { agent } = await ctx.createUser('admin');
    const created = await agent
      .post('/api/admin/invites')
      .send({ role: 'member', expiresInDays: 3 });
    expect(created.status).toBe(201);
    expect(created.body.code).toEqual(expect.any(String));
    const list = await agent.get('/api/admin/invites');
    const item = list.body.find((i: { id: string }) => i.id === created.body.id);
    expect(item.status).toBe('active');
    expect(item.code).toBeUndefined();
    expect((await agent.delete(`/api/admin/invites/${created.body.id}`)).status).toBe(204);
  });

  it('forbids members from managing invites', async () => {
    const { agent } = await ctx.createUser('member');
    expect((await agent.post('/api/admin/invites').send({})).status).toBe(403);
    expect((await agent.get('/api/admin/invites')).status).toBe(403);
  });
});

describe('security middleware', () => {
  it('blocks cross-site state-changing requests (Fetch Metadata)', async () => {
    const u = await ctx.createUser();
    const res = await u.agent
      .patch('/api/me/settings')
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ audioRate: 1.2 });
    expect(res.status).toBe(403);
  });

  it('blocks a foreign Origin when Fetch Metadata is absent', async () => {
    const u = await ctx.createUser();
    const res = await u.agent
      .patch('/api/me/settings')
      .set('Origin', 'https://evil.example')
      .send({ audioRate: 1.2 });
    expect(res.status).toBe(403);
  });

  it('requires JSON bodies', async () => {
    const u = await ctx.createUser();
    const res = await u.agent
      .patch('/api/me/settings')
      .set('Content-Type', 'text/plain')
      .send('audioRate=1.2');
    expect(res.status).toBe(415);
  });

  it('sets security headers and no-store on API responses', async () => {
    const res = await request(ctx.app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns RFC 9457 problem details for validation errors', async () => {
    const u = await ctx.createUser();
    const res = await u.agent.patch('/api/me/settings').send({ desiredRetention: 5 });
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body.errors[0].path).toBe('desiredRetention');
  });
});

describe('forgotten password (command on the server)', () => {
  it('sets a new password, ends every session, and leaves other accounts alone', async () => {
    const anna = await ctx.createUser();
    const ben = await ctx.createUser();
    const password = await resetPassword(ctx.db, ` ${anna.email.toUpperCase()} `);
    expect(password).toMatch(/^[\w-]{16}$/);
    expect((await anna.agent.get('/api/me')).status).toBe(401);
    expect((await ben.agent.get('/api/me')).status).toBe(200);
    const signIn = (p: string) =>
      request(ctx.app).post('/api/session').send({ email: anna.email, password: p });
    expect((await signIn(anna.password)).status).toBe(401);
    expect((await signIn(password!)).status).toBe(200);
    expect(await resetPassword(ctx.db, 'nobody@example.com')).toBeNull();
  });
});
