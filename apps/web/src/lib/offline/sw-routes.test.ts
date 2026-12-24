import { describe, expect, it } from 'vitest';
import { defaultUserSettings, type Me } from '@gvs/shared';
import type { Identity } from './session';
import {
  handleMe,
  handleMedia,
  handleSessionEnd,
  handleSettings,
  handleSignIn,
  handleSignOut,
  partialResponse,
  type WorkerDeps,
} from './sw-routes';

const me = (id: string): Me => ({
  id,
  name: id,
  email: `${id}@example.com`,
  role: 'member',
  createdAt: '2026-01-01T00:00:00.000Z',
});
const ok = (body: unknown) => () => Promise.resolve(Response.json(body));
const down = () => Promise.reject(new TypeError('Failed to fetch'));
const status = (n: number) => () => Promise.resolve(new Response(null, { status: n }));
const request = (path: string, init?: RequestInit) =>
  new Request(new URL(path, 'http://localhost'), init);

function setup(identity: Omit<Identity, 'key'> | null, answer: () => Promise<Response>) {
  const state = { identity: identity ? { key: 'current' as const, ...identity } : null, answer };
  const log: string[] = [];
  const deps: WorkerDeps = {
    fetch: async (r) => {
      log.push(`fetch ${typeof r === 'string' ? r : new URL(r.url).pathname}`);
      return state.answer();
    },
    readIdentity: async () => state.identity,
    writeIdentity: async (i) => void (state.identity = { key: 'current', ...i }),
    clearIdentity: async () => void (state.identity = null),
    purgeUser: async (id, o) => void log.push(`purge ${id} keepUnsent=${o.keepUnsent}`),
    purgeOtherUsers: async (id) => void log.push(`purge others than ${id}`),
    announce: async (id) => void log.push(`announce ${id}`),
    storedMedia: async (userId, id) =>
      userId === 'a' && id === 'song'
        ? new Response('0123456789', { headers: { 'Content-Type': 'audio/mpeg' } })
        : undefined,
    timeoutMs: 20,
  };
  return { deps, state, log };
}
const known = (id: string) => ({ me: me(id), settings: defaultUserSettings });

describe('GET /api/me', () => {
  it('remembers the user and lets only that user in when offline', async () => {
    const t = setup(null, ok(me('a')));
    await handleMe(t.deps, request('/api/me'));
    expect(t.state.identity).toMatchObject({ me: { id: 'a' }, settings: null });
    expect(t.log).toContain('announce a');
    for (const answer of [down, status(503), () => new Promise<Response>(() => {})]) {
      t.state.answer = answer;
      expect(await (await handleMe(t.deps, request('/api/me'))).json()).toEqual(me('a'));
    }
    const stranger = setup(null, down);
    await expect(handleMe(stranger.deps, request('/api/me'))).rejects.toThrow();
  });

  it('deletes the data of everybody else when the user changes, and forgets their settings', async () => {
    const t = setup(known('a'), ok(me('b')));
    await handleMe(t.deps, request('/api/me'));
    expect(t.log).toEqual(['fetch /api/me', 'purge others than b', 'announce b']);
    expect(t.state.identity).toMatchObject({ me: { id: 'b' }, settings: null });
  });

  it('locks the app when the session has ended, and keeps only unsent answers', async () => {
    const t = setup(known('a'), status(401));
    expect((await handleMe(t.deps, request('/api/me'))).status).toBe(401);
    expect(t.state.identity).toBeNull();
    // Also after "sign out everywhere" on another device: the words must not stay readable here.
    expect(t.log).toEqual(['fetch /api/me', 'announce null', 'purge a keepUnsent=true']);
  });
});

describe('settings', () => {
  it('serves the last settings offline and never stores them for another user', async () => {
    const mine = { ...defaultUserSettings, swipeLeft: 'again' as const };
    const t = setup(known('a'), ok(mine));
    await handleSettings(t.deps, request('/api/me/settings'));
    t.state.answer = down;
    expect(await (await handleSettings(t.deps, request('/api/me/settings'))).json()).toEqual(mine);
    await expect(
      handleSettings(t.deps, request('/api/me/settings', { method: 'PATCH', body: '{}' })),
    ).rejects.toThrow();
    t.state.answer = async () => {
      t.state.identity = { key: 'current', me: me('b'), settings: null }; // switched meanwhile
      return Response.json(mine);
    };
    await handleSettings(t.deps, request('/api/me/settings'));
    expect(t.state.identity!.settings).toBeNull();
  });
});

