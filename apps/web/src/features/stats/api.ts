import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AddRecommendationResult,
  ImageCandidate,
  RecommendationItem,
  RecommendationList,
  StatsPageData as StatsDetails,
  StatsWord,
} from '@gvs/shared';
import { api } from '@/lib/api';
import { useInvalidateContent } from '@/lib/decks';

export type { RecommendationItem, RecommendationList, StatsDetails, StatsWord };
export type DayStats = StatsDetails['days'][number];
/** What a day and a week have in common. */
export type Activity = Omit<WeekStats, 'start' | 'activeDays'>;
export type WeekStats = StatsDetails['weeks'][number];

export const useStats = () =>
  useQuery({
    queryKey: ['stats', 'details'],
    queryFn: () => api<StatsDetails>('GET', '/api/stats/details'),
    // Without a connection it fails at once instead of loading for ever, and tries again when there is one.
    networkMode: 'always',
    refetchOnReconnect: true,
  });

const recommendationsKey = (category: string) => ['recommendations', category] as const;
const LIMIT = 8;
const previewKey = ['recommendations-preview'] as const;

/** The first few ideas for the dashboard. They change slowly, so a visit now and then is enough to load them. */
export const useRecommendationPreview = (enabled: boolean) =>
  useQuery({
    queryKey: previewKey,
    queryFn: () => api<RecommendationList>('GET', '/api/stats/recommendations?limit=3'),
    enabled,
    staleTime: 10 * 60_000,
    retry: false,
  });

export function useRecommendations(category: string) {
  const qc = useQueryClient();
  const invalidateContent = useInvalidateContent();
  const key = recommendationsKey(category);
  /** Keeps a handled word in place (with its new status) until the user asks for new ideas. */
  const setStatus = (id: string, status: RecommendationItem['status']) =>
    qc.setQueryData<RecommendationList>(key, (old) =>
      old
        ? { ...old, items: old.items.map((i) => (i.id === id ? { ...i, status } : i)) }
        : undefined,
    );
  return {
    list: useQuery({
      queryKey: key,
      queryFn: () =>
        api<RecommendationList>(
          'GET',
          `/api/stats/recommendations?${new URLSearchParams({ category, limit: String(LIMIT) })}`,
        ),
      refetchOnReconnect: false,
    }),
    refine: useMutation({
      mutationFn: () =>
        api<RecommendationList>('POST', '/api/stats/recommendations/refine', {
          category,
          limit: LIMIT,
        }),
      onSuccess: (data) => qc.setQueryData(key, data),
    }),
    add: useMutation({
      mutationFn: ({ id, deckId }: { id: string; deckId: string }) =>
        api<AddRecommendationResult>('POST', `/api/stats/recommendations/${id}/add`, { deckId }),
      onSuccess: async (_res, { id }) => {
        setStatus(id, 'added');
        await Promise.all([
          invalidateContent(),
          qc.invalidateQueries({ queryKey: ['stats'] }),
          qc.invalidateQueries({ queryKey: ['study'] }),
          qc.invalidateQueries({ queryKey: previewKey }),
        ]);
      },
    }),
    dismiss: useMutation({
      mutationFn: (id: string) => api('POST', `/api/stats/recommendations/${id}/dismiss`, {}),
      onSuccess: (_res, id) => {
        setStatus(id, 'dismissed');
        return qc.invalidateQueries({ queryKey: previewKey });
      },
    }),
  };
}

/** First picture found for a word, straight from the media search. Failures simply mean "no picture". */
export const useWordPicture = (english: string, enabled: boolean) => {
  const q = pictureQuery(english);
  return useQuery({
    queryKey: ['word-picture', q],
    queryFn: async () => {
      const found = await api<ImageCandidate[]>(
        'GET',
        `/api/media/images/search?${new URLSearchParams({ q })}`,
      );
      return found[0] ?? null;
    },
    enabled: enabled && q !== '',
    staleTime: Infinity,
    retry: false,
  });
};

/** "bread (loaf); sandwich" -> "bread" */
export function pictureQuery(english: string): string {
  return (english.split(/[;,]/)[0] ?? '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}
