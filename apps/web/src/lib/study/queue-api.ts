import type { StudyQueue } from '@gvs/shared';
import { api } from '../api';

export const studyQueueKey = (deckId: string | undefined, run: number) =>
  ['study', 'queue', deckId ?? 'all', run] as const;

export const fetchStudyQueue = (deckId: string | undefined, limit = 50) =>
  api<StudyQueue>(
    'GET',
    `/api/study/queue?limit=${limit}${deckId ? `&deckId=${encodeURIComponent(deckId)}` : ''}`,
  );

export const audioUrl = (assetId: string) => `/api/media/${encodeURIComponent(assetId)}/file`;
