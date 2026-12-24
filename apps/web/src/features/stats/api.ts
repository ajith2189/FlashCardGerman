import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Article, ImageCandidate, Recommendation, StatsSummary, WordType } from '@gvs/shared';
import { api } from '@/lib/api';
import { useInvalidateContent } from '@/lib/decks';

/*
 * Types of the endpoints that are not in @gvs/shared yet. Source of truth:
 * apps/api/src/modules/stats/schemas.ts (docs/worklogs/stats.md asks to move them to packages/shared).
 */
export interface Activity {
  reviews: number;
  correct: number;
  retentionReviews: number;
  retentionPassed: number;
  retention: number | null;
  studyMs: number;
}
export type DayStats = Activity & { date: string; newCards: number; words: number };
export type WeekStats = Activity & { start: string; activeDays: number };
export interface StatsWord {
  noteId: string;
  deckId: string;
  german: string;
  english: string;
  article: Article | null;
  reviews: number;
  again: number;
  lapses: number;
}
export interface StatsDetails {
  summary: StatsSummary;
  today: string;
  timeZone: string;
  dayStartHour: number;
  firstReviewDay: string | null;
  totalReviews: number;
  importedReviews: number;
  cards: {
    new: number;
    learning: number;
    young: number;
    mature: number;
    suspended: number;
    leeches: number;
  };
  dueToday: number;
  overdue: number;
  notesWithEstimatedLevel: number;
  retention30: { passed: number; reviews: number; ratio: number | null };
  time: { totalMs: number; timedReviews: number; cappedReviews: number };
  days: DayStats[];
  weeks: WeekStats[];
  hardest: StatsWord[];
  mostForgotten: StatsWord[];
  leeches: StatsWord[];
  limits: {
    retention30: number;
    retentionWeek: number;
    retentionDay: number;
    hardest: number;
    matureDays: number;
    answerCapMs: number;
  };
}

export type RecommendationItem = Omit<Recommendation, 'article'> & {
  article: Article | null;
  wordType: WordType;
  plural: string | null;
  source: { name: string; url: string; licence: string };
};
export interface RecommendationList {
  items: RecommendationItem[];
  dictionaryReady: boolean;
  frequencyReady: boolean;
  aiAvailable: boolean;
  aiUsed: boolean;
  aiNotice: string | null;
}

export const useStats = () =>
  useQuery({
    queryKey: ['stats', 'details'],
    queryFn: () => api<StatsDetails>('GET', '/api/stats/details'),
  });

const recommendationsKey = (category: string) => ['recommendations', category] as const;
const LIMIT = 8;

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
        api<{ noteId: string | null; created: boolean }>(
          'POST',
          `/api/stats/recommendations/${id}/add`,
          { deckId },
        ),
      onSuccess: async (_res, { id }) => {
        setStatus(id, 'added');
        await Promise.all([
          invalidateContent(),
          qc.invalidateQueries({ queryKey: ['stats'] }),
          qc.invalidateQueries({ queryKey: ['study'] }),
        ]);
      },
    }),
    dismiss: useMutation({
      mutationFn: (id: string) => api('POST', `/api/stats/recommendations/${id}/dismiss`, {}),
      onSuccess: (_res, id) => setStatus(id, 'dismissed'),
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
