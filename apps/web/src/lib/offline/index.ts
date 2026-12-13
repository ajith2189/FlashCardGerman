/**
 * Offline entry point. Owner: offline stream (docs/OWNERSHIP.md). `initOffline()` is called once from main.tsx.
 * The stub registers nothing; Wave 3 registers the service worker, opens the IndexedDB (Dexie) store and starts
 * the review sync.
 */
export function initOffline(): void {
  // intentionally empty until Phase 6
}
