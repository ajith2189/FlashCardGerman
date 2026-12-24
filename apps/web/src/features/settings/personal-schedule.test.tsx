import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { defaultUserSettings } from '@gvs/shared';
import type { ScheduleCheck } from '@gvs/shared';
import { PersonalSchedule } from './personal-schedule';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(result: ScheduleCheck) {
  const calls: [string, unknown][] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([`${init?.method} ${url}`, init?.body && JSON.parse(String(init.body))]);
      return new Response(JSON.stringify(url.endsWith('/check') ? result : defaultUserSettings), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonalSchedule settings={defaultUserSettings} />
    </QueryClientProvider>,
  );
  return calls;
}

it('says how many answers are missing', async () => {
  setup({ result: 'not_enough', answers: 12, needed: 400 });
  await userEvent.click(screen.getByRole('button', { name: 'Check my answers' }));
  expect(await screen.findByText(/12 of 400/)).toBeTruthy();
});

it('shows what would change and applies it only on request', async () => {
  const proposalId = '0192f0c1-0000-7000-8000-000000000001';
  const calls = setup({
    result: 'better',
    proposalId,
    answers: 1234,
    errorNow: 0.081,
    errorNew: 0.027,
    intervalsNow: [2, 11],
    intervalsNew: [1, 5],
  });
  await userEvent.click(screen.getByRole('button', { name: 'Check my answers' }));
  expect(await screen.findByText(/off by 8\.1 percentage points.*it is 2\.7/)).toBeTruthy();
  expect(screen.getByText('2, 11 days')).toBeTruthy();
  expect(calls).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: 'Use this schedule' }));
  await screen.findByRole('button', { name: 'Check my answers' });
  expect(calls[1]).toEqual(['POST /api/study/schedule/apply', { proposalId }]);
});
