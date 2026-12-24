import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { defaultUserSettings, type StudyCard, type UserSettings } from '@gvs/shared';
import { ReviewSender } from '@/lib/study/review-sender';
import { StudySession } from './study-session';
import { scrollNeeded } from './use-keep-visible';

const NOTE_ID = '0191d3f0-0000-7000-8000-000000000001';

function makeCard(over: Partial<StudyCard> = {}, note: Partial<StudyCard['note']> = {}): StudyCard {
  const due = new Date(Date.now() + 600_000).toISOString();
  return {
    cardId: 'a',
    noteId: NOTE_ID,
    deckId: 'd1',
    direction: 'en_to_de',
    memory: {} as never,
    isLeech: false,
    cloze: null,
    note: {
      german: 'Brot',
      english: 'bread',
      article: 'das',
      plural: 'Brote',
      infinitive: null,
      wordType: 'noun',
      cefrLevel: null,
      usageNotes: null,
      memoryHook: null,
      grammar: {},
      audioAssetId: null,
      imageAssetId: null,
      imageUrl: null,
      examples: [],
      ...note,
    },
    preview: { again: due, hard: due, good: due, easy: due },
    ...over,
  };
}
const cloze: StudyCard['cloze'] = {
  text: 'Ich kaufe ein Brot.',
  english: 'I buy a loaf.',
  gaps: [{ start: 14, end: 18 }],
  source: 'tatoeba',
  sourceId: '1',
  author: 'someone',
  licence: 'CC BY 2.0 FR',
};

