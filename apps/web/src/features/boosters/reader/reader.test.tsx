import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { defaultUserSettings } from '@gvs/shared';
import type {
  FieldProvenance,
  GenerationDraft,
  Note,
  ReaderAnalysis,
  ReaderCandidate,
  ReaderEntry,
  ReaderWord,
  WordFamily,
} from '@gvs/shared';
import { findMarked, markOf, toParagraphs } from './reader-model';
import { ReaderNoteTools } from './note-tools';
import { ReaderPage } from './reader-page';
import { clearReader, emptyReader, loadReader, saveReader } from './reader-store';

const TEXT = 'Die Häuser sind alt.\nDas Band am Haus ist Quarkx.';
const HAUS_ID = '11111111-1111-4111-8111-111111111111';
const candidate = (over: Partial<ReaderCandidate>): ReaderCandidate => ({
  entryIds: [HAUS_ID],
  lemma: 'Haus',
  wordType: 'noun',
  article: 'das',
  likely: true,
  separated: false,
  rank: null,
  known: false,
  ...over,
});
const word = (surface: string, candidates: ReaderCandidate[] = [], known = false): ReaderWord => ({
  surface,
  candidates,
  surfaceKnown: known,
  rank: null,
});
const WORDS = [
  word('Häuser', [candidate({})]),
  word('alt', [candidate({ lemma: 'alt', wordType: 'adjective', article: null, known: true })]),
  word('Band', [
    candidate({ entryIds: ['b1'], lemma: 'Band', article: 'das' }),
    candidate({ entryIds: ['b2'], lemma: 'Band', article: 'der' }),
  ]),
  word('Haus', [candidate({})]),
  word('Quarkx'),
];
const occurrence = (w: number) => {
  const start = TEXT.indexOf(WORDS[w]!.surface);
  return { start, end: start + WORDS[w]!.surface.length, word: w };
};
const ANALYSIS: ReaderAnalysis = {
  sentences: [
    { start: 0, end: 20, words: [occurrence(0), occurrence(1)] },
    { start: 21, end: TEXT.length, words: [occurrence(2), occurrence(3), occurrence(4)] },
  ],
  words: WORDS,
  dictionaryAvailable: true,
  frequencyAvailable: true,
};
const field = (source: FieldProvenance['source'], over: Partial<FieldProvenance> = {}) => ({
  source,
  confidence: 0.9,
  warnings: [],
  reference: null,
  ...over,
});
const draft = (over: Partial<GenerationDraft> = {}): GenerationDraft => ({
  inputType: 'word',
  originalInput: 'Haus',
  german: 'Haus',
  english: 'house',
  wordType: 'noun',
  article: 'das',
  plural: 'Häuser',
  infinitive: null,
  grammar: {},
  usageNotes: null,
  cefrLevel: null,
  cefrEstimated: false,
  category: null,
  tags: [],
  examples: [],
  fields: {
    german: field('dictionary'),
    english: field('dictionary'),
    article: field('dictionary'),
    plural: field('dictionary'),
  },
  needsConfirmation: [],
  duplicates: [],
  ...over,
});
const entry = (over: Partial<ReaderEntry> = {}): ReaderEntry => ({
  entryId: HAUS_ID,
  glossesEn: ['house'],
  glossesDe: [],
  missing: [],
  source: { url: 'https://en.wiktionary.org/wiki/Haus', licence: 'CC BY-SA 4.0', attribution: 'W' },
  draft: draft(),
  ...over,
});
const FAMILY: WordFamily = {
  lemma: 'Krankenhaus',
  wordType: 'noun',
  article: 'das',
  dictionaryAvailable: true,
  inDictionary: true,
  splits: [
    [
      {
        entryId: 'k',
        lemma: 'krank',
        wordType: 'adjective',
        article: null,
        gloss: 'ill',
        noteId: null,
        written: 'krank',
        linking: 'en',
      },
      {
        entryId: 'h',
        lemma: 'Haus',
        wordType: 'noun',
        article: 'das',
        gloss: 'house',
        noteId: 'n1',
        written: 'haus',
        linking: '',
      },
    ],
  ],
  related: [
    {
      entryId: 'r',
      lemma: 'Häuschen',
      wordType: 'noun',
      article: 'das',
      gloss: 'cottage',
      noteId: null,
      reason: 'Haus + -chen',
      evidence: 'pattern',
    },
  ],
};

