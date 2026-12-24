/// <reference lib="webworker" />
/**
 * Service worker. Owner: offline stream (docs/OWNERSHIP.md).
 *
 * - App shell: the build's own files are precached and every page navigation gets index.html, so the app opens
 *   without a connection. API paths are excluded.
 * - API: responses are never put into a cache. The only things kept are the signed-in user's profile and settings (in
 *   IndexedDB, removed on sign-out), so the app can start offline as that user. See lib/offline/sw-routes.ts.
 * - Media: served from the user's own cache if the app stored a licensed copy there; nothing is cached here.
 * - No Background Sync (missing on iOS): the page syncs in the foreground.
 */
import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { mediaPath } from './lib/offline/project';
import {
  clearIdentity,
  mediaCacheName,
  purgeOtherUsers,
  purgeUser,
  readIdentity,
  writeIdentity,
} from './lib/offline/session';
import {
  handleMe,
  handleMedia,
  handleSessionEnd,
  handleSettings,
  handleSignIn,
  handleSignOut,
  type WorkerDeps,
} from './lib/offline/sw-routes';

declare const self: ServiceWorkerGlobalScope;

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }),
);

// The first installation takes control at once; an update waits until the user agrees to reload.
clientsClaim();
self.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | null)?.type === 'SKIP_WAITING') void self.skipWaiting();
});

const deps: WorkerDeps = {
  fetch: (request, init) => fetch(request, init),
  readIdentity,
  writeIdentity,
  clearIdentity,
  purgeUser,
  purgeOtherUsers,
  announce: async (userId) => {
    for (const client of await self.clients.matchAll({ type: 'window' }))
      client.postMessage({ type: 'gvs-identity', userId });
  },
  storedMedia: async (userId, assetId) =>
    (await caches.has(mediaCacheName(userId)))
      ? (await caches.open(mediaCacheName(userId))).match(mediaPath(assetId))
      : undefined,
  timeoutMs: 6000,
};

const MEDIA = /^\/api\/(?:media\/([^/]+)\/file|sync\/media\/([^/]+))$/;

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const route = `${request.method} ${url.pathname}`;
  const media = request.method === 'GET' ? MEDIA.exec(url.pathname) : null;
  if (media) event.respondWith(handleMedia(deps, request, (media[1] ?? media[2])!));
  else if (route === 'GET /api/me') event.respondWith(handleMe(deps, request));
  else if (url.pathname === '/api/me/settings') event.respondWith(handleSettings(deps, request));
  else if (route === 'POST /api/auth/sign-out') event.respondWith(handleSignOut(deps, request));
  else if (route === 'POST /api/session' || route === 'POST /api/invites/redeem')
    event.respondWith(handleSignIn(deps, request));
  else if (route === 'DELETE /api/me')
    event.respondWith(handleSessionEnd(deps, request, { accountDeleted: true }));
  else if (route === 'POST /api/me/sessions/revoke-all')
    event.respondWith(handleSessionEnd(deps, request, { accountDeleted: false }));
});
