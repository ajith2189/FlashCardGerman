import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BulkAction,
  CreatedShareLink,
  Deck,
  DeckShare,
  DuplicateResult,
  Note,
  NoteList,
  ShareLink,
  SharedDeck,
} from '@gvs/shared';
import { api } from './api';

/** Request bodies: the server applies defaults and normalisation, so everything but the essentials is optional. */
export type DeckBody = {
  name: string;
  description?: string | null;
  tags?: string[];
  reverseEnabled?: boolean;
};
export type NoteBody = Record<string, unknown>;

export const decksKey = ['decks'] as const;
export const sharedDecksKey = ['shared-decks'] as const;

export type NoteFilters = {
  deckId?: string;
  q?: string;
  tag?: string;
  category?: string;
  cefr?: string;
  wordType?: string;
  state?: string;
  difficulty?: string;
  sort?: 'recent' | 'alpha';
  page?: number;
};

function toQuery(filters: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters))
    if (v !== undefined && v !== '') params.set(k, String(v));
  const s = params.toString();
  return s ? `?${s}` : '';
}

export const useDecks = () =>
  useQuery({ queryKey: decksKey, queryFn: () => api<Deck[]>('GET', '/api/decks') });

export const useDeck = (id: string | undefined) =>
  useQuery({
    queryKey: ['deck', id],
    queryFn: () => api<Deck>('GET', `/api/decks/${id}`),
    enabled: Boolean(id),
  });

export const useNotes = (filters: NoteFilters, opts: { shared?: boolean } = {}) =>
  useQuery({
    queryKey: ['notes', opts.shared ? 'shared' : 'own', filters],
    queryFn: () => {
      const { deckId, ...rest } = filters;
      const path = opts.shared ? `/api/shared-decks/${deckId}/notes` : '/api/notes';
      return api<NoteList>('GET', `${path}${toQuery(opts.shared ? rest : filters)}`);
    },
    placeholderData: keepPreviousData,
    enabled: !opts.shared || Boolean(filters.deckId),
  });

export const useNote = (id: string | undefined) =>
  useQuery({
    queryKey: ['note', id],
    queryFn: () => api<Note>('GET', `/api/notes/${id}`),
    enabled: Boolean(id),
  });

export const useSharedDecks = () =>
  useQuery({
    queryKey: sharedDecksKey,
    queryFn: () => api<SharedDeck[]>('GET', '/api/shared-decks'),
  });

export const useSharedDeck = (id: string | undefined) =>
  useQuery({
    queryKey: ['shared-deck', id],
    queryFn: () => api<SharedDeck>('GET', `/api/shared-decks/${id}`),
    enabled: Boolean(id),
  });

export async function checkDuplicates(lemma: string): Promise<DuplicateResult> {
  return api<DuplicateResult>('GET', `/api/notes/duplicates${toQuery({ lemma })}`);
}

/** Invalidate everything that depends on decks / notes / cards. */
export function useInvalidateContent() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: decksKey }),
      qc.invalidateQueries({ queryKey: ['deck'] }),
      qc.invalidateQueries({ queryKey: ['notes'] }),
      qc.invalidateQueries({ queryKey: ['note'] }),
    ]);
}

export function useDeckMutations() {
  const invalidate = useInvalidateContent();
  const qc = useQueryClient();
  return {
    create: useMutation({
      mutationFn: (input: DeckBody) => api<Deck>('POST', '/api/decks', input),
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({ id, ...patch }: Partial<DeckBody> & { id: string }) =>
        api<Deck>('PATCH', `/api/decks/${id}`, patch),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api('DELETE', `/api/decks/${id}`),
      onSuccess: invalidate,
    }),
    starters: useMutation({
      mutationFn: (keys: string[]) =>
        api<{ created: Deck[]; skipped: string[] }>('POST', '/api/decks/starter', { keys }),
      onSuccess: invalidate,
    }),
    reverseCards: useMutation({
      mutationFn: (id: string) =>
        api<{ created: number }>('POST', `/api/decks/${id}/reverse-cards`),
      onSuccess: invalidate,
    }),
    copyShared: useMutation({
      mutationFn: ({ id, name }: { id: string; name?: string }) =>
        api<Deck>('POST', `/api/shared-decks/${id}/copy`, name ? { name } : {}),
      onSuccess: invalidate,
    }),
    leaveShared: useMutation({
      mutationFn: (id: string) => api('DELETE', `/api/shared-decks/${id}`),
      onSuccess: () => qc.invalidateQueries({ queryKey: sharedDecksKey }),
    }),
  };
}

export function useNoteMutations() {
  const invalidate = useInvalidateContent();
  return {
    create: useMutation({
      mutationFn: (input: NoteBody) => api<Note>('POST', '/api/notes', input),
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({ id, ...patch }: Record<string, unknown> & { id: string }) =>
        api<Note>('PATCH', `/api/notes/${id}`, patch),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api('DELETE', `/api/notes/${id}`),
      onSuccess: invalidate,
    }),
    bulk: useMutation({
      mutationFn: (action: BulkAction) =>
        api<{ affected: number }>('POST', '/api/notes/bulk', action),
      onSuccess: invalidate,
    }),
  };
}

export function useShareManagement(deckId: string) {
  const qc = useQueryClient();
  const sharesKey = ['deck', deckId, 'shares'];
  const linksKey = ['deck', deckId, 'links'];
  const refreshDeck = () => qc.invalidateQueries({ queryKey: decksKey });
  return {
    shares: useQuery({
      queryKey: sharesKey,
      queryFn: () => api<DeckShare[]>('GET', `/api/decks/${deckId}/shares`),
    }),
    links: useQuery({
      queryKey: linksKey,
      queryFn: () => api<ShareLink[]>('GET', `/api/decks/${deckId}/share-links`),
    }),
    share: useMutation({
      mutationFn: (email: string) =>
        api<DeckShare>('POST', `/api/decks/${deckId}/shares`, { email }),
      onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: sharesKey }), refreshDeck()]),
    }),
    unshare: useMutation({
      mutationFn: (shareId: string) => api('DELETE', `/api/decks/${deckId}/shares/${shareId}`),
      onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: sharesKey }), refreshDeck()]),
    }),
    createLink: useMutation({
      mutationFn: (expiresInDays: number) =>
        api<CreatedShareLink>('POST', `/api/decks/${deckId}/share-links`, { expiresInDays }),
      onSuccess: () => qc.invalidateQueries({ queryKey: linksKey }),
    }),
    revokeLink: useMutation({
      mutationFn: (linkId: string) => api('DELETE', `/api/decks/${deckId}/share-links/${linkId}`),
      onSuccess: () => qc.invalidateQueries({ queryKey: linksKey }),
    }),
  };
}
