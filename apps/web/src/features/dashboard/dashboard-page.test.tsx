import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { defaultUserSettings, type UserSettings } from '@gvs/shared';
import { reportFixture } from '@/features/boosters/insights/fixture';
import type { StatsDetails } from '@/features/stats/api';
import { statsFixture } from '@/features/stats/fixture';
import { DashboardPage } from './dashboard-page';

type Handler = () => unknown;
const offline: Handler = () => {
  throw new TypeError('Failed to fetch');
};
const failing: Handler = () => {
  throw new Error('500');
};
const queue = (due: number, fresh: number, remaining = { new: 20, review: 200 }) => ({
  cards: [],
  counts: { new: fresh, learning: 0, review: due },
  remaining,
});

function setup(
  over: {
    handlers?: Record<string, Handler>;
    stats?: StatsDetails;
    settings?: Partial<UserSettings>;
  } = {},
) {
  const calls: string[] = [];
  const handlers: Record<string, Handler> = {
    '/api/me': () => ({ id: 'u1', name: 'Mia Muster', email: 'mia@example.com', role: 'member' }),
    '/api/me/settings': () => ({ ...defaultUserSettings, ...over.settings }),
    '/api/study/queue': () => queue(3, 5),
    '/api/stats/details': () => over.stats ?? statsFixture(),
    '/api/notes': () => ({ items: [], total: 0, page: 1, pageSize: 4 }),
    '/api/stats/recommendations': () => ({ items: [], dictionaryReady: false }),
    '/api/boosters/weekly-report': () => reportFixture(),
    ...over.handlers,
  };
  vi.stubGlobal('fetch', async (url: string) => {
    const path = url.split('?')[0]!;
    calls.push(url);
    try {
      return new Response(JSON.stringify(await handlers[path]!()), { status: 200 });
    } catch (err) {
      if (err instanceof TypeError) throw err;
      return new Response(JSON.stringify({ detail: 'It broke.' }), { status: 500 });
    }
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const show = () =>
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <DashboardPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  return { calls, user: userEvent.setup(), show, ...show() };
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const today = () => screen.findByRole('region', { name: 'Today' });
/** Statistics where nothing is due and nothing was scheduled. */
const quiet = (over: Partial<StatsDetails> = {}) => {
  const s = statsFixture({ dueToday: 0, overdue: 0, ...over });
  s.summary.forecast = s.summary.forecast.map((d) => ({ ...d, due: 0 }));
  return s;
};

describe('today', () => {
  it('greets, and shows what is due and new with one main action', async () => {
    setup();
    expect(await screen.findByText(/, Mia$/)).toBeVisible();
    expect(screen.getByRole('heading', { name: /Ready for today/ })).toBeVisible();
    const card = await today();
    await waitFor(() => expect(card).toHaveTextContent('due3new5'));
    // One answer was given today already.
    const go = await within(card).findByRole('link', { name: 'Continue studying' });
    expect(go).toHaveAttribute('href', '/study/all');
    expect(within(card).getAllByRole('link')).toHaveLength(1);
  });

  it('says "start" before the first answer of the day', async () => {
    const s = statsFixture();
    s.summary.reviewsToday = 0;
    setup({ stats: s });
    expect(await screen.findByRole('link', { name: 'Start studying' })).toBeVisible();
  });

  it('sends a new user to adding words, without a report or claims about progress', async () => {
    const s = quiet({ totalReviews: 0, firstReviewDay: null, learnedWords: 0 });
    s.summary = { ...s.summary, totalCards: 0, streakDays: 0, reviewsToday: 0 };
    const { calls } = setup({ stats: s, handlers: { '/api/study/queue': () => queue(0, 0) } });
    const card = await today();
    expect(await within(card).findByText(/No cards yet/)).toBeVisible();
    expect(within(card).getByRole('link')).toHaveAttribute('href', '/add');
    expect(screen.queryByRole('region', { name: 'Your last week' })).toBeNull();
    expect(calls.some((c) => c.includes('weekly-report'))).toBe(false);
  });

  it('knows when the user is done, and what comes next', async () => {
    const s = quiet();
    s.summary.forecast[1]!.due = 7;
    setup({ stats: s, handlers: { '/api/study/queue': () => queue(0, 0) } });
    const card = await today();
    expect(await within(card).findByText('Done for today. You gave 1 answer.')).toBeVisible();
    expect(card).toHaveTextContent('Next: 7 reviews tomorrow.');
    expect(within(card).queryByText(/No cards yet/)).toBeNull();
    expect(within(card).getByRole('link', { name: 'Practice' })).toBeVisible();
  });

  it('explains why due cards are not offered', async () => {
    const limit = queue(0, 0, { new: 0, review: 0 });
    setup({ handlers: { '/api/study/queue': () => limit } });
    expect(await screen.findByText(/daily limit of reviews is reached. 3 cards/)).toBeVisible();
    cleanup();
    setup({ handlers: { '/api/study/queue': () => queue(0, 0) } });
    expect(await screen.findByText('3 cards will come back later today.')).toBeVisible();
  });

  it('does not offer a practice page on which everything is switched off', async () => {
    setup({
      stats: quiet(),
      handlers: { '/api/study/queue': () => queue(0, 0) },
      settings: {
        articleTrainer: false,
        listeningDrill: false,
        confusablePairs: false,
        leechRescue: false,
        textReader: false,
      },
    });
    const card = await today();
    expect(await within(card).findByRole('link', { name: 'Add vocabulary' })).toBeVisible();
    expect(within(card).queryByRole('link', { name: 'Practice' })).toBeNull();
  });

  it('never claims "no cards" while it does not know', async () => {
    setup({
      handlers: { '/api/study/queue': () => queue(0, 0), '/api/stats/details': failing },
    });
    expect(await screen.findByText('Nothing to study right now.')).toBeVisible();
    expect(screen.queryByText(/No cards yet/)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Streak and progress could not be loaded. It broke.',
    );
  });

  it('says that it is checking while the statistics are still on their way', async () => {
    let answer: (s: StatsDetails) => void = () => {};
    const slow = new Promise<StatsDetails>((resolve) => (answer = resolve));
    const { calls } = setup({
      handlers: { '/api/study/queue': () => queue(0, 0), '/api/stats/details': () => slow },
    });
    await waitFor(() => expect(calls.some((c) => c.includes('/queue'))).toBe(true));
    await new Promise((r) => setTimeout(r, 50)); // the queue has been answered by now
    expect(await today()).toHaveTextContent('Checking what is due today…');
    answer(quiet());
    expect(await screen.findByText(/Done for today/)).toBeVisible();
  });

  it('still shows what is due when the statistics fail, and can try again', async () => {
    let broken = true;
    const { user } = setup({
      handlers: { '/api/stats/details': () => (broken ? failing() : statsFixture()) },
    });
    expect(await screen.findByRole('link', { name: 'Start studying' })).toBeVisible();
    broken = false;
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'Streak' })).toHaveTextContent('2 days');
  });

  it('stays calm without a connection', async () => {
    setup({ handlers: { '/api/study/queue': offline, '/api/stats/details': offline } });
    expect(await screen.findByText('There is no connection.')).toBeVisible();
    expect(await screen.findByText(/They appear again with a connection/)).toBeVisible();
    expect(screen.getByRole('heading', { name: /Ready for today/ })).toBeVisible();
  });
});

