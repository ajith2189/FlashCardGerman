/**
 * What the service worker does with the few API requests it handles. Everything else under /api goes straight to the
 * network and is never stored. Pure functions with injected effects, so that they can be tested without a worker.
 */
import type { Me, UserSettings } from '@gvs/shared';
import type { Identity } from './session';

export interface WorkerDeps {
  fetch: (request: Request | string, init?: RequestInit) => Promise<Response>;
  readIdentity: () => Promise<Identity | null>;
  writeIdentity: (identity: Omit<Identity, 'key'>) => Promise<void>;
  clearIdentity: () => Promise<void>;
  purgeUser: (userId: string, opts: { keepUnsent: boolean }) => Promise<void>;
  purgeOtherUsers: (userId: string) => Promise<void>;
  /** Tells open pages who is signed in (null: nobody). */
  announce: (userId: string | null) => Promise<void>;
  /** The stored copy of a media file of this user. */
  storedMedia: (userId: string, assetId: string) => Promise<Response | undefined>;
  timeoutMs: number;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

/** Gateway errors: the proxy is up but the app behind it is not. */
const isUnreachable = (res: Response) => [502, 503, 504].includes(res.status);

async function orTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TypeError('Timed out')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Delivers a sign-out that was requested without a connection. False: it still could not be delivered. */
async function finishSignOut(d: WorkerDeps): Promise<boolean> {
  try {
    const res = await d.fetch('/api/auth/sign-out', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!res.ok && res.status !== 401) return false;
  } catch {
    return false;
  }
  await d.clearIdentity();
  return true;
}

/** GET /api/me: network first. Offline, the last signed-in user can open the app; nobody else can. */
export async function handleMe(d: WorkerDeps, request: Request): Promise<Response> {
  const identity = await d.readIdentity();
  if (identity?.signOutPending && !(await finishSignOut(d)))
    return json({ title: 'Unauthorized', status: 401, detail: 'Please sign in.' }, 401);

  const fromNetwork = async (): Promise<Response> => {
    const res = await d.fetch(request);
    if (isUnreachable(res)) throw new TypeError('The app is not running');
    if (res.ok) {
      const me = (await res.clone().json()) as Me;
      const before = await d.readIdentity();
      if (before?.me?.id !== me.id) await d.purgeOtherUsers(me.id);
      await d.writeIdentity({
        me,
        settings: before?.me?.id === me.id ? before.settings : null,
      });
      await d.announce(me.id);
    } else if (res.status === 401) {
      // Expired, or signed out from another device: the words must not stay readable here. Unsent answers are kept.
      const userId = (await d.readIdentity())?.me?.id;
      await d.clearIdentity();
      await d.announce(null);
      if (userId) await d.purgeUser(userId, { keepUnsent: true });
    }
    return res;
  };
  const me = identity?.signOutPending ? null : identity?.me;
  if (!me) return fromNetwork();
  try {
    return await orTimeout(fromNetwork(), d.timeoutMs);
  } catch {
    // Read again: the user may have signed out while this request was waiting.
    const current = await d.readIdentity();
    return current?.me?.id === me.id ? json(me) : Response.error();
  }
}

/** /api/me/settings: keeps the last known settings of the current user for offline use. */
export async function handleSettings(d: WorkerDeps, request: Request): Promise<Response> {
  const before = await d.readIdentity();
  const userId = before?.me?.id;
  const fromNetwork = async () => {
    const res = await d.fetch(request);
    if (isUnreachable(res)) throw new TypeError('The app is not running');
    if (res.ok && userId) {
      const settings = (await res.clone().json()) as UserSettings;
      const now = await d.readIdentity();
      if (now?.me?.id === userId) await d.writeIdentity({ me: now.me, settings });
    }
    return res;
  };
  if (request.method !== 'GET' || !before?.settings) return fromNetwork();
  try {
    return await orTimeout(fromNetwork(), d.timeoutMs);
  } catch {
    return json(before.settings);
  }
}

/** Sign-out: the local data goes in any case, also when the server cannot be told right now. */
export async function handleSignOut(d: WorkerDeps, request: Request): Promise<Response> {
  const userId = (await d.readIdentity())?.me?.id;
  const forget = async (signOutPending: boolean) => {
    if (signOutPending) await d.writeIdentity({ me: null, settings: null, signOutPending });
    else await d.clearIdentity();
    await d.announce(null); // open pages let go of the storage first
    if (userId) await d.purgeUser(userId, { keepUnsent: true });
  };
  try {
    const res = await d.fetch(request);
    // Any other answer (too many requests, server error) means that the session still exists: it is ended later.
    await forget(!(res.ok || res.status === 401));
    return res;
  } catch {
    await forget(true);
    return Response.error();
  }
}

/** Requests that end the session as a side effect: account deletion and "sign out everywhere". */
export async function handleSessionEnd(
  d: WorkerDeps,
  request: Request,
  opts: { accountDeleted: boolean },
): Promise<Response> {
  const body = opts.accountDeleted
    ? null
    : await request
        .clone()
        .json()
        .catch(() => null);
  const userId = (await d.readIdentity())?.me?.id;
  const res = await d.fetch(request);
  if (res.ok && (body as { keepCurrent?: boolean } | null)?.keepCurrent !== true) {
    await d.clearIdentity();
    await d.announce(null);
    if (userId) await d.purgeUser(userId, { keepUnsent: !opts.accountDeleted });
  }
  return res;
}

/** A new session replaces whatever was remembered, including a sign-out that was never delivered. */
export async function handleSignIn(d: WorkerDeps, request: Request): Promise<Response> {
  const res = await d.fetch(request);
  if (res.ok) await d.clearIdentity();
  return res;
}

/**
 * Audio and images: the device's own copy if the current user has one, else the network. Nothing is stored here;
 * only the download in the app does that, after the licence check.
 */
export async function handleMedia(
  d: WorkerDeps,
  request: Request,
  assetId: string,
): Promise<Response> {
  if (request.cache !== 'reload') {
    const userId = (await d.readIdentity())?.me?.id;
    const stored = userId ? await d.storedMedia(userId, assetId) : undefined;
    if (stored) return partialResponse(stored, request.headers.get('range'));
  }
  return d.fetch(request);
}

/** Safari plays audio only when range requests are answered with 206. */
export async function partialResponse(stored: Response, range: string | null): Promise<Response> {
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (!m || (m[1] === '' && m[2] === '')) return stored;
  const bytes = await stored.arrayBuffer();
  const size = bytes.byteLength;
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  const type = stored.headers.get('Content-Type') ?? 'application/octet-stream';
  if (start >= size || start > end)
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(bytes.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1),
    },
  });
}
