import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { SUGGESTIONS, defaultUserSettings, type WeeklyReport } from '@gvs/shared';
import { StatsPage } from '@/features/stats/stats-page';
import { dayRange } from '@/features/stats/format';
import { reportFixture } from './fixture';
import { suggestionText } from './suggestion';
import { WeeklyReportView } from './weekly-report';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const view = (over: Partial<WeeklyReport> = {}) =>
  render(
    <MemoryRouter>
      <WeeklyReportView report={reportFixture(over)} />
    </MemoryRouter>,
  );
const figure = (label: string) => screen.getByText(label).parentElement!;

describe('weekly report', () => {
  it('shows every figure with its basis and the week before', () => {
    view();
    expect(figure('Words learned')).toHaveTextContent('Words learned7week before: 3');
    expect(figure('Reviews')).toHaveTextContent('Reviews48week before: 31');
    expect(figure('Active days')).toHaveTextContent('5 of 7week before: 4');
    // The week before had too few answers for a retention, so nothing is compared.
    expect(figure('Retention')).toHaveTextContent(/^Retention90%$/);
    expect(screen.getByText('Work, 60% remembered (6 of 10)')).toBeVisible();
    expect(screen.getByText(/75% right, 15 of 20 answers/)).toBeVisible();
    expect(screen.getByText(/about 40 reviews, most of them on Saturday \(12\)/)).toHaveTextContent(
      '(estimate)',
    );
  });

  it('says "not enough data" instead of a percentage', () => {
    view({
      figures: {
        reviews: 9,
        activeDays: 2,
        wordsLearned: 0,
        retention: { passed: 1, reviews: 4, ratio: null },
      },
      before: null,
      categories: { weakest: null, compared: 0, withoutCategory: 0 },
      articles: { correct: 2, answers: 5, ratio: null },
      suggestion: 'more-days',
    });
    expect(figure('Retention')).toHaveTextContent('Not enough data4 of 10 answers needed');
    expect(screen.getByText(/two categories with 10 answers are needed/)).toBeVisible();
    expect(screen.getByText(/not enough data, 5 of 20 answers/)).toBeVisible();
    expect(screen.queryByText(/week before:/)).toBeNull();
    expect(document.body.textContent).not.toContain('%');
  });

  it('does not blame anybody for an empty week', () => {
    view({
      figures: {
        reviews: 0,
        activeDays: 0,
        wordsLearned: 0,
        retention: { passed: 0, reviews: 0, ratio: null },
      },
      before: null,
      articles: null,
      suggestion: 'restart',
    });
    expect(screen.getByText(/that is all right/)).toBeVisible();
    expect(screen.queryByText('Words learned')).toBeNull();
    expect(screen.queryByText('der, die, das')).toBeNull();
    expect(screen.getByRole('link', { name: 'Study' })).toHaveAttribute('href', '/study');
  });

  it('defines "learned" in the interface', async () => {
    view();
    await userEvent.click(screen.getByText('How this is counted'));
    expect(screen.getByText(/leaves the short learning steps for the first time/)).toBeVisible();
    expect(screen.getByText(/3 answers belong to words without a category/)).toBeVisible();
  });

  it('has exactly one suggestion with a reason and a link for every rule', () => {
    const links: Record<string, string> = {
      articles: '/practice/articles',
      leeches: '/leeches',
      'heavy-week': '/settings',
      'low-retention': '/settings',
      'first-words': '/add',
      'new-words': '/add',
    };
    const none = { leeches: 2, newCards: 0, newCardsPerDay: 20, desiredRetention: 0.9 };
    for (const suggestion of SUGGESTIONS) {
      const text = suggestionText(reportFixture({ suggestion, now: none }));
      expect(text.to, suggestion).toBe(
        links[suggestion] ?? (suggestion === 'weak-category' ? '/stats' : '/study'),
      );
      expect(`${text.title} ${text.reason}`).not.toMatch(/undefined|null|NaN/);
      view({ suggestion, now: none });
      expect(screen.getByRole('region', { name: 'Suggestion' })).toHaveTextContent(text.reason);
      expect(screen.getAllByRole('link')).toHaveLength(1);
      cleanup();
    }
    const now = { leeches: 0, newCards: 4, newCardsPerDay: 0, desiredRetention: 0.9 };
    expect(suggestionText(reportFixture({ suggestion: 'new-words', now })).to).toBe('/settings');
  });

  it('writes week ranges over months and years', () => {
    expect(dayRange('2026-12-14', '2026-12-20')).toBe('14 to 20 December 2026');
    expect(dayRange('2026-11-30', '2026-12-06')).toBe('30 November to 6 December 2026');
    expect(dayRange('2026-12-28', '2027-01-03')).toBe('28 December 2026 to 3 January 2027');
  });
});

describe('/stats/week', () => {
  function setup(path: string, weeklyReport: boolean, status = 200) {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      if (url === '/api/me/settings')
        return new Response(JSON.stringify({ ...defaultUserSettings, weeklyReport }));
      const week = new URL(url, 'http://x').searchParams.get('week');
      const body =
        status !== 200
          ? { detail: 'This week has not started yet.' }
          : week === '2026-W50'
            ? reportFixture({
                week,
                start: '2026-12-07',
                end: '2026-12-13',
                previousWeek: null,
                nextWeek: '2026-W51',
              })
            : reportFixture();
      return new Response(JSON.stringify(body), { status });
    });
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="stats/*" element={<StatsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return urls;
  }

  it('moves from week to week', async () => {
    setup('/stats/week', true);
    expect(await screen.findByRole('heading', { name: '14 to 20 December 2026' })).toBeVisible();
    await userEvent.click(screen.getByRole('link', { name: 'Week before' }));
    expect(await screen.findByRole('heading', { name: '7 to 13 December 2026' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Week before' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Week after' })).toBeVisible();
  });

  it('is not offered when it is switched off', async () => {
    const urls = setup('/stats/week', false);
    expect(await screen.findByText(/The weekly report is switched off/)).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Weekly report' })).toBeNull();
    expect(urls.some((u) => u.includes('weekly-report'))).toBe(false);
  });

  it('explains a week that cannot be shown and offers a way back', async () => {
    setup('/stats/week?week=2098-W01', true, 400);
    expect(await screen.findByRole('alert')).toHaveTextContent('This week has not started yet.');
    expect(screen.getByRole('link', { name: 'Last week' })).toHaveAttribute('href', '/stats/week');
  });
});