let posted: { url: string; body: unknown }[];
let online = true;
beforeEach(() => {
  posted = [];
  online = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!online) throw new TypeError('Failed to fetch');
      posted.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response('{"recorded":1,"duplicates":0}', { status: 201 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(cards: StudyCard[], over: Partial<UserSettings> = {}) {
  const ratings: string[] = [];
  const ok = { reviewId: 'r', duplicate: false, memory: {} as never };
  const undone = vi.fn();
  const sender = new ReviewSender({
    submitReview: async (r) => (ratings.push(r.rating), ok),
    undoReview: async () => (undone(), ok),
  });
  render(
    <MemoryRouter>
      <StudySession
        cards={cards}
        settings={{ ...defaultUserSettings, typingMode: true, ...over }}
        sender={sender}
        onMore={() => {}}
      />
    </MemoryRouter>,
  );
  return { ratings, undone };
}
const field = () => screen.getByRole('textbox', { name: 'Type the German word' });
const verdict = () => screen.getByRole('region', { name: 'Your typed answer' });

describe('typing mode', () => {
  it('checks the answer, suggests a rating, records the result, and rates only on request', async () => {
    const user = userEvent.setup();
    const { ratings } = setup([makeCard()]);
    expect(field()).toHaveFocus();
    await user.keyboard('der Brot{Enter}');
    expect(verdict()).toHaveTextContent('Right word, wrong article');
    expect(verdict().querySelector('del')).toHaveTextContent('er');
    expect(verdict().querySelector('ins')).toHaveTextContent('as');
    expect(screen.getByRole('button', { name: /^Hard, .*, suggested$/ })).toBeInTheDocument();
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      url: '/api/boosters/results',
      body: {
        results: [{ kind: 'typing', noteId: NOTE_ID, correct: false, answer: 'der Brot' }],
      },
    });
    await user.keyboard('{Enter}'); // Enter once more must not accept the suggestion
    expect(ratings).toEqual([]);
    await user.keyboard('1'); // the user decides, against the suggestion
    expect(ratings).toEqual(['again']);
  });

  it('no shortcut fires while typing', async () => {
    const user = userEvent.setup();
    const { ratings, undone } = setup([
      makeCard({ cardId: 'a' }),
      makeCard({ cardId: 'b' }, { english: 'cheese', german: 'z 1', article: null }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.keyboard('3');
    expect(ratings).toEqual(['good']);
    expect(field()).toHaveFocus();
    await user.keyboard('z 1234{ArrowLeft}');
    expect(field()).toHaveValue('z 1234');
    expect(undone).not.toHaveBeenCalled();
    expect(ratings).toEqual(['good']);
    expect(screen.queryByRole('group', { name: 'Rate your answer' })).not.toBeInTheDocument();
    expect(screen.queryByText(/You rated this card/)).not.toBeInTheDocument();
  });

  it('a tap on the card goes to the field instead of giving the answer away', async () => {
    const user = userEvent.setup();
    setup([makeCard()]);
    field().blur();
    await user.click(screen.getByRole('group', { name: /^Question side of the card/ }));
    expect(field()).toHaveFocus();
    expect(screen.queryByText('Brot')).not.toBeInTheDocument();
  });

  it('typing can be skipped, and then nothing is recorded', async () => {
    const user = userEvent.setup();
    setup([makeCard()]);
    await user.keyboard('Br');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.getByRole('group', { name: 'Rate your answer' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Your typed answer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /suggested/ })).not.toBeInTheDocument();
    expect(posted).toHaveLength(0);
  });

  it('works without a connection', async () => {
    online = false;
    const failures = vi.fn();
    process.on('unhandledRejection', failures);
    const user = userEvent.setup();
    const { ratings } = setup([makeCard()]);
    await user.keyboard('das Brot{Enter}');
    expect(verdict()).toHaveTextContent('Correct');
    await user.keyboard('3');
    expect(ratings).toEqual(['good']);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    process.off('unhandledRejection', failures);
    expect(failures).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('swipes still rate after the answer was typed, and undo asks again with an empty field', async () => {
    const user = userEvent.setup();
    const { ratings } = setup([makeCard()]);
    await user.keyboard('das Brot{Enter}');
    const side = screen.getByRole('group', { name: 'Answer side of the card' });
    const at = (clientX: number) => ({ clientX, clientY: 100, pointerId: 1, pointerType: 'touch' });
    fireEvent.pointerDown(side, at(300));
    fireEvent.pointerMove(side, at(200));
    fireEvent.pointerUp(side, at(150));
    expect(ratings).toEqual(['hard']);
    await user.click(screen.getByRole('button', { name: 'Undo last answer' }));
    expect(field()).toHaveValue('');
  });

  it('turns off everything that would help or change the text', () => {
    setup([makeCard()]);
    for (const [name, value] of [
      ['autocomplete', 'off'],
      ['autocorrect', 'off'],
      ['autocapitalize', 'none'],
      ['spellcheck', 'false'],
      ['lang', 'de'],
    ])
      expect(field()).toHaveAttribute(name!, value);
  });

  it('is not offered on German to English cards or when switched off', () => {
    setup([makeCard({ direction: 'de_to_en' })]);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    cleanup();
    setup([makeCard()], { typingMode: false });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

describe('gap cards', () => {
  it.each(['image_english', 'english_only', 'image_only'] as const)(
    'show the sentence with a gap and its translation (%s)',
    async (frontLayout) => {
      const user = userEvent.setup();
      setup([makeCard({ direction: 'cloze', cloze }, { imageAssetId: 'i', imageUrl: '/x.png' })], {
        frontLayout,
        typingMode: false,
      });
      const front = screen.getByRole('group', { name: /^Question side of the card/ });
      expect(front).toHaveTextContent(/Ich kaufe ein\s+\./);
      expect(within(front).getByRole('img', { name: 'gap' })).toBeInTheDocument();
      expect(front).toHaveTextContent('I buy a loaf.');
      expect(front).not.toHaveTextContent('Brot');
      await user.click(screen.getByRole('button', { name: 'Show answer' }));
      const back = screen.getByRole('group', { name: 'Answer side of the card' });
      expect(back).toHaveTextContent('Ich kaufe ein Brot.');
      expect(back.querySelector('mark')).toHaveTextContent('Brot');
      expect(back).toHaveTextContent('das Brot');
      expect(back).toHaveTextContent('someone, CC BY 2.0 FR');
    },
  );

  it('take the missing word without an article', async () => {
    const user = userEvent.setup();
    setup([makeCard({ direction: 'cloze', cloze })]);
    await user.type(screen.getByRole('textbox', { name: 'Type the missing word' }), 'brot{Enter}');
    expect(verdict()).toHaveTextContent('Correct');
    expect(verdict()).toHaveTextContent(/start with a capital letter/);
  });
});

describe('back of the card', () => {
  const verb: Partial<StudyCard['note']> = {
    german: 'anrufen',
    english: 'to call',
    article: null,
    plural: null,
    infinitive: 'anrufen',
    wordType: 'verb',
    grammar: { separable: true, principalParts: { present3sg: ['ruft an'] } },
    memoryHook: { text: 'Ring the RUFfian', source: 'ai' },
    examples: [
      { german: 'Ich rufe dich an.', english: 'I call you.', audioAssetId: null, licence: null },
    ],
  };
  const marks = () => [...document.querySelectorAll('mark')].map((m) => m.textContent);

  it('marks both parts of a separable verb and shows the memory hook, labelled as AI', async () => {
    const user = userEvent.setup();
    setup([makeCard({ isLeech: true }, verb)], { typingMode: false });
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(marks()).toEqual(['rufe', 'an']);
    expect(screen.getByText('Ring the RUFfian')).toBeInTheDocument();
    expect(screen.getByText('Suggested by AI')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Get help with it' })).toHaveAttribute(
      'href',
      `/notes/${NOTE_ID}`,
    );
  });

  it('shows neither when these tools are switched off', async () => {
    const user = userEvent.setup();
    setup([makeCard({ isLeech: true }, verb)], {
      typingMode: false,
      separableHighlight: false,
      leechRescue: false,
    });
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(marks()).toEqual([]);
    expect(screen.getByText('Ich rufe dich an.')).toBeInTheDocument();
    expect(screen.queryByText('Ring the RUFfian')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Get help with it' })).not.toBeInTheDocument();
  });
});

describe('on-screen keyboard', () => {
  it('scrolls a covered field above the keyboard and leaves a visible one alone', () => {
    const visible = { offsetTop: 0, height: 400 };
    expect(scrollNeeded({ top: 500, bottom: 560 }, visible)).toBe(176);
    expect(scrollNeeded({ top: 100, bottom: 160 }, visible)).toBe(0);
    expect(scrollNeeded({ top: -50, bottom: 10 }, visible)).toBe(-66);
  });

  it('scrolls only when the room for it is on the page, and again when the keyboard grows', async () => {
    const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 768, scale: 1 });
    vi.stubGlobal('visualViewport', viewport);
    // A frame that comes before React has drawn: the order that a fast device can have.
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => (run(), 0));
    const room: (string | undefined)[] = [];
    vi.stubGlobal('scrollBy', () => {
      room.push(document.querySelector<HTMLElement>('div[aria-hidden][style]')?.style.height);
    });
    try {
      setup([makeCard()]);
      const field = screen.getByRole('textbox');
      expect(field).toHaveFocus();
      vi.spyOn(field.closest('form')!, 'getBoundingClientRect').mockReturnValue({
        top: 600,
        bottom: 660,
      } as DOMRect);
      const open = (height: number) => {
        viewport.height = window.innerHeight - height;
        viewport.dispatchEvent(new Event('resize'));
      };
      open(300);
      await waitFor(() => expect(room).toEqual(['300px']));
      open(350);
      await waitFor(() => expect(room).toEqual(['300px', '350px']));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
