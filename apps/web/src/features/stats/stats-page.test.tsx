import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { defaultUserSettings } from '@gvs/shared';
import { pictureQuery, type RecommendationItem, type RecommendationList } from './api';
import { dayLong, duration, heatSteps, niceMax } from './format';
import { statsFixture } from './fixture';
import { StatsPage } from './stats-page';

type Reply = { status?: number; body: unknown };
type Handler = (body: unknown) => Reply | Promise<Reply>;

/** Renders the page with a fake API; returns every request that was made. */
function setup(path: string, handlers: Record<string, Handler>) {
  const calls: { key: string; url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.split('?')[0]}`;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ key, url, body });
    const handler: Handler | undefined =
      handlers[key] ??
      (key === 'GET /api/me/settings' ? () => ({ body: defaultUserSettings }) : undefined);
    const { status = 200, body: out } = handler
      ? await handler(body)
      : { status: 404, body: { detail: `no handler for ${key}` } };
    return new Response(JSON.stringify(out), { status });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="stats/*" element={<StatsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { calls, user: userEvent.setup() };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const chart = (name: string) => screen.getByRole('group', { name });

describe('statistics', () => {
  const show = (data = statsFixture()) =>
    setup('/stats', { 'GET /api/stats/details': () => ({ body: data }) });

  it('shows "not enough data" instead of a percentage below the threshold', async () => {
    show();
    const label = await screen.findByText('Retention, 30 days');
    const tile = label.parentElement!;
    expect(tile).toHaveTextContent('Not enough data');
    expect(tile).toHaveTextContent('11 of 20 answers needed');
    expect(tile).not.toHaveTextContent('%');
  });

  it('shows the percentage with its basis once there is enough data', async () => {
    const data = statsFixture({ retention30: { passed: 45, reviews: 50, ratio: 0.9 } });
    data.summary.retention = 0.9;
    show(data);
    const tile = (await screen.findByText('Retention, 30 days')).parentElement!;
    expect(tile).toHaveTextContent('90%');
    expect(tile).toHaveTextContent('45 of 50 answers');
  });

  it('shows rest days in a friendly way, and only when the setting is on', async () => {
    show();
    const tile = async () => (await screen.findByText('Streak')).parentElement!;
    expect(await tile()).toHaveTextContent(/longest: 5 days$/);
    expect(screen.queryByText(/rest day/i)).toBeNull();
    cleanup();
    show(
      statsFixture({
        streak: { restDayOn: true, restDays: ['2026-12-22'], usedThisWeek: '2026-12-22' },
      }),
    );
    expect(await tile()).toHaveTextContent('longest: 5 days. Rest day used this week: Tuesday.');
    expect(screen.getByText(/a second missed day in the same week ends the streak/)).toBeVisible();
    const calendar = chart('Review calendar');
    expect(within(calendar).getByText('Rest day in your current streak')).toBeVisible();
    const slider = within(calendar).getByRole('slider');
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('rest day'));
  });

  it('defines the numbers next to them', async () => {
    show();
    expect(await screen.findByText(/New cards and learning steps are left out/)).toBeVisible();
    expect(screen.getByText(/A study day starts at 04:00 \(Europe\/Berlin\)/)).toBeVisible();
    expect(screen.getByText(/1 of 13 answers have no recorded time/)).toBeVisible();
    expect(screen.getByText(/1 level estimated, not taken from an official list/)).toBeVisible();
    expect(screen.getByText('2 left over from earlier days')).toBeVisible();
  });

  it('lets keyboard users read every value of a chart', async () => {
    show();
    const cursor = await screen.findByRole('slider', { name: /^Reviews per day/ });
    expect(cursor).toHaveAttribute('aria-valuetext', expect.stringContaining('1 review, 1 not'));
    fireEvent.keyDown(cursor, { key: 'ArrowLeft' });
    expect(cursor).toHaveAttribute(
      'aria-valuetext',
      expect.stringMatching(/23 December 2026: 12 reviews, 9 not Again/),
    );
    expect(within(chart('Reviews per day')).getByTestId('readout')).toHaveTextContent('12 reviews');
    fireEvent.keyDown(cursor, { key: 'Home' });
    expect(cursor).toHaveAttribute('aria-valuenow', '0');
    const calendar = screen.getByRole('slider', { name: /^Review calendar/ });
    fireEvent.keyDown(calendar, { key: 'ArrowUp' });
    expect(calendar).toHaveAttribute('aria-valuetext', expect.stringMatching(/12 reviews/));
  });

  it('starts the forecast at today and says what it leaves out', async () => {
    show();
    const cursor = await screen.findByRole('slider', { name: /^Coming up/ });
    expect(cursor).toHaveAttribute('aria-valuetext', 'Today, leftovers included: 3 due');
    expect(chart('Coming up')).toHaveTextContent('3 in the next 7 days, 7 in the next 30 days');
    expect(chart('Coming up')).toHaveTextContent('New cards and cards that come back');
  });

  it('offers the same data as a table', async () => {
    const { user } = show();
    const card = await screen.findByRole('group', { name: 'Retention per day' });
    expect(within(card).queryByRole('table')).toBeNull();
    await user.click(within(card).getByText('Show as table'));
    const details = card.querySelector('details')!;
    if (!within(card).queryByRole('table')) {
      details.open = true;
      fireEvent(details, new Event('toggle'));
    }
    const table = await within(card).findByRole('table', { name: 'Retention per day' });
    expect(within(table).getAllByRole('row')).toHaveLength(31);
    expect(table).toHaveTextContent('80% (8 of 10)');
    expect(table).toHaveTextContent('not enough data (1 answer)');
  });

  it('switches all history charts to weeks for a longer period', async () => {
    const { user } = show();
    await user.click(await screen.findByRole('radio', { name: '1 year' }));
    for (const name of ['Reviews per week', 'Retention per week', 'Study time per week'])
      expect(chart(name)).toBeVisible();
    expect(screen.getByRole('slider', { name: /^Reviews per week/ })).toHaveAttribute(
      'aria-valuetext',
      expect.stringMatching(/still running.*13 reviews/),
    );
  });

  it('sends a new user to adding or studying instead of showing empty charts', async () => {
    const data = statsFixture({ totalReviews: 0, firstReviewDay: null });
    data.summary.totalCards = 0;
    show(data);
    expect(await screen.findByRole('link', { name: 'Add vocabulary' })).toBeVisible();
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.queryByText('Over time')).toBeNull();
  });

  it('reports an error and can try again', async () => {
    let fail = true;
    const { user } = setup('/stats', {
      'GET /api/stats/details': () =>
        fail ? { status: 500, body: { title: 'Internal Server Error' } } : { body: statsFixture() },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Due today')).toBeVisible();
  });
});

const item = (over: Partial<RecommendationItem> = {}): RecommendationItem => ({
  id: 'r1',
  category: 'Transportation',
  german: 'Zug',
  english: 'train',
  article: 'der',
  plural: 'Züge',
  wordType: 'noun',
  cefrLevel: 'A1',
  cefrEstimated: true,
  reason: 'You have no words from the topic Transportation yet.',
  status: 'open',
  source: { name: 'English Wiktionary', url: 'https://example.org/Zug', licence: 'CC BY-SA 4.0' },
  ...over,
});
const listOf = (over: Partial<RecommendationList> = {}): RecommendationList => ({
  items: [
    item(),
    item({ id: 'r2', german: 'gehen', article: null, wordType: 'verb', plural: null }),
  ],
  dictionaryReady: true,
  frequencyReady: true,
  aiAvailable: false,
  aiUsed: false,
  aiNotice: null,
  ...over,
});
const DECKS = [
  { id: 'd1', name: 'First', counts: {} },
  { id: 'd2', name: 'Second', counts: {} },
];

describe('word ideas', () => {
  const show = (list = listOf(), more: Record<string, Handler> = {}, decks: unknown = DECKS) =>
    setup('/stats/ideas', {
      'GET /api/stats/recommendations': () => ({ body: list }),
      'GET /api/decks': () => ({ body: decks }),
      'GET /api/media/images/search': () => ({ body: [] }),
      ...more,
    });

  it('shows article, plural, meaning, level, reason and source, and adds nothing by itself', async () => {
    const { calls } = show();
    expect(await screen.findByRole('heading', { name: 'der Zug' })).toBeVisible();
    for (const text of ['Züge', 'A1 (estimated)', 'CC BY-SA 4.0'])
      expect(screen.getAllByText(new RegExp(text.replace(/[()]/g, '\\$&')))[0]).toBeVisible();
    expect(calls.every((c) => c.key.startsWith('GET'))).toBe(true);
  });

  it('says when the dictionary has no plural', async () => {
    show(listOf({ items: [item({ plural: null })] }));
    expect(await screen.findByText('The dictionary lists no plural.')).toBeVisible();
  });

  it('adds a word to the chosen deck once and keeps the focus in place', async () => {
    const { user, calls } = show(listOf(), {
      'POST /api/stats/recommendations/r1/add': () => ({
        status: 201,
        body: { created: true, noteId: 'n' },
      }),
    });
    await screen.findByRole('option', { name: 'Second' });
    await user.selectOptions(screen.getByLabelText('Add to deck'), 'Second');
    await user.click(await screen.findByRole('button', { name: 'Add der Zug to Second' }));
    const done = await screen.findByText(/In your decks/);
    expect(done).toHaveFocus();
    expect(calls.filter((c) => c.key.startsWith('POST'))).toEqual([
      expect.objectContaining({ body: { deckId: 'd2' } }),
    ]);
    expect(screen.queryByRole('button', { name: /der Zug/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add gehen to Second' })).toBeEnabled();
  });

  it('dismisses a word, and shows an error next to the word it belongs to', async () => {
    const { user } = show(listOf(), {
      'POST /api/stats/recommendations/r1/dismiss': () => ({ body: {} }),
      'POST /api/stats/recommendations/r2/add': () => ({
        status: 409,
        body: { detail: 'The entry has changed.' },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Dismiss der Zug' }));
    expect(await screen.findByText(/will not be suggested again/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Add gehen to First' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The entry has changed.');
    expect(screen.getByRole('button', { name: 'Add gehen to First' })).toBeEnabled();
  });

  it('cannot add without a deck', async () => {
    show(listOf(), {}, []);
    expect(await screen.findByRole('link', { name: 'Create a deck' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add der Zug' })).toBeDisabled();
  });

  it('previews a picture for nouns only, with author and licence', async () => {
    const { calls } = show(listOf(), {
      'GET /api/media/images/search': () => ({
        body: [
          {
            thumbUrl: 'https://upload.wikimedia.org/t.jpg',
            altText: 'A train',
            attribution: 'Photo by A',
            licence: 'CC BY 4.0',
          },
        ],
      }),
    });
    expect(await screen.findByRole('img', { name: 'A train' })).toBeVisible();
    expect(screen.getByText(/only a preview. Photo by A \(CC BY 4.0\)/)).toBeVisible();
    expect(calls.filter((c) => c.key.includes('/media/'))).toHaveLength(1);
  });

  it('explains a missing dictionary', async () => {
    show(listOf({ items: [], dictionaryReady: false, frequencyReady: false }));
    expect(await screen.findByText(/No dictionary has been imported yet/)).toBeVisible();
  });

  it('offers AI sorting only when a provider exists, and only on request', async () => {
    const { user, calls } = show(listOf({ aiAvailable: true }), {
      'POST /api/stats/recommendations/refine': () => ({
        body: listOf({ aiAvailable: true, aiNotice: 'Your daily AI limit is reached.' }),
      }),
    });
    const button = await screen.findByRole('button', { name: 'Sort with AI' });
    expect(calls.some((c) => c.key.includes('refine'))).toBe(false);
    await user.click(button);
    await waitFor(() => expect(screen.getByText(/daily AI limit/)).toBeVisible());
    cleanup();
    show();
    await screen.findByRole('heading', { name: 'der Zug' });
    expect(screen.queryByRole('button', { name: 'Sort with AI' })).toBeNull();
  });
});

describe('helpers', () => {
  it('format days without a time-zone shift, and durations', () => {
    expect(dayLong('2026-03-29')).toContain('29 March 2026');
    expect([0, 20_000, 90_000, 3_600_000, 5_000_000].map(duration)).toEqual([
      '0 min',
      'under 1 min',
      '2 min',
      '1 h',
      '1 h 23 min',
    ]);
  });
  it('pick axis ends and heat steps that contain the data', () => {
    for (let n = 1; n < 2500; n++) {
      expect(niceMax(n)).toBeGreaterThanOrEqual(n);
      expect(niceMax(n) % 2).toBe(0);
      expect(heatSteps(n).at(-1)).toBe(n);
    }
    expect(heatSteps(0)).toEqual([]);
    expect(heatSteps(2)).toEqual([1, 2]);
  });
  it('search a picture for the first meaning only', () => {
    expect(pictureQuery('volume (book); tome')).toBe('volume');
    expect(pictureQuery('(rare) ')).toBe('');
  });
});
