/// <reference lib="webworker" />
/**
 * Service worker. Owner: offline stream (docs/OWNERSHIP.md). Wave 3 replaces this stub with precaching of the
 * app shell, runtime caching rules (never blanket-cache /api/*; audio files only on explicit download) and
 * background sync of queued reviews.
 */
import { precacheAndRoute } from 'workbox-precaching';

declare const self: ServiceWorkerGlobalScope;
precacheAndRoute(self.__WB_MANIFEST);
