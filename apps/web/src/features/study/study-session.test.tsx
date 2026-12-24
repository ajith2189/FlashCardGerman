import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { defaultUserSettings, type ReviewResult, type StudyCard } from '@gvs/shared';
import { ReviewSender, type ReviewTransport } from '@/lib/study/review-sender';
import { StudySession } from './study-session';

const result: ReviewResult = { reviewId: 'r', duplicate: false, memory: {} as never };

function makeCard(
  over: Partial<StudyCard['note']> & { id: string; direction?: StudyCard['direction'] },
): StudyCard {
  const { id, direction, ...note } = over;
  const base = Date.now();
  return {
    cardId: id,
    noteId: `n-${id}`,
    deckId: 'd1',
    direction: direction ?? 'en_to_de',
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
      cefrLevel: 'A1',
      usageNotes: 'Everyday word.',
      memoryHook: null,
      grammar: {},
      audioAssetId: null,
      imageAssetId: null,
      imageUrl: null,
      examples: [
        {
          german: 'Ich kaufe ein Brot.',
          english: 'I buy a loaf.',
          audioAssetId: null,
          licence: 'CC BY 2.0 FR',
        },
      ],
      ...note,
    },
    preview: {
      again: new Date(base + 70_000).toISOString(),
      hard: new Date(base + 6 * 60_000).toISOString(),
      good: new Date(base + 10 * 60_000).toISOString(),
      easy: new Date(base + 4 * 86_400_000).toISOString(),
    },
  };
}

function setup(cards: StudyCard[], settings = defaultUserSettings) {
  const submitted: Array<{ cardId: string; rating: string; id: string }> = [];
  const undone: string[] = [];
  const transport: ReviewTransport = {
    submitReview: async (r) => (
      submitted.push({ cardId: r.cardId, rating: r.rating, id: r.clientReviewId }),
      result
    ),
    undoReview: async (u) => (undone.push(u.undoesClientReviewId), result),
  };
  const sender = new ReviewSender(transport);
  const onMore = vi.fn();
  render(
    <MemoryRouter>
      <StudySession cards={cards} settings={settings} sender={sender} onMore={onMore} />
    </MemoryRouter>,
  );
  return { submitted, undone, onMore, sender };
}

afterEach(cleanup);

