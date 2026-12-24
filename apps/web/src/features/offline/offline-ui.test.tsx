import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { defaultUserSettings, type StudyQueue } from '@gvs/shared';
import { AppLayout } from '@/app/layout';
import { api, ApiError } from '@/lib/api';
import { settingsKey } from '@/lib/auth';
import { OfflineEngine } from '@/lib/offline/engine';
import { asset, card, deck, note, reviewEvent, T0 } from '@/lib/offline/fixtures';
import { useOfflineEngine } from '@/lib/offline/hooks';
import { createMemoryStore } from '@/lib/offline/memory-store';
import { NetworkError, type SyncApi } from '@/lib/offline/sync-api';
import type { Snapshot } from '@/lib/offline/types';
import { loadStudyQueue, NOT_DOWNLOADED } from '@/lib/study/load-queue';
import { StudyPage } from '../study/study-page';
import { OfflineSettings } from './offline-settings';
import { StudyReminder } from './study-reminder';
import { statusText } from './sync-status';

vi.mock('@/lib/api', async (original) => ({ ...(await original<object>()), api: vi.fn() }));
vi.mock('@/lib/offline/hooks', async (original) => ({
  ...(await original<object>()),
  useOfflineEngine: vi.fn(),
}));

let online = true;
const live: OfflineEngine[] = [];

function engineWith(initial: Partial<Snapshot>) {
  const { store, state } = createMemoryStore(initial);
  const gone = async () => {
    throw new NetworkError();
  };
  const server: SyncApi = {
    push: async (events) =>
      online
        ? { applied: events.map((e) => e.clientReviewId), duplicates: [], rejected: [] }
        : gone(),
    pull: async () =>
      online
        ? {
            cursor: 'c',
            hasMore: false,
            decks: [deck('d1', { name: 'Essen' })],
            notes: [note('n1', 'd1', { german: 'Brot', english: 'bread' })],
            cards: [card('k1', 'n1')],
            media: [],
          }
        : gone(),
    remaining: async () => ({ new: 20, review: 200 }),
    media: async () => new Response(null, { status: 404 }),
  };
  const engine = new OfflineEngine({
    userId: 'u1',
    store,
    api: server,
    media: { put: async () => {}, delete: async () => {}, clear: async () => {} },
    isOnline: () => online,
  });
  live.push(engine);
  engine.start();
  vi.mocked(useOfflineEngine).mockReturnValue(engine);
  return { engine, state };
}

const downloaded = (): Partial<Snapshot> => ({
  decks: [deck('d1', { name: 'Essen' })],
  notes: [
    note('n1', 'd1', {
      german: 'Brot',
      english: 'bread',
      audioAssetId: 'rec',
      imageAssetId: 'pic',
    }),
  ],
  cards: [card('k1', 'n1')],
  media: [
    asset('rec', { licence: 'CC BY-NC-SA 3.0', provider: 'forvo' }),
    asset('pic', { type: 'image', provider: 'unsplash', licence: 'Unsplash License' }),
  ],
  files: [
    { id: 'rec', status: 'blocked', bytes: 0 },
    { id: 'pic', status: 'blocked', bytes: 0 },
  ],
  downloads: ['d1'],
  meta: { cursor: 'c', readyAt: T0.toISOString() },
});

