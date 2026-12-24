import { useSyncExternalStore } from 'react';
import { useMe } from '../auth';
import type { OfflineEngine, SyncStatus } from './engine';
import { engineFor, isUpdateReady, subscribeToUpdate } from './index';

/** The offline engine of the signed-in user, or null when this browser cannot store anything. */
export function useOfflineEngine(): OfflineEngine | null {
  const me = useMe();
  return me.data ? engineFor(me.data.id) : null;
}

const never = () => () => {};
const none = () => null;

export function useSyncStatus(engine: OfflineEngine | null): SyncStatus | null {
  return useSyncExternalStore<SyncStatus | null>(
    engine?.subscribe ?? never,
    engine?.getStatus ?? none,
  );
}

export const useUpdateReady = () => useSyncExternalStore(subscribeToUpdate, isUpdateReady);