describe('streak', () => {
  it('shows the running week from Monday to Sunday', async () => {
    setup();
    const week = await screen.findByRole('list', { name: 'This week' });
    const days = within(week).getAllByRole('listitem');
    expect(days.map((d) => d.querySelector('.sr-only')!.textContent)).toEqual([
      'Monday: no reviews',
      'Tuesday: no reviews',
      'Wednesday: 12 reviews',
      'Thursday: 1 review',
      'Friday: still to come',
      'Saturday: still to come',
      'Sunday: still to come',
    ]);
    // The setting is off: not a word about rest days.
    expect(screen.queryByText(/rest day/i)).toBeNull();
  });

  it('names a used rest day, and one that is still free', async () => {
    const streak = { restDayOn: true, restDays: ['2026-12-22'], usedThisWeek: '2026-12-22' };
    setup({ stats: statsFixture({ streak }) });
    expect(await screen.findByText('Rest day used this week: Tuesday.')).toBeVisible();
    expect(screen.getByText('Tuesday: rest day')).toBeInTheDocument();
    cleanup();
    setup({ stats: statsFixture({ streak: { ...streak, restDays: [], usedThisWeek: null } }) });
    expect(await screen.findByText('Your rest day of this week is still free.')).toBeVisible();
  });
});

describe('weekly report on the dashboard', () => {
  // The user started on 23 December in the fixture; for these tests, three weeks earlier.
  const stats = () => statsFixture({ firstReviewDay: '2026-12-01' });
  const region = () => screen.findByRole('region', { name: 'Your last week' });

  it('can be hidden for the week and brought back', async () => {
    const { user, calls, unmount, show } = setup({ stats: stats() });
    expect(await region()).toHaveTextContent('14 to 20 December 2026');
    await user.click(screen.getByRole('button', { name: 'Hide for this week' }));
    expect(screen.queryByRole('region', { name: 'Your last week' })).toBeNull();
    expect(screen.getByRole('link', { name: 'statistics' })).toHaveAttribute('href', '/stats/week');
    const again = screen.getByRole('button', { name: 'Show it again' });
    expect(again).toHaveFocus();

    // The next visit: no report, no message, no request.
    unmount();
    calls.length = 0;
    show();
    expect(await screen.findByRole('region', { name: 'Streak' })).toBeVisible();
    expect(screen.queryByText(/Hidden for this week/)).toBeNull();
    expect(calls.some((c) => c.includes('weekly-report'))).toBe(false);
  });

  it('comes back with the report of the next week, and is hidden per user', async () => {
    localStorage.setItem('gvs.weekly-report-hidden.u1', '2026-12-07');
    localStorage.setItem('gvs.weekly-report-hidden.other', '2026-12-14');
    setup({ stats: stats() });
    expect(await region()).toBeVisible();
  });

  it('is not shown when it is switched off, nor for a week before the first review', async () => {
    const { calls } = setup({ stats: stats(), settings: { weeklyReport: false } });
    expect(await screen.findByRole('region', { name: 'Streak' })).toBeVisible();
    cleanup();
    const second = setup(); // first review on 23 December
    expect(await screen.findByRole('region', { name: 'Streak' })).toBeVisible();
    expect([...calls, ...second.calls].some((c) => c.includes('weekly-report'))).toBe(false);
  });
});

describe('words', () => {
  it('lists the latest words and ideas, and leaves the cards out when there are none', async () => {
    const note = { id: 'n1', german: 'Brot', english: 'bread', article: 'das' };
    const idea = { id: 'r1', german: 'Zug', english: 'train', article: 'der' };
    setup({
      handlers: {
        '/api/notes': () => ({ items: [note], total: 1, page: 1, pageSize: 4 }),
        '/api/stats/recommendations': () => ({ items: [idea] }),
      },
    });
    const recent = await screen.findByRole('region', { name: 'Recently added or changed' });
    expect(within(recent).getByRole('link', { name: /das Brot/ })).toHaveAttribute(
      'href',
      '/notes/n1',
    );
    const ideas = await screen.findByRole('region', { name: 'Ideas for new words' });
    expect(within(ideas).queryByRole('button')).toBeNull(); // nothing is added from here
    cleanup();
    setup();
    expect(await screen.findByRole('region', { name: 'Streak' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Ideas for new words' })).toBeNull();
  });
});