type Reply = { status?: number; body: unknown };
let routes: Record<string, (body: never) => Reply>;
let requests: { path: string; body: never }[];
beforeEach(() => {
  sessionStorage.clear();
  window.scrollBy = vi.fn() as never;
  Element.prototype.scrollIntoView = vi.fn();
  requests = [];
  routes = {
    '/api/me': () => ({
      body: { id: 'user-1', name: 'A', email: 'a@example.com', role: 'member' },
    }),
    '/api/me/settings': () => ({ body: defaultUserSettings }),
    '/api/decks': () => ({
      body: [
        { id: 'deck-1', name: 'First' },
        { id: 'deck-2', name: 'Reading' },
      ],
    }),
    '/api/boosters/reader/analyse': () => ({ body: ANALYSIS }),
    '/api/boosters/reader/entries': () => ({ body: { entries: [entry()] } }),
    '/api/boosters/families': () => ({ body: FAMILY }),
    '/api/generation/commit': (b: Record<string, unknown>) => ({
      status: 201,
      body: { id: 'note-1', infinitive: null, ...b },
    }),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.split('?')[0]!;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ path, body: body as never });
      const reply = routes[path]?.(body as never) ?? { status: 404, body: { title: path } };
      return new Response(JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (ui = <ReaderPage />) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
async function open() {
  show();
  await userEvent.click(await screen.findByLabelText('German text'));
  await userEvent.paste(TEXT);
  await userEvent.click(screen.getByRole('button', { name: 'Find new words' }));
  return screen.findByRole('group', { name: /Your text/ });
}
const wordButton = (text: HTMLElement, name: string) => within(text).getByRole('button', { name });
const sent = (path: string) => requests.filter((r) => r.path === path);

describe('reader page', () => {
  it('is not offered when it is switched off, and says where to switch it on', async () => {
    routes['/api/me/settings'] = () => ({ body: { ...defaultUserSettings, textReader: false } });
    show();
    expect(await screen.findByText(/switched off/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Learning tools/ })).toHaveAttribute(
      'href',
      '/settings/boosters',
    );
    expect(screen.queryByLabelText('German text')).toBeNull();
  });

  it('marks words in words, not only in colour, and has one tab stop with arrow keys', async () => {
    const text = await open();
    expect(text.textContent).toContain('Die Häuser sind alt.');
    expect(wordButton(text, 'Häuser')).toHaveAccessibleDescription('not in your decks');
    expect(wordButton(text, 'alt')).toHaveAccessibleDescription('in your decks');
    expect(wordButton(text, 'Quarkx')).toHaveAccessibleDescription('not in the dictionary');
    expect(
      within(text)
        .getAllByRole('button')
        .filter((b) => b.tabIndex === 0),
    ).toHaveLength(1);

    wordButton(text, 'Häuser').focus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(wordButton(text, 'Band')).toHaveFocus();
    expect(wordButton(text, 'Band').tabIndex).toBe(0);
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Band' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(wordButton(text, 'Band')).toHaveFocus();
  });

  it('makes a card with that exact sentence, and all occurrences become known', async () => {
    const text = await open();
    await userEvent.click(wordButton(text, 'Häuser'));
    expect(await screen.findByText('CC BY-SA 4.0', { exact: false })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create card' }));
    await userEvent.selectOptions(screen.getByLabelText('Deck'), 'deck-2');
    await userEvent.click(screen.getByRole('button', { name: 'Save card' }));
    expect(screen.getByText(/Enter the translation/)).toBeInTheDocument();
    expect(sent('/api/generation/commit')).toHaveLength(0);

    await userEvent.type(
      screen.getByLabelText('English translation of the sentence'),
      'The houses are old.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save card' }));
    await waitFor(() => expect(document.body).toHaveTextContent('Saved “das Haus”.'));
    expect(sent('/api/generation/commit')[0]!.body).toMatchObject({
      deckId: 'deck-2',
      german: 'Haus',
      article: 'das',
      examples: [
        { german: 'Die Häuser sind alt.', english: 'The houses are old.', source: 'user' },
      ],
      fieldMeta: { article: { source: 'dictionary' }, 'examples.0': { source: 'user' } },
    });
    expect(wordButton(text, 'Häuser')).toHaveAccessibleDescription('in your decks');
    expect(wordButton(text, 'Haus')).toHaveAccessibleDescription('in your decks');
    expect(wordButton(text, 'Band')).toHaveAccessibleDescription('not in your decks');
    expect(sent('/api/boosters/reader/analyse')).toHaveLength(1);

    const panel = within(screen.getByRole('complementary', { name: 'Word' }));
    await userEvent.click(panel.getByRole('button', { name: 'Next new word' }));
    expect(await screen.findByRole('heading', { name: 'Band' })).toBeInTheDocument();
  });

  it('never picks one of several words by itself', async () => {
    const text = await open();
    await userEvent.click(wordButton(text, 'Band'));
    const group = await screen.findByRole('group', { name: 'Which word is it here?' });
    for (const r of within(group).getAllByRole('radio')) expect(r).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Create card' })).toBeNull();
    await userEvent.click(within(group).getByRole('radio', { name: /der Band/ }));
    await waitFor(() =>
      expect(sent('/api/boosters/reader/entries')[0]!.body).toEqual({ entryIds: ['b2'] }),
    );
  });

  it('labels an AI translation until the user edits it, and an AI article must be confirmed', async () => {
    routes['/api/generation/preview'] = () => ({
      body: {
        draft: draft({
          german: 'Quarkx',
          english: 'x',
          fields: {
            german: field('user'),
            english: field('ai'),
            article: field('ai', { warnings: ['Gender suggested by AI only.'] }),
          },
          needsConfirmation: ['article'],
        }),
        providersUsed: ['gemini'],
        degraded: false,
        degradedReason: null,
      },
    });
    routes['/api/boosters/reader/translate'] = () => ({
      body: { english: 'AI text.', model: 'm1' },
    });
    const text = await open();
    await userEvent.click(wordButton(text, 'Quarkx'));
    await userEvent.click(await screen.findByRole('button', { name: 'Create card' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Suggest with AI' }));
    expect(await screen.findByText(/Translation suggested by AI/)).toBeInTheDocument();
    expect(sent('/api/boosters/reader/translate')[0]!.body).toEqual({
      sentence: 'Das Band am Haus ist Quarkx.',
    });

    const save = screen.getByRole('button', { name: 'Save card' });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByLabelText('I checked this article'));
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await screen.findByText(/Saved/);
    expect(sent('/api/generation/commit')[0]!.body).toMatchObject({
      fieldMeta: {
        article: { source: 'user', reference: 'Checked by you; suggested by: ai' },
        'examples.0.english': { source: 'ai' },
      },
    });
    expect(wordButton(text, 'Quarkx')).toHaveAccessibleDescription('in your decks');

    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await userEvent.click(wordButton(text, 'Quarkx'));
    await userEvent.click(await screen.findByRole('button', { name: 'Create card' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Suggest with AI' }));
    await screen.findByText(/Translation suggested by AI/);
    await userEvent.type(screen.getByLabelText('English translation of the sentence'), '!');
    expect(screen.queryByText(/Translation suggested by AI/)).toBeNull();
  });

  it('keeps the text in this tab until it is cleared', async () => {
    await open();
    cleanup();
    show();
    expect(await screen.findByRole('group', { name: /Your text/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(await screen.findByLabelText('German text')).toHaveValue('');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('Häuser');
  });

  it('says so when no dictionary is imported, and keeps the text when the server fails', async () => {
    routes['/api/boosters/reader/analyse'] = () => ({ status: 500, body: { title: 'x' } });
    show();
    await userEvent.click(await screen.findByLabelText('German text'));
    await userEvent.paste(TEXT);
    await userEvent.click(screen.getByRole('button', { name: 'Find new words' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please try again');
    expect(screen.getByLabelText('German text')).toHaveValue(TEXT);
    routes['/api/boosters/reader/analyse'] = () => ({
      body: { ...ANALYSIS, dictionaryAvailable: false },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Find new words' }));
    expect(await screen.findByText(/No dictionary is imported/)).toBeInTheDocument();
  });
});

describe('stored text', () => {
  it('belongs to one user', () => {
    saveReader('a', { ...emptyReader, text: 'private' });
    expect(loadReader('a').text).toBe('private');
    expect(loadReader('b').text).toBe('');
    expect(loadReader('a').text).toBe('');
    saveReader('a', { ...emptyReader, text: 'private' });
    clearReader();
    expect(sessionStorage).toHaveLength(0);
  });
});

describe('model', () => {
  it('groups paragraphs, hides common words and goes round at the end', () => {
    const paragraphs = toParagraphs(TEXT, ANALYSIS);
    expect(paragraphs).toHaveLength(2);
    const tokens = paragraphs.flatMap((p) => p.sentences.flatMap((s) => s.tokens));
    expect(tokens.map((t) => t.index)).toEqual([0, 1, 2, 3, 4]);
    const marks = WORDS.map((w) => markOf(w, false));
    expect(marks).toEqual(['unknown', 'known', 'unknown', 'unknown', 'missing']);
    expect(findMarked(tokens, marks, 0, 1)).toBe(2);
    expect(findMarked(tokens, marks, 4, 1)).toBe(0);
    expect(findMarked(tokens, marks, 0, -1)).toBe(4);
    expect(
      findMarked(
        tokens,
        marks.map(() => 'known'),
        0,
        1,
      ),
    ).toBeNull();
    const common = { ...WORDS[0]!, rank: 20 };
    expect([markOf(common, false), markOf(common, true)]).toEqual(['unknown', 'common']);
  });
});

describe('word family on the word page', () => {
  const note = { id: 'n9', deckId: 'deck-1', wordType: 'noun' } as Note;
  it('shows parts and related words as suggestions, with what is already in a deck', async () => {
    show(<ReaderNoteTools note={note} />);
    expect(await screen.findByTestId('split')).toHaveTextContent('krank + -en- + das Haus');
    expect(screen.getByText('Possibly related: Haus + -chen')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /In your decks: Haus/ })).toHaveAttribute(
      'href',
      '/notes/n1',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create card for Häuschen' }));
    expect(await screen.findByRole('form', { name: 'New card' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/translation of the sentence/)).toBeNull();
  });
  it('is hidden when switched off, and for sentences', async () => {
    routes['/api/me/settings'] = () => ({ body: { ...defaultUserSettings, wordFamilies: false } });
    const { container } = show(<ReaderNoteTools note={note} />);
    await waitFor(() => expect(sent('/api/me/settings')).toHaveLength(1));
    expect(container).toBeEmptyDOMElement();
    cleanup();
    routes['/api/me/settings'] = () => ({ body: defaultUserSettings });
    show(<ReaderNoteTools note={{ ...note, wordType: 'sentence' }} />);
    await waitFor(() => expect(sent('/api/me/settings')).toHaveLength(2));
    expect(screen.queryByText('Word family')).toBeNull();
    expect(sent('/api/boosters/families')).toHaveLength(0);
  });
});
