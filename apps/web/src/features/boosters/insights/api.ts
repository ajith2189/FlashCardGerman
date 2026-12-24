import { useCallback, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { WeeklyReport } from '@gvs/shared';
import { api } from '@/lib/api';

/** `week` "2026-W51"; undefined is the last complete week. The key starts like the statistics, so both go stale together. */
export const useWeeklyReport = (week: string | undefined, enabled = true) =>
  useQuery({
    queryKey: ['stats', 'weekly-report', week ?? 'last'],
    queryFn: () =>
      api<WeeklyReport>('GET', `/api/boosters/weekly-report${week ? `?week=${week}` : ''}`),
    enabled,
    placeholderData: keepPreviousData,
    networkMode: 'always',
    refetchOnReconnect: true,
  });

const hiddenKey = (userId: string) => `gvs.weekly-report-hidden.${userId}`;

/** Hiding the report on the dashboard: on this device, for the report of the week that starts on `monday`. */
export function useHiddenReport(userId: string | undefined, monday: string | undefined) {
  const [, changed] = useState(0);
  const hidden =
    userId !== undefined &&
    monday !== undefined &&
    localStorage.getItem(hiddenKey(userId)) === monday;
  const setHidden = useCallback(
    (hide: boolean) => {
      if (!userId || !monday) return;
      if (hide) localStorage.setItem(hiddenKey(userId), monday);
      else localStorage.removeItem(hiddenKey(userId));
      changed((n) => n + 1);
    },
    [userId, monday],
  );
  return { hidden, setHidden };
}
