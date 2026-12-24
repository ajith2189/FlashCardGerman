import { clearReader } from '@/features/boosters/reader/reader-store';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LoginInput, Me, RegisterWithInviteInput, UserSettings } from '@gvs/shared';
import { api, ApiError } from './api';
import { forgetLocalUser } from './offline';

export const meKey = ['me'] as const;
export const settingsKey = ['me', 'settings'] as const;

/** The signed-in user, or null when signed out. */
export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: async () => {
      try {
        return await api<Me>('GET', '/api/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
  });
}

export function useSettings(enabled = true) {
  return useQuery({
    queryKey: settingsKey,
    queryFn: () => api<UserSettings>('GET', '/api/me/settings'),
    enabled,
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => api<Me>('POST', '/api/session', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: meKey }),
  });
}

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RegisterWithInviteInput) => api('POST', '/api/invites/redeem', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: meKey }),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      // A clean-up that fails must never keep the user signed in.
      await forgetLocalUser().catch((err) => console.error('Local clean-up failed', err));
      return api('POST', '/api/auth/sign-out', {});
    },
    onSettled: () => {
      clearReader();
      qc.clear();
      qc.setQueryData(meKey, null);
    },
  });
}
