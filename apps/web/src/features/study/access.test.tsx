/** Everything here can be used without seeing the screen, without a keyboard, and with an unsteady hand. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { defaultUserSettings, type StudyCard, type UserSettings } from '@gvs/shared';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { Announcer } from '@/lib/announce';
import { useFocusError } from '@/lib/use-focus-error';
import { ReviewSender } from '@/lib/study/review-sender';
import { StudySession } from './study-session';

function card(id: string, english: string, over: Partial<StudyCard['note']> = {}): StudyCard {
  const due = new Date(Date.now() + 600_000).toISOString();
  return {
    cardId: id,
    noteId: id,
    deckId: 'd',
    direction: 'en_to_de',
    memory: {} as never,
    isLeech: false,
    cloze: null,
    note: {
      german: 'Brot',
      english,
      article: 'das',
      plural: null,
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
      ...over,
    },
    preview: { again: due, hard: due, good: due, easy: due },
  };
}

function study(cards: StudyCard[], over: Partial<UserSettings> = {}) {
  const ratings: string[] = [];
  const ok = { reviewId: 'r', duplicate: false, memory: {} as never };
  const sender = new ReviewSender({
    submitReview: async (r) => (ratings.push(r.rating), ok),
    undoReview: async () => ok,
  });
  render(
    <MemoryRouter>
      <StudySession
        cards={cards}
        settings={{ ...defaultUserSettings, typingMode: false, ...over }}
        sender={sender}
        onMore={() => {}}
      />
    </MemoryRouter>,
  );
  return ratings;
}
const question = () => screen.getByRole('group', { name: /^Question side of the card/ });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('study', () => {
  it('names the question and moves the focus along with the cards', async () => {
    const user = userEvent.setup();
    study([card('a', 'bread'), card('b', 'cheese')]);
    expect(question()).toHaveAccessibleName(/bread/);
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: /^Good/ }));
    expect(question()).toHaveAccessibleName(/cheese/);
    expect(question()).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: /^Good/ }));
    expect(screen.getByRole('heading', { name: 'Session complete' })).toHaveFocus();
  });

  it('a tap right after a swipe turns the next card', async () => {
    const ratings = study([card('a', 'bread'), card('b', 'cheese')], { swipeRight: 'good' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    const answer = screen.getByRole('group', { name: /^Answer side/ });
    const at = (x: number) => ({ pointerId: 1, pointerType: 'touch', clientX: x, clientY: 10 });
    fireEvent.pointerDown(answer, at(10));
    fireEvent.pointerMove(answer, at(120));
    fireEvent.pointerMove(answer, at(300));
    fireEvent.pointerUp(answer, at(300));
    expect(ratings).toEqual(['good']);
    fireEvent.pointerDown(question(), at(50));
    fireEvent.pointerUp(question(), at(50));
    fireEvent.click(question());
    expect(screen.getByRole('group', { name: /^Answer side/ })).toBeInTheDocument();
  });

  it('single-key shortcuts can be switched off', async () => {
    const user = userEvent.setup();
    const ratings = study([card('a', 'bread')], { keyboardShortcuts: false });
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.keyboard('3');
    expect(ratings).toEqual([]);
  });

  it('a picture that is the question has a text', () => {
    study([card('a', 'bread', { imageAssetId: 'i', imageUrl: 'https://example.org/i.jpg' })], {
      frontLayout: 'image_only',
      showImages: true,
    });
    expect(screen.getByRole('img', { name: 'Picture: bread' })).toBeInTheDocument();
  });
});

describe('shared parts', () => {
  it('success messages are read out from a region that is always there', () => {
    vi.useFakeTimers();
    const view = render(<Announcer />);
    const region = view.container.querySelector('[aria-live="polite"]')!;
    render(<Alert tone="success">Saved.</Alert>);
    act(() => void vi.advanceTimersByTime(150));
    expect(region).toHaveTextContent('Saved.');
  });

  it('a loading button keeps the focus but does nothing', async () => {
    const user = userEvent.setup();
    const click = vi.fn();
    render(
      <Button loading onClick={click}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button');
    button.focus();
    await user.click(button);
    expect(button).toHaveFocus();
    expect(click).not.toHaveBeenCalled();
  });

  it('a refused form shows its first wrong field', () => {
    function Form({ errors }: { errors: Record<string, string> }) {
      const form = useFocusError<HTMLFormElement>(errors);
      return (
        <form ref={form}>
          <TextField label="One" />
          <TextField label="Two" error={errors.two} />
        </form>
      );
    }
    const { rerender } = render(<Form errors={{}} />);
    rerender(<Form errors={{ two: 'Missing' }} />);
    expect(screen.getByRole('textbox', { name: 'Two' })).toHaveFocus();
  });

  it('a click beside a dialog does not throw away what was typed', async () => {
    const user = userEvent.setup();
    const close = vi.fn();
    render(
      <Dialog open onClose={close} title="New note">
        <TextField label="German" />
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { hidden: true });
    const outside = () => {
      fireEvent.pointerDown(dialog);
      fireEvent.click(dialog);
    };
    await user.type(screen.getByLabelText('German'), 'Brot');
    outside();
    expect(close).not.toHaveBeenCalled();
  });
});
