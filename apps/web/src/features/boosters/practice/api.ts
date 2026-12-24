import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ArticleQuiz,
  BoosterResult,
  Confusables,
  GenderMastery,
  ListeningDrill,
  SaveConfusable,
  SavedConfusable,
} from '@gvs/shared';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { resultSender, type ResultSnapshot } from './result-sender';

const base = ['boosters', 'practice'] as const;
const confusablesKey = [...base, 'confusables'] as const;

/**
 * A round is loaded once per `run` and never replaced while it is being played. Without a connection the request
 * fails at once instead of waiting silently.
 */
const roundOptions = {
  staleTime: Infinity,
  gcTime: 0,
  refetchOnReconnect: false,
  networkMode: 'always',
} as const;

const roundQuery = (deckId: string, limit: number) => {
  const q = new URLSearchParams({ limit: String(limit) });
  if (deckId) q.set('deckId', deckId);
  return q.toString();
};

export const useArticleQuiz = (deckId: string, run: number) =>
  useQuery({
    ...roundOptions,
    queryKey: [...base, 'article-quiz', deckId, run],
    queryFn: () => api<ArticleQuiz>('GET', `/api/boosters/article-quiz?${roundQuery(deckId, 12)}`),
    enabled: run > 0,
  });

export const useListeningDrill = (deckId: string, run: number) =>
  useQuery({
    ...roundOptions,
    queryKey: [...base, 'listening', deckId, run],
    queryFn: () => api<ListeningDrill>('GET', `/api/boosters/listening?${roundQuery(deckId, 8)}`),
    enabled: run > 0,
  });

/** `sent` is part of the key: the figures are loaded again after answers have been stored. */
export const useGenderMastery = (sent: number) =>
  useQuery({
    queryKey: [...base, 'gender-mastery', sent],
    queryFn: () => api<GenderMastery>('GET', '/api/boosters/gender-mastery'),
    placeholderData: keepPreviousData,
    networkMode: 'always',
  });

const loadConfusables = (limit: number) =>
  api<Confusables>('GET', `/api/boosters/confusables?limit=${limit}`);

export const useConfusables = (limit: number) =>
  useQuery({
    queryKey: [...confusablesKey, limit],
    queryFn: () => loadConfusables(limit),
    placeholderData: keepPreviousData,
    networkMode: 'always',
  });

export const useConfusablesRound = (run: number) =>
  useQuery({
    ...roundOptions,
    queryKey: [...base, 'confusables-round', run],
    queryFn: () => loadConfusables(30),
  });

export function useSaveConfusable() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveConfusable) =>
      api<SavedConfusable>('PUT', '/api/boosters/confusables', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: confusablesKey }),
  });
}

const NOTHING: ResultSnapshot = { pending: 0, sent: 0 };
const noSubscription = () => () => {};

/** Stores answers in the background. Opening any practice page also sends what an earlier visit left behind. */
export function useResults() {
  const userId = useMe().data?.id;
  const sender = userId ? resultSender(userId) : null;
  const state = useSyncExternalStore(
    sender?.subscribe ?? noSubscription,
    sender?.getSnapshot ?? (() => NOTHING),
  );
  useEffect(() => void sender?.flush(), [sender]);

  const record = useCallback(
    (result: Omit<BoosterResult, 'clientResultId' | 'answeredAt'>) =>
      sender?.record({
        ...result,
        clientResultId: crypto.randomUUID(),
        answeredAt: new Date().toISOString(),
      }),
    [sender],
  );
  const flush = useCallback(() => void sender?.flush(), [sender]);
  return { ...state, record, flush };
}
