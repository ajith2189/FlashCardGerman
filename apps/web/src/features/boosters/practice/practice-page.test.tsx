import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import {
  defaultUserSettings,
  type ArticleQuizItem,
  type BoosterResult,
  type Confusables,
  type ConfusableWord,
  type ListeningItem,
  type UserSettings,
} from '@gvs/shared';
import { PracticePage } from './practice-page';

type Reply = { status?: number; body: unknown };
let user = 0;

function setup(
  path: string,
  handlers: Record<string, (body: unknown, url: string) => Reply>,
  settings: Partial<UserSettings> = {},
) {
  user += 1; // the sender lives as long as the page: every test is another user
  const calls: { key: string; url: string; body: unknown }[] = [];
  const all: typeof handlers = {
    'GET /api/me': () => ({ body: { id: `user-${user}` } }),
    'GET /api/me/settings': () => ({ body: { ...defaultUserSettings, ...settings } }),
    'GET /api/decks': () => ({ body: [{ id: 'd1', name: 'Food' }] }),
    'GET /api/boosters/gender-mastery': () => ({
      body: {
        minimum: { overall: 20, perArticle: 10 },
        overall: { answers: 24, correct: 18, accuracy: 0.75 },
        articles: [
          { article: 'der', answers: 14, correct: 7, accuracy: 0.5 },
          { article: 'die', answers: 10, correct: 11, accuracy: 1 },
          { article: 'das', answers: 0, correct: 0, accuracy: null },
        ],
        oftenWrong: [
          { noteId: 'n9', german: 'Tisch', english: 'table', article: 'der', wrong: 3, answers: 4 },
        ],
      },
    }),
    'POST /api/boosters/results': () => ({ status: 201, body: { recorded: 1, duplicates: 0 } }),
    ...handlers,
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.split('?')[0]}`;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ key, url, body });
    const { status = 200, body: out } = all[key]?.(body, url) ?? {
      status: 404,
      body: { detail: `no handler for ${key}` },
    };
    return new Response(JSON.stringify(out), { status });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="practice/*" element={<PracticePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const sent = () =>
    calls
      .filter((c) => c.key === 'POST /api/boosters/results')
      .flatMap((c) => (c.body as { results: BoosterResult[] }).results);
  return { calls, sent, user: userEvent.setup() };
}

const noun = (
  german: string,
  article: 'der' | 'die' | 'das',
  x: Partial<ArticleQuizItem> = {},
) => ({
  noteId: `id-${german}`,
  german,
  english: `EN ${german}`,
  article,
  accepted: [article],
  homonyms: [],
  imageUrl: null,
  imageAttribution: null,
  audioAssetId: null,
  ...x,
});
const quiz = (items: ArticleQuizItem[]) => () => ({
  body: { items, available: items.length, leftOut: { count: 0, items: [] } },
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('practice hub', () => {
  it('offers every exercise that is on, and the article mastery', async () => {
    setup('/practice', {});
    const links = await screen.findAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(
      expect.arrayContaining([
        '/practice/articles',
        '/practice/listening',
        '/practice/confusables',
        '/leeches',
        '/reader',
      ]),
    );
    expect(await screen.findByText('75%')).toBeInTheDocument();
    expect(screen.getByText('Not enough data: 0 of 10 answers')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /der Tisch.*wrong 3 of 4/ })).toHaveAttribute(
      'href',
      '/notes/n9',
    );
  });

  it('hides what is off', async () => {
    const { calls } = setup(
      '/practice',
      {},
      { articleTrainer: false, leechRescue: false, textReader: false },
    );
    await screen.findByRole('link', { name: /Listening drill/ });
    expect(screen.queryByRole('link', { name: /Article trainer|Difficult|reader/ })).toBeNull();
    expect(screen.queryByText('Article mastery')).toBeNull();
    expect(calls.map((c) => c.key)).not.toContain('GET /api/boosters/gender-mastery');
  });

  it.each([
    ['articles', 'articleTrainer'],
    ['listening', 'listeningDrill'],
    ['confusables', 'confusablePairs'],
    ['confusables/quiz', 'confusablePairs'],
  ])('a direct link to %s says when it is off', async (path, setting) => {
    const { calls } = setup(`/practice/${path}`, {}, { [setting]: false });
    expect(await screen.findByText(/This exercise is switched off/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change it in the settings' })).toHaveAttribute(
      'href',
      '/settings/boosters',
    );
    expect(calls.some((c) => c.url.includes('/api/boosters/'))).toBe(false);
  });
});

describe('article trainer', () => {
  const start = async (u: ReturnType<typeof userEvent.setup>) =>
    u.click(await screen.findByRole('button', { name: 'Start' }));

  it('does not give the answer away before it is given', async () => {
    const { user } = setup('/practice/articles', {
      'GET /api/boosters/article-quiz': quiz([
        noun('Tisch', 'der', {
          imageUrl: 'https://example.org/tisch.jpg',
          imageAttribution: 'Der Tisch, by Ann, CC BY 4.0',
          audioAssetId: 'audio1',
          homonyms: [{ article: 'die', english: 'something else' }],
        }),
      ]),
    });
    await start(user);
    const word = await screen.findByRole('heading', { name: 'Tisch' });
    expect(word).toHaveFocus();
    const main = word.closest('div.space-y-6') as HTMLElement;
    const group = within(main).getByRole('group', { name: 'Choose the article' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['der', 'die', 'das']);
    // The three buttons are equal, and nothing else names an article: no text, label, picture text or colour.
    expect(
      new Set(
        within(group)
          .getAllByRole('button')
          .map((b) => b.className),
      ).size,
    ).toBe(1);
    const rest = main.cloneNode(true) as HTMLElement;
    rest.querySelector('[role=group]')!.remove();
    expect(rest.innerHTML).not.toMatch(/\b(der|die|das|text-der|text-die|text-das)\b/i);
    expect(main.querySelector('img')).toHaveAttribute('alt', '');
    expect(screen.queryByRole('button', { name: /Play audio/ })).toBeNull();

    await user.click(within(group).getByRole('button', { name: 'der' }));
    expect(screen.getByRole('status')).toHaveTextContent('Right: der Tisch');
    expect(screen.getByRole('status')).toHaveTextContent('die Tisch means “something else”');
    expect(screen.getByText('Der Tisch, by Ann, CC BY 4.0')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Play audio/ })).toBeInTheDocument();
  });

  it('plays a round with the keyboard, repeats missed nouns and records only first tries', async () => {
    const { user, sent, calls } = setup('/practice/articles?deck=d1', {
      'GET /api/boosters/article-quiz': quiz([
        noun('Tisch', 'der'),
        noun('Teil', 'der', { accepted: ['der', 'das'] }),
        noun('Lampe', 'die'),
      ]),
    });
    await start(user);
    expect(calls.find((c) => c.key.endsWith('article-quiz'))!.url).toContain('deckId=d1');
    await screen.findByRole('heading', { name: 'Tisch' });
    await user.keyboard('2');
    expect(screen.getByRole('status')).toHaveTextContent('✗ Not “die”. It is der Tisch.');
    await user.keyboard('1'); // too late
    expect(screen.getByRole('status')).toHaveTextContent('Not “die”');
    await user.keyboard('{Enter}'); // the Next button has the focus
    await screen.findByRole('heading', { name: 'Teil' });
    await user.keyboard('3');
    expect(screen.getByRole('status')).toHaveTextContent('Right: das Teil');
    expect(screen.getByRole('status')).toHaveTextContent('Also right: der Teil');
    await user.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Lampe' });
    await user.keyboard('2');
    // Right, nothing to read: goes on alone.
    expect(
      await screen.findByRole('heading', { name: '2 of 3 right' }, { timeout: 3000 }),
    ).toHaveFocus();
    expect(screen.getByRole('link', { name: /der Tisch/ })).toHaveAttribute(
      'href',
      '/notes/id-Tisch',
    );

    await user.click(screen.getByRole('button', { name: 'Practise the missed ones again' }));
    await screen.findByRole('heading', { name: 'Tisch' });
    expect(screen.getByText(/second try, not counted/)).toBeInTheDocument();
    await user.keyboard('1');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('You have now got all of them.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '2 of 3 right' })).toBeInTheDocument();

    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent().map((r) => [r.kind, r.noteId, r.answer, r.correct])).toEqual([
      ['article-quiz', 'id-Tisch', 'die', false],
      ['article-quiz', 'id-Teil', 'das', true],
      ['article-quiz', 'id-Lampe', 'die', true],
    ]);
    expect(new Set(sent().map((r) => r.clientResultId)).size).toBe(3);
  });

  it('a failed send does not stop the round; the answers are sent later', async () => {
    let up = false;
    const { user, sent } = setup('/practice/articles', {
      'GET /api/boosters/article-quiz': quiz([noun('Tisch', 'der')]),
      'POST /api/boosters/results': () =>
        up
          ? { status: 201, body: { recorded: 1, duplicates: 0 } }
          : { status: 503, body: { title: 'down' } },
    });
    await start(user);
    await screen.findByRole('heading', { name: 'Tisch' });
    await user.keyboard('2');
    await user.keyboard('{Enter}');
    await screen.findByRole('heading', { name: '0 of 1 right' });
    expect(await screen.findByText(/1 answer is not saved on the server yet/)).toBeInTheDocument();
    up = true;
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(screen.queryByText(/not saved on the server/)).toBeNull());
    const all = sent();
    expect(new Set(all.map((r) => r.clientResultId)).size).toBe(1);
  });

  it('explains why there is nothing to ask', async () => {
    const { user } = setup('/practice/articles', {
      'GET /api/boosters/article-quiz': () => ({
        body: {
          items: [],
          available: 0,
          leftOut: { count: 1, items: [{ noteId: 'n1', german: 'Quark', reason: 'ai-only' }] },
        },
      }),
    });
    await start(user);
    expect(await screen.findByText(/no noun to practise here/)).toBeInTheDocument();
    expect(screen.getByText(/only an AI suggestion/)).toBeInTheDocument();
  });
});

describe('listening drill', () => {
  const sentence: ListeningItem = {
    exampleId: 'e1',
    noteId: 'n1',
    word: 'das Brot',
    german: 'Schönes Brot kaufe ich.',
    english: 'I buy nice bread.',
    sentenceAuthor: 'Bea',
    sentenceLicence: 'CC BY 2.0',
    audioAssetId: 'a1',
    recording: {
      author: 'Speaker',
      licence: 'CC BY-NC 4.0',
      licenceUrl: 'https://example.org/l',
      attribution: 'Audio by Speaker',
      ncLicence: true,
    },
  };
  const drill = (items: ListeningItem[], x = {}) => ({
    'GET /api/boosters/listening': () => ({
      body: { items, sentences: items.length, withRecording: items.length, missing: [], ...x },
    }),
  });

  it('plays the recording at two speeds, checks tolerantly and shows licence and author', async () => {
    const played: { src: string; rate: number }[] = [];
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (
      this: HTMLMediaElement,
    ) {
      played.push({ src: this.src, rate: this.playbackRate });
    });
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const speak = vi.fn();
    vi.stubGlobal('speechSynthesis', { speak });
    const { user, sent } = setup('/practice/listening', drill([sentence]), { audioRate: 1.2 });
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    const play = await screen.findByRole('button', { name: 'Play the sentence' });
    expect(play).toHaveFocus();
    // Nothing on the page tells what will be said.
    expect(document.body.textContent).not.toMatch(/Schönes|nice bread|das Brot/);
    await user.click(play);
    await user.click(screen.getByRole('button', { name: 'Play the sentence slowly' }));
    expect(played.map((p) => [new URL(p.src).pathname, p.rate])).toEqual([
      ['/api/media/a1/file', 1.2],
      ['/api/media/a1/file', 0.84],
    ]);
    const input = screen.getByLabelText('What do you hear?');
    expect(input).toHaveFocus();
    await user.type(input, 'schoenes brod kaufe ich{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent('Not quite');
    expect([...document.querySelectorAll('mark')].map((m) => m.textContent)).toEqual([
      'brod',
      'Brot',
    ]);
    expect(screen.getByText('I buy nice bread.')).toBeInTheDocument();
    expect(screen.getByText(/Audio by Speaker, CC BY-NC 4.0/)).toBeInTheDocument();
    expect(screen.getByText(/Bea, CC BY 2.0/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: '0 of 1 right' })).toBeInTheDocument();
    await waitFor(() =>
      expect(sent()).toMatchObject([
        { kind: 'listening', noteId: 'n1', correct: false, answer: 'schoenes brod kaufe ich' },
      ]),
    );
    expect(speak).not.toHaveBeenCalled();
  });

  it('says why there is nothing to practise and where to find a recording', async () => {
    const { user } = setup(
      '/practice/listening',
      drill([], {
        sentences: 3,
        missing: [{ noteId: 'n7', word: 'das Haus', recordingKnown: true }],
      }),
    );
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    expect(await screen.findByText(/no human recording attached yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'das Haus' })).toHaveAttribute('href', '/notes/n7');
    expect(screen.getByText('Recording available on Tatoeba')).toBeInTheDocument();
  });
});

describe('confusable words', () => {
  const word = (german: string, english: string): ConfusableWord => ({
    noteId: `id-${german}`,
    german,
    english,
    article: null,
    wordType: 'verb',
    lapses: german === 'lernen' ? 2 : 0,
    examples: [],
  });
  const pair = {
    a: word('lernen', 'to learn'),
    b: word('lehren', 'to teach'),
    reasons: [
      {
        type: 'mixed-up' as const,
        askedNoteId: 'id-lernen',
        answeredNoteId: 'id-lehren',
        times: 2,
        lastAt: '2026-12-01T10:00:00.000Z',
      },
      { type: 'similar' as const, distance: 2 },
    ],
    contrastNote: null as string | null,
  };

  it('explains a pair, saves a note, hides and restores it', async () => {
    const state = { note: null as string | null, dismissed: false };
    const { user, calls } = setup('/practice/confusables', {
      'GET /api/boosters/confusables': () => {
        const p = { ...pair, contrastNote: state.note };
        const body: Confusables = state.dismissed
          ? { pairs: [], total: 0, dismissed: [p] }
          : { pairs: [p], total: 1, dismissed: [] };
        return { body };
      },
      'PUT /api/boosters/confusables': (body) => {
        const b = body as { contrastNote: string | null; dismissed: boolean };
        state.note = b.contrastNote;
        state.dismissed = b.dismissed;
        return { body: b };
      },
    });
    expect(await screen.findByText('You typed “lehren” for “lernen” 2 times.')).toBeInTheDocument();
    expect(screen.getByText('Similar spelling: 2 letters are different.')).toBeInTheDocument();
    expect(screen.getByText('Forgotten 2 times in reviews')).toBeInTheDocument();
    expect(document.querySelectorAll('mark').length).toBeGreaterThan(1);
    const save = screen.getByRole('button', { name: 'Save note' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText(/how do you tell them apart/), 'Lehrer lehren');
    await user.click(save);
    await waitFor(() => expect(state.note).toBe('Lehrer lehren'));
    await waitFor(() => expect(save).toBeDisabled());

    await user.click(screen.getByRole('button', { name: 'Hide lernen / lehren' }));
    await waitFor(() => expect(screen.getByText(/is hidden/)).toHaveFocus());
    expect(state).toEqual({ note: 'Lehrer lehren', dismissed: true });
    await user.click(await screen.findByText('Hidden pairs (1)'));
    await user.click(screen.getByRole('button', { name: 'Show lernen / lehren again' }));
    expect(await screen.findByText('Forgotten 2 times in reviews')).toBeInTheDocument();
    expect(calls.filter((c) => c.key.startsWith('PUT'))).toHaveLength(3);
    expect(state).toEqual({ note: 'Lehrer lehren', dismissed: false });
  });

  it('asks which word fits and records the choice', async () => {
    const { user, sent } = setup('/practice/confusables/quiz', {
      'GET /api/boosters/confusables': () => ({ body: { pairs: [pair], total: 1, dismissed: [] } }),
    });
    const question = await screen.findByText(/Which word means/);
    const [target, other] = question.textContent!.includes('learn')
      ? ['lernen', 'lehren']
      : ['lehren', 'lernen'];
    await user.click(screen.getByRole('button', { name: other }));
    expect(screen.getByRole('status')).toHaveTextContent(`It is “${target}”`);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: '0 of 1 right' });
    await waitFor(() =>
      expect(sent()).toMatchObject([
        { kind: 'confusables', noteId: `id-${target}`, correct: false, answer: other },
      ]),
    );
  });
});
