import { createContext, useContext } from 'react';
import type { UnavailableMedia } from './project';

/** Media that cannot be shown or played right now. Empty while there is a connection. */
export const UnavailableMediaContext = createContext<Record<string, UnavailableMedia>>({});

export function useUnavailableMedia(assetId: string | null): UnavailableMedia | null {
  const all = useContext(UnavailableMediaContext);
  return assetId ? (all[assetId] ?? null) : null;
}
