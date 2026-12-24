import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BOOSTER_SETTINGS, defaultUserSettings } from '@gvs/shared';
import { BoosterSettings } from './boosters';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('offers a switch for every booster and saves only the changed one', async () => {
  const bodies: unknown[] = [];
  let saved = { ...defaultUserSettings };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body)) as object;
        bodies.push(patch);
        saved = { ...saved, ...patch };
      }
      return new Response(JSON.stringify(saved), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BoosterSettings />
    </QueryClientProvider>,
  );
  const typing = await screen.findByRole('checkbox', { name: /^Typing mode/ });
  expect(screen.getAllByRole('checkbox')).toHaveLength(BOOSTER_SETTINGS.length);
  await userEvent.click(typing);
  await waitFor(() => expect(bodies).toEqual([{ typingMode: true }]));
  await waitFor(() => expect((typing as HTMLInputElement).checked).toBe(true));
});
