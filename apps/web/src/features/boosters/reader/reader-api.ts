import { useQuery } from '@tanstack/react-query';
import type { ReaderAnalysis, ReaderEntries, WordFamily } from '@gvs/shared';
import { api } from '@/lib/api';

export const analysisKey = (userId: string, run: number) => ['reader', userId, run] as const;

/** The key holds a number, not the text. Leaving the page drops the result; coming back asks again. */
export const useAnalysis = (userId: string, run: number, text: string, enabled: boolean) =>
  useQuery({
    queryKey: analysisKey(userId, run),
    queryFn: () => api<ReaderAnalysis>('POST', '/api/boosters/reader/analyse', { text }),
    enabled,
    staleTime: Infinity,
    gcTime: 0,
  });

/** Contains "already in your decks", so it is refreshed together with the notes. */
export const useEntries = (entryIds: string[] | undefined) =>
  useQuery({
    queryKey: ['notes', 'reader-entries', entryIds],
    queryFn: () => api<ReaderEntries>('POST', '/api/boosters/reader/entries', { entryIds }),
    enabled: Boolean(entryIds?.length),
  });

export type FamilyTarget = { noteId: string } | { entryId: string } | { lemma: string };
export const useWordFamily = (target: FamilyTarget, enabled = true) =>
  useQuery({
    queryKey: ['notes', 'family', target],
    queryFn: () =>
      api<WordFamily>('GET', `/api/boosters/families?${new URLSearchParams({ ...target })}`),
    enabled,
  });