function show(path: string, settings = defaultUserSettings) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(settingsKey, settings);
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/study/*" element={<StudyPage />} />
            <Route path="/settings/offline" element={<OfflineSettings />} />
          </Route>
          <Route path="/reminder" element={<StudyReminder />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  online = true;
  localStorage.clear();
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  vi.mocked(api).mockImplementation(async (_method, path) => {
    if (!online) throw new TypeError('Failed to fetch');
    if (path === '/api/decks') return [{ id: 'd1', name: 'Essen', counts: { due: 0, new: 1 } }];
    if (path.startsWith('/api/study/queue')) return queue([]);
    throw new Error(`unexpected ${path}`);
  });
});
afterEach(() => {
  cleanup();
  live.splice(0).forEach((e) => e.stop());
  vi.restoreAllMocks();
});

const queue = (cards: StudyQueue['cards'], counts = { new: 0, learning: 0, review: 0 }) => ({
  cards,
  counts,
  remaining: { new: 20, review: 200 },
});

describe('study page offline', () => {
  it('studies a downloaded deck, keeps the answer and names media that is not available', async () => {
    online = false;
    const { state } = engineWith(downloaded());
    show('/study/d1');
    const user = userEvent.setup();
    expect(await screen.findByText('bread')).toBeInTheDocument();
    expect(
      screen.getByText(/Picture not available offline because of its licence \(Unsplash License\)/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(
      screen.getByText(/Audio not available offline .* licence \(CC BY-NC-SA 3.0\)/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Play audio/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Good, next review in/ }));
    expect(await screen.findByText(/1 answer waiting to sync/)).toBeInTheDocument();
    expect(state.outbox).toHaveLength(1);
  });

  it('lists downloaded decks in the chooser and explains when a deck is missing', async () => {
    online = false;
    engineWith(downloaded());
    show('/study');
    expect(await screen.findByRole('heading', { name: 'Downloaded decks' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Essen/ })).toHaveTextContent('0 due, 1 new');
    cleanup();
    show('/study/other');
    expect(await screen.findByText(NOT_DOWNLOADED)).toBeInTheDocument();
  });

  it('shows the question as text when "image only" has no picture to show', async () => {
    online = false;
    engineWith(downloaded());
    show('/study/d1', { ...defaultUserSettings, frontLayout: 'image_only' });
    expect(await screen.findByText('bread')).toBeInTheDocument();
  });
});

describe('loadStudyQueue', () => {
  it('uses the server when it answers and the device when it does not', async () => {
    const { engine } = engineWith(downloaded());
    await engine.sync(); // the one from the start
    expect((await loadStudyQueue(engine, 'd1', defaultUserSettings)).source).toBe('server');
    vi.mocked(api).mockRejectedValue(new TypeError('Failed to fetch'));
    expect((await loadStudyQueue(engine, 'd1', defaultUserSettings)).source).toBe('device');
    expect(engine.getStatus().online).toBe(false);
    vi.mocked(api).mockRejectedValue(new ApiError(404, { detail: 'Deck not found.' }));
    await expect(loadStudyQueue(engine, 'd1', defaultUserSettings)).rejects.toThrow(
      'Deck not found.',
    );
  });
});

describe('settings page', () => {
  it('downloads and removes a deck', async () => {
    const { state } = engineWith({});
    show('/settings/offline');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Download Essen' }));
    expect(await screen.findByText('Available offline: 1 card')).toBeInTheDocument();
    expect(state.downloads).toEqual(['d1']);
    await user.click(await screen.findByRole('button', { name: 'Remove Essen from this device' }));
    expect(await screen.findByRole('button', { name: 'Download Essen' })).toBeInTheDocument();
    expect(state.notes).toEqual([]);
  });

  it('shows the queue, the licence limits and does not offer downloads offline', async () => {
    online = false;
    const { engine } = engineWith(downloaded());
    await engine.enqueue(reviewEvent('k1', T0));
    show('/settings/offline');
    expect(
      await screen.findByText(/2 pictures or recordings not available offline because of their/),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText('Answers waiting to sync').nextSibling).toHaveTextContent('1'),
    );
    expect(screen.getByText('Connection').nextSibling).toHaveTextContent('Offline');
    expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();
  });
});

describe('statusText', () => {
  const { engine } = { engine: new OfflineEngine({ userId: 'x' } as never) };
  const s = engine.getStatus();
  it('is silent when all is well and precise otherwise', () => {
    expect(statusText({ ...s, online: true })).toBeNull();
    // Every answer waits for a moment: a message would make the page jump each time.
    expect(statusText({ ...s, online: true, pending: 2 })).toBeNull();
    expect(statusText({ ...s, online: false, pending: 1 })).toMatch(
      /^Offline\. 1 answer waiting to sync/,
    );
    expect(statusText({ ...s, online: true, error: 'signed_out', pending: 1 })).toMatch(
      /sign in again/,
    );
    expect(statusText({ ...s, online: true, error: 'server' })).toMatch(/tried again/);
    expect(statusText({ ...s, online: true, error: 'storage' })).toMatch(/no storage left/);
  });
});

describe('StudyReminder', () => {
  it('appears only when enabled and something is due, once per study day', async () => {
    engineWith({});
    vi.mocked(api).mockResolvedValue(queue([], { new: 5, learning: 1, review: 2 }));
    show('/reminder');
    await Promise.resolve();
    expect(screen.queryByText(/due today/)).not.toBeInTheDocument();
    cleanup();
    const on = { ...defaultUserSettings, reminders: true };
    show('/reminder', on);
    expect(await screen.findByText('3 cards are due today.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Not today' }));
    expect(screen.queryByText(/due today/)).not.toBeInTheDocument();
    cleanup();
    show('/reminder', on);
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalled());
    expect(screen.queryByText(/due today/)).not.toBeInTheDocument();
  });
});
