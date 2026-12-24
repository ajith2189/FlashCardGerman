/**
 * Offline entry point. Owner: offline stream (docs/OWNERSHIP.md). `initOffline()` is called once from main.tsx: it
 * registers the service worker and keeps the sync engine of the signed-in user running.
 */
import { createDexieStore, UserDb } from './dexie-store';
import { OfflineEngine } from './engine';
import { createMediaCache, purgeOtherUsers, purgeUser, readIdentity } from './session';
import { createSyncApi } from './sync-api';

let engine: OfflineEngine | null = null;

const supported = () => typeof indexedDB !== 'undefined' && typeof caches !== 'undefined';

/**
 * The engine of this user, created on first use; the previous user's one is stopped. Null when the browser has no
 * storage for it (then answers are sent directly, as before).
 */
export function engineFor(userId: string): OfflineEngine | null {
  if (!supported()) return null;
  if (engine?.userId === userId) return engine;
  engine?.stop();
  engine = new OfflineEngine({
    userId,
    store: createDexieStore(new UserDb(userId)),
    api: createSyncApi(userId),
    media: createMediaCache(userId),
    lock: (task) =>
      'locks' in navigator ? navigator.locks.request(`gvs-sync-${userId}`, task) : task(),
  });
  void purgeOtherUsers(userId).catch((err) => console.error('Local clean-up failed', err));
  engine.start();
  return engine;
}

/**
 * For the sign-out button: sends what is still waiting, then removes this user's data from the device. The service
 * worker does the same clean-up when it sees the sign-out request; this also covers pages it does not control.
 */
export async function forgetLocalUser(opts: { accountDeleted?: boolean } = {}): Promise<void> {
  const current = engine;
  if (!current) return;
  engine = null;
  await current.flush();
  current.stop();
  if (opts.accountDeleted) localStorage.removeItem(`gvs.weekly-report-hidden.${current.userId}`);
  await purgeUser(current.userId, { keepUnsent: !opts.accountDeleted });
}

// ---- service worker -------------------------------------------------------------------------------

let waiting: ServiceWorker | null = null;
const updateListeners = new Set<() => void>();

export const subscribeToUpdate = (fn: () => void) => {
  updateListeners.add(fn);
  return () => void updateListeners.delete(fn);
};
export const isUpdateReady = () => waiting !== null;

/** Activates the new version and reloads. Only on the user's request, never in the middle of a session. */
export function applyUpdate(): void {
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
    once: true,
  });
  waiting?.postMessage({ type: 'SKIP_WAITING' });
}

async function registerWorker(): Promise<void> {
  const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  const announce = () => {
    // Without a controller this is the first installation, not an update.
    waiting = navigator.serviceWorker.controller ? registration.waiting : null;
    for (const l of updateListeners) l();
  };
  announce();
  registration.addEventListener('updatefound', () =>
    registration.installing?.addEventListener('statechange', announce),
  );
}

/** The order matters: the worker keeps settings only for a user it knows. */
async function introduceUser(): Promise<void> {
  if ((await fetch('/api/me')).ok) await fetch('/api/me/settings');
}

export function initOffline(): void {
  if (!supported()) return;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
      const data = event.data as { type?: string; userId?: string | null } | null;
      if (data?.type !== 'gvs-identity') return;
      if (data.userId) engineFor(data.userId);
      else {
        engine?.stop();
        engine = null;
      }
    });
    // On the first visit the user may have signed in before the worker took control. It learns who that is from the
    // answers it handles, so ask again; otherwise the app could not open offline until the next online visit.
    if (!navigator.serviceWorker.controller)
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => void introduceUser().catch(() => undefined), // no connection: the next visit does it
        { once: true },
      );
    // The development server does not build a worker.
    if (import.meta.env.PROD)
      void registerWorker().catch((err) => console.error('No offline support', err));
  }
  void readIdentity()
    .then((identity) => {
      if (identity?.me && !identity.signOutPending) engineFor(identity.me.id);
    })
    .catch((err) => console.error('Offline data cannot be read', err));
}