describe('end of a session', () => {
  const signOut = () => request('/api/auth/sign-out', { method: 'POST', body: '{}' });

  it('removes local data on sign-out, keeping only unsent answers', async () => {
    const t = setup(known('a'), ok({}));
    await handleSignOut(t.deps, signOut());
    expect(t.log).toEqual(['fetch /api/auth/sign-out', 'announce null', 'purge a keepUnsent=true']);
    expect(t.state.identity).toBeNull();
  });

  it('signs out offline too and delivers it before the session can be used again', async () => {
    const t = setup(known('a'), down);
    await handleSignOut(t.deps, signOut());
    expect(t.log).toContain('purge a keepUnsent=true');
    expect((await handleMe(t.deps, request('/api/me'))).status).toBe(401);
    t.state.answer = status(200);
    t.log.length = 0;
    const calls = [Response.json({}), new Response(null, { status: 401 })];
    t.state.answer = async () => calls.shift()!;
    expect((await handleMe(t.deps, request('/api/me'))).status).toBe(401);
    expect(t.log.slice(0, 2)).toEqual(['fetch /api/auth/sign-out', 'fetch /api/me']);
    expect(t.state.identity).toBeNull();
  });

  it('delivers the sign-out later when the server refuses it, instead of leaving the session open', async () => {
    for (const code of [403, 429, 500]) {
      const t = setup(known('a'), status(code));
      await handleSignOut(t.deps, signOut());
      expect(t.state.identity).toMatchObject({ me: null, signOutPending: true });
      expect(t.log).toContain('purge a keepUnsent=true');
      expect((await handleMe(t.deps, request('/api/me'))).status).toBe(401);
    }
  });

  it('covers account deletion and "sign out everywhere"', async () => {
    const run = async (body: unknown, accountDeleted: boolean, answer = status(204)) => {
      const t = setup(known('a'), answer);
      const init = { method: 'POST', body: JSON.stringify(body) };
      await handleSessionEnd(t.deps, request('/api/me', init), { accountDeleted });
      return t.log.filter((l) => l.startsWith('purge'));
    };
    expect(await run({ password: 'x' }, true)).toEqual(['purge a keepUnsent=false']);
    expect(await run({ password: 'x' }, true, status(400))).toEqual([]);
    expect(await run({ keepCurrent: false }, false)).toEqual(['purge a keepUnsent=true']);
    expect(await run({ keepCurrent: true }, false)).toEqual([]);
  });

  it('a new sign-in cancels a sign-out that was never delivered', async () => {
    const t = setup({ me: null, settings: null, signOutPending: true }, status(200));
    await handleSignIn(t.deps, request('/api/session', { method: 'POST', body: '{}' }));
    expect(t.state.identity).toBeNull();
  });
});

describe('media', () => {
  it('serves only the current user’s own copy, everything else from the network', async () => {
    const t = setup(known('a'), ok('network'));
    const get = (id: string, init?: RequestInit) =>
      handleMedia(t.deps, request(`/api/media/${id}/file`, init), id).then((r) => r.text());
    expect(await get('song')).toBe('0123456789');
    expect(await get('other')).toBe('"network"');
    expect(await get('song', { cache: 'reload' })).toBe('"network"');
    t.state.identity = { key: 'current', ...known('b') };
    expect(await get('song')).toBe('"network"');
    t.state.identity = null;
    expect(await get('song')).toBe('"network"');
  });

  it.each([
    ['bytes=0-1', 206, '01', 'bytes 0-1/10'],
    ['bytes=7-', 206, '789', 'bytes 7-9/10'],
    ['bytes=-2', 206, '89', 'bytes 8-9/10'],
    ['bytes=5-99', 206, '56789', 'bytes 5-9/10'],
    ['bytes=10-', 416, '', 'bytes */10'],
    ['bytes=-', 200, '0123456789', null],
    [null, 200, '0123456789', null],
  ] as const)('answers range %s with %i', async (range, code, text, contentRange) => {
    const res = await partialResponse(new Response('0123456789'), range);
    expect([res.status, await res.text(), res.headers.get('content-range')]).toEqual([
      code,
      text,
      contentRange,
    ]);
  });
});