describe('StudySession', () => {
  it('shows the English prompt first, hides German, then reveals the back with details', async () => {
    const user = userEvent.setup();
    setup([makeCard({ id: 'a' })]);
    expect(screen.getByText('bread')).toBeInTheDocument();
    expect(screen.queryByText('Brot')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.getByText('das')).toBeInTheDocument();
    expect(screen.getByText('das').parentElement).toHaveTextContent('das Brot');
    expect(screen.getByText('Brote')).toBeInTheDocument();
    expect(screen.getByText('Ich kaufe ein Brot.')).toBeInTheDocument();
    expect(screen.getByText('CEFR A1')).toBeInTheDocument();
    expect(screen.getByText('Everyday word.')).toBeInTheDocument();
  });

  it('shows the German word first for de_to_en cards', () => {
    setup([makeCard({ id: 'a', direction: 'de_to_en' })]);
    expect(screen.getByText(/Brot/)).toBeInTheDocument();
    expect(screen.queryByText('bread')).not.toBeInTheDocument();
  });

  it('shows predicted intervals on the four rating buttons and keeps targets at least 44 px tall', async () => {
    const user = userEvent.setup();
    setup([makeCard({ id: 'a' })]);
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    const group = screen.getByRole('group', { name: 'Rate your answer' });
    const buttons = Array.from(group.querySelectorAll('button'));
    expect(buttons).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Again, next review in 1 min' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Good, next review in 10 min' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Easy, next review in 4 d' })).toBeInTheDocument();
    for (const b of buttons) expect(b.className).toMatch(/min-h-(16|20)/);
  });

  it('flips with space, rates with keys 1 to 4, advances, and ends with a summary', async () => {
    const user = userEvent.setup();
    const { submitted } = setup([
      makeCard({ id: 'a' }),
      makeCard({ id: 'b', german: 'Käse', english: 'cheese', article: 'der' }),
    ]);
    await user.keyboard('3'); // not revealed: ignored
    expect(submitted).toHaveLength(0);
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: '3' });
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]).toMatchObject({ cardId: 'a', rating: 'good' });
    expect(screen.getByText('cheese')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.keyDown(window, { key: '1' });
    await waitFor(() => expect(submitted).toHaveLength(2));
    expect(submitted[1]).toMatchObject({ cardId: 'b', rating: 'again' });
    expect(screen.getByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    expect(screen.getByText(/You reviewed 2 cards/)).toBeInTheDocument();
    expect(submitted[0]!.id).not.toBe(submitted[1]!.id);
  });

  it('never rates one card twice (button and key in the same moment)', async () => {
    const { submitted } = setup([makeCard({ id: 'a' }), makeCard({ id: 'b' })]);
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: '2' });
    fireEvent.keyDown(window, { key: '4' });
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]).toMatchObject({ cardId: 'a', rating: 'hard' });
  });

  it('undoes the last answer with z: the card comes back and an undo event is sent', async () => {
    const { submitted, undone } = setup([
      makeCard({ id: 'a' }),
      makeCard({ id: 'b', english: 'cheese' }),
    ]);
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: '3' });
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(screen.getByText('cheese')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'z' });
    await waitFor(() => expect(undone).toEqual([submitted[0]!.id]));
    expect(screen.getByText('bread')).toBeInTheDocument();
  });

  it('applies the swipe mapping from settings with pointer events', async () => {
    const { submitted } = setup([makeCard({ id: 'a' }), makeCard({ id: 'b' })], {
      ...defaultUserSettings,
      swipeLeft: 'again',
      swipeRight: 'good',
    });
    fireEvent.keyDown(window, { key: ' ' });
    const surface = screen.getByRole('group', { name: 'Answer side of the card' });
    fireEvent.pointerDown(surface, {
      clientX: 300,
      clientY: 100,
      pointerId: 1,
      pointerType: 'touch',
    });
    fireEvent.pointerMove(surface, {
      clientX: 240,
      clientY: 100,
      pointerId: 1,
      pointerType: 'touch',
    });
    fireEvent.pointerMove(surface, {
      clientX: 150,
      clientY: 100,
      pointerId: 1,
      pointerType: 'touch',
    });
    fireEvent.pointerUp(surface, {
      clientX: 150,
      clientY: 100,
      pointerId: 1,
      pointerType: 'touch',
    });
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]).toMatchObject({ cardId: 'a', rating: 'again' });
  });

  it('plays audio only when an audio asset exists, through an HTMLAudioElement', async () => {
    const user = userEvent.setup();
    const play = vi.fn().mockResolvedValue(undefined);
    const urls: string[] = [];
    vi.stubGlobal(
      'Audio',
      class {
        constructor(url: string) {
          urls.push(url);
        }
        play = play;
        pause = vi.fn();
        addEventListener = vi.fn();
        playbackRate = 1;
        currentTime = 0;
      },
    );
    const speech = vi.fn();
    vi.stubGlobal('speechSynthesis', { speak: speech });

    const { unmount } = render(
      <MemoryRouter>
        <StudySession
          cards={[makeCard({ id: 'a', audioAssetId: 'asset-1' })]}
          settings={defaultUserSettings}
          sender={
            new ReviewSender({ submitReview: async () => result, undoReview: async () => result })
          }
          onMore={() => {}}
        />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: /Play audio: Brot/ }));
    expect(urls).toEqual(['/api/media/asset-1/file']);
    expect(play).toHaveBeenCalled();
    expect(speech).not.toHaveBeenCalled();
    unmount();
    cleanup();

    setup([makeCard({ id: 'b' })]);
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.queryByRole('button', { name: /Play audio/ })).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('shows the empty state when nothing is due', () => {
    const { onMore } = setup([]);
    expect(screen.getByRole('heading', { name: 'Nothing due right now' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(onMore).toHaveBeenCalled();
  });

  it('Previous card shows the last answered card and offers undo for its rating', async () => {
    const user = userEvent.setup();
    const { submitted, undone } = setup([
      makeCard({ id: 'a' }),
      makeCard({ id: 'b', english: 'cheese' }),
    ]);
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: '3' });
    await waitFor(() => expect(submitted).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Previous card' }));
    expect(screen.getByText(/You rated this card/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo this rating' }));
    await waitFor(() => expect(undone).toHaveLength(1));
    expect(screen.getByText('bread')).toBeInTheDocument();
  });
});

beforeEach(() => {
  vi.useRealTimers();
});
