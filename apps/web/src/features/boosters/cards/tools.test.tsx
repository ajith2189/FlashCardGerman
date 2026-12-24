import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { defaultUserSettings, type Note, type UserSettings } from '@gvs/shared';
import { LeechesPage } from './leeches-page';
import { CardNoteTools } from './note-tools';

const note = (over: Partial<Note> = {}): Note => ({
  id: 'n1',
  deckId: 'd1',
  inputType: 'word',
  originalInput: null,
  german: 'Schloss',
  english: 'castle; lock',
  wordType: 'noun',
  article: 'das',
  plural: 'Schlösser',
  infinitive: null,
  grammar: {},
  usageNotes: null,
  memoryHook: null,
  cefrLevel: null,
  cefrEstimated: false,
  category: null,
  tags: [],
  fieldMeta: {},
  sources: [],
  imageAssetId: null,
  audioAssetId: null,
  examples: [],
  cards: [
    {
      id: 'c1',
      direction: 'en_to_de',
      state: 'review',
      due: '2026-12-24T00:00:00Z',
      suspended: false,
      isLeech: true,
      cloze: null,
    },
  ],
  version: 1,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  ...over,
});

let settings: UserSettings;
let sent: { route: string; body: unknown }[];
let answers: Record<string, { status?: number; body: unknown }>;
beforeEach(() => {
  settings = defaultUserSettings;
  sent = [];
  answers = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const route = `${init?.method ?? 'GET'} ${url}`;
      if (init?.method !== 'GET')
        sent.push({ route, body: JSON.parse(String(init?.body ?? null)) });
      const fixed: Record<string, unknown> = {
        'GET /api/me/settings': settings,
        'GET /api/me': { id: 'u1' },
        'GET /api/boosters/leeches': { items: [{ note: note(), lapses: 9, suspended: false }] },
        'GET /api/boosters/cloze?noteId=n1': { options: [] },
      };
      const a = answers[route];
      return new Response(JSON.stringify(a ? a.body : (fixed[route] ?? {})), {
        status: a?.status ?? 200,
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const show = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

describe('memory hook', () => {
  const SUGGEST = 'POST /api/boosters/leeches/n1/hook-suggestion';
  const SAVE = 'PUT /api/boosters/notes/n1/memory-hook';
  beforeEach(() => {
    answers[SUGGEST] = { body: { text: 'A castle has a lock.', source: 'ai' } };
  });
  const suggest = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Suggest one with AI' }));
    return screen.findByRole('textbox', { name: /Memory hook/ });
  };

  it('labels a suggestion as AI, and saves it only when asked', async () => {
    show(<LeechesPage />);
    const field = await suggest();
    expect(field).toHaveValue('A castle has a lock.');
    expect(screen.getByText('Suggested by AI')).toBeInTheDocument();
    expect(sent.map((s) => s.route)).toEqual([SUGGEST]);
    await userEvent.click(screen.getByRole('button', { name: 'Save memory hook' }));
    await waitFor(() =>
      expect(sent[1]).toEqual({
        route: SAVE,
        body: { text: 'A castle has a lock.', source: 'ai' },
      }),
    );
  });

  it('drops the label as soon as the user changes the text', async () => {
    show(<LeechesPage />);
    await userEvent.type(await suggest(), '!');
    expect(screen.queryByText('Suggested by AI')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save memory hook' }));
    await waitFor(() => expect(sent[1]!.body).toMatchObject({ source: 'user' }));
  });

  it('explains that no provider is set up', async () => {
    answers[SUGGEST] = { status: 503, body: { status: 503, code: 'ai_not_configured' } };
    show(<LeechesPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Suggest one with AI' }));
    expect(await screen.findByText(/No AI provider is set up/)).toBeInTheDocument();
  });
});

describe('difficult words', () => {
  it('pauses a word and splits it by meaning, without filling in article or plural', async () => {
    show(<LeechesPage />);
    expect(await screen.findByText('Forgotten 9 times')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Pause this word' }));
    await waitFor(() =>
      expect(sent[0]!.body).toEqual({ action: 'suspend', noteIds: ['n1'], suspended: true }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Split into smaller words' }));
    const dialog = screen.getByRole('dialog');
    const values = (label: string) =>
      within(dialog)
        .getAllByLabelText(label)
        .map((e) => (e as HTMLInputElement).value);
    expect(values('English')).toEqual(['castle', 'lock']);
    expect(values('Article')).toEqual(['', '']);
    expect(values('Plural (optional)')).toEqual(['', '']);
  });

  it('is not offered when switched off', async () => {
    settings = { ...settings, leechRescue: false };
    show(<LeechesPage />);
    expect(await screen.findByText(/switched off/)).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith('/api/boosters/leeches', expect.anything());
  });
});

describe('word page', () => {
  it('offers only the tools that are switched on', async () => {
    const verb = note({ wordType: 'verb', article: null, plural: null, audioAssetId: 'a' });
    show(<CardNoteTools note={verb} />);
    await screen.findByRole('heading', { name: 'Gap cards' });
    const headings = () => screen.queryAllByRole('heading').map((h) => h.textContent);
    expect(headings()).toEqual([
      'Help with this difficult word',
      'Gap cards',
      'Forms of the verb',
      'Say it yourself',
    ]);
    cleanup();
    settings = {
      ...settings,
      leechRescue: false,
      clozeCards: false,
      separableHighlight: false,
      shadowing: false,
    };
    show(<CardNoteTools note={verb} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(headings()).toEqual([]);
  });

  it('shows missing verb forms as missing, with source and licence', async () => {
    answers['GET /api/boosters/conjugation/n1'] = {
      body: {
        infinitive: 'gehen',
        reason: null,
        table: {
          present: ['gehe', 'gehst', 'geht', null, 'geht', null],
          preterite: ['ging', 'gingst', 'ging', 'gingen', 'gingt', 'gingen'],
          past: 'ging',
          participle: 'gegangen',
          auxiliary: 'sein',
          infinitiveZu: null,
          separable: null,
          source: {
            name: 'Wiktionary',
            url: 'https://x',
            licence: 'CC BY-SA 4.0',
            attribution: '',
          },
        },
      },
    };
    show(<CardNoteTools note={note({ wordType: 'verb', article: null, plural: null })} />);
    const row = await screen.findByRole('row', { name: /^wir/ });
    expect(
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['not listed', 'gingen']);
    expect(screen.getByText(/CC BY-SA 4.0/)).toBeInTheDocument();
  });

  it('gives the reason when a sentence gets no gap', async () => {
    const option = { english: 'x', cardId: null };
    answers['GET /api/boosters/cloze?noteId=n1'] = {
      body: {
        options: [
          {
            ...option,
            exampleId: 'e1',
            german: 'Das Schloss ist alt.',
            gaps: [{ start: 4, end: 11 }],
            reason: null,
          },
          {
            ...option,
            exampleId: 'e2',
            german: 'Es regnet.',
            gaps: null,
            reason: 'word_not_found',
          },
        ],
      },
    };
    show(<CardNoteTools note={note()} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add a gap card: Das Schloss ist alt.' }),
    );
    expect(sent[0]).toEqual({
      route: 'POST /api/boosters/cloze',
      body: { noteId: 'n1', exampleId: 'e1' },
    });
    expect(screen.getByText(/No gap card: The word was not found/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Add a gap card/ })).toHaveLength(1);
  });
});
