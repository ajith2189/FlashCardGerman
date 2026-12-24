import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Link } from 'react-router';
import type { Rating, StudyCard, UserSettings } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import type { ReviewSender } from '@/lib/study/review-sender';
import { initSession, ratingCounts, sessionReducer } from '@/lib/study/session';
import { previewRatingForDrag, ratingForSwipe } from '@/lib/study/swipe';
import { checkTyped, expectedAnswer, suggestedRating, type TypingResult } from '@/lib/study/typing';
import { sendTypingResult } from '@/lib/study/typing-results';
import { uuidv7 } from '@/lib/study/uuidv7';
import { CardBack, CardFront, CardSurface } from './flash-card';
import { RatingBar } from './rating-bar';
import { TypingForm, TypingVerdict, verdictText } from './typing';
import { useSwipe } from './use-swipe';

const ratingLabel: Record<Rating, string> = {
  again: 'Again',
  hard: 'Hard',
  good: 'Good',
  easy: 'Easy',
};

const isInteractive = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  Boolean(el.closest('input, textarea, select, button, a, [contenteditable="true"]'));

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** The English question, read out when the card gets the focus. German is left to the text itself, with its language. */
const questionText = (card: StudyCard) =>
  card.direction === 'en_to_de' ? `: ${card.note.english}` : '';

export function StudySession({
  cards,
  settings,
  sender,
  userId = null,
  onMore,
}: {
  cards: StudyCard[];
  settings: UserSettings;
  sender: ReviewSender;
  /** Whose own recordings may be kept on this device. */
  userId?: string | null;
  /** Fetch a fresh queue (cards that came due while studying). */
  onMore: () => void;
}) {
  const [state, dispatch] = useReducer(sessionReducer, cards, initSession);
  const sync = useSyncExternalStore(sender.subscribe, sender.getSnapshot);
  const current = state.queue[0];
  const last = state.answered[state.answered.length - 1];
  const shownAt = useRef(0);
  const rated = useRef<string | null>(null); // card id that already received its rating (swipe XOR button)
  const surface = useRef<HTMLDivElement>(null);
  const now = useMemo(() => new Date(), [current?.cardId]); // eslint-disable-line react-hooks/exhaustive-deps

  const expected = settings.typingMode && current ? expectedAnswer(current) : null;
  const typing = expected !== null;
  const [typed, setTyped] = useState<{
    cardId: string;
    draft: string;
    result: TypingResult | null;
  } | null>(null);
  const answer = typed?.cardId === current?.cardId ? typed : null;

  useEffect(() => {
    shownAt.current = Date.now();
    // The card gets the focus, so that a screen reader reads the question; space reveals the answer.
    // When the answer is typed, the field takes the focus itself.
    if (!typing) surface.current?.focus({ preventScroll: true });
  }, [current?.cardId, typing]);

  // The buttons that switch to the previous card and back disappear or are disabled by that.
  const wasPrevious = useRef(false);
  useEffect(() => {
    if (wasPrevious.current !== state.viewingPrevious)
      surface.current?.focus({ preventScroll: true });
    wasPrevious.current = state.viewingPrevious;
  }, [state.viewingPrevious]);

  const finished = state.total > 0 && !current;
  const completeHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (finished) completeHeading.current?.focus();
  }, [finished]);

  const reveal = useCallback(() => {
    if (!current || state.revealed || state.viewingPrevious) return;
    dispatch({ type: 'reveal' });
    surface.current?.focus();
    if (!prefersReducedMotion() && typeof surface.current?.animate === 'function')
      surface.current.animate(
        [
          { transform: 'rotateX(-12deg)', opacity: 0.5 },
          { transform: 'rotateX(0)', opacity: 1 },
        ],
        { duration: 180, easing: 'ease-out' },
      );
  }, [current, state.revealed, state.viewingPrevious]);

  const rate = useCallback(
    (rating: Rating) => {
      if (!current || !state.revealed || state.viewingPrevious) return;
      if (rated.current === current.cardId) return;
      rated.current = current.cardId;
      const clientReviewId = uuidv7();
      dispatch({ type: 'rate', cardId: current.cardId, rating, clientReviewId });
      void sender.send({
        type: 'review',
        body: {
          clientReviewId,
          cardId: current.cardId,
          rating,
          reviewedAt: new Date().toISOString(),
          durationMs: Math.min(3_600_000, Math.max(0, Date.now() - shownAt.current)),
          device: 'web',
        },
      });
    },
    [current, sender, state.revealed, state.viewingPrevious],
  );

  const checkAnswer = () => {
    if (!current || !expected || !answer || state.revealed) return;
    const result = checkTyped(answer.draft, expected, settings.typingAcceptAscii);
    if (!result.typed) return;
    setTyped({ ...answer, result });
    sendTypingResult({
      noteId: current.noteId,
      correct: result.verdict === 'correct',
      answer: answer.draft.trim(),
      durationMs: Date.now() - shownAt.current,
    });
    reveal();
  };

  const undo = useCallback(() => {
    if (!last) return;
    rated.current = null;
    setTyped(null);
    dispatch({ type: 'undo' });
    void sender.send({
      type: 'undo',
      body: {
        clientReviewId: uuidv7(),
        undoesClientReviewId: last.clientReviewId,
        at: new Date().toISOString(),
      },
    });
  }, [last, sender]);

  const swipe = useSwipe(
    (direction) => rate(ratingForSwipe(direction, settings)),
    state.revealed && !state.viewingPrevious,
  );
  const hint = swipe.dragging ? previewRatingForDrag(swipe.dx, settings) : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.closest('input, textarea, select, [contenteditable="true"]') ||
          // space/enter on a focused button or link is that control's own job
          ((e.key === ' ' || e.key === 'Enter') && isInteractive(target)))
      )
        return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        reveal();
      } else if (settings.keyboardShortcuts && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault(); // the next card may focus its field, which must not get this key
        rate((['again', 'hard', 'good', 'easy'] as const)[Number(e.key) - 1]!);
      } else if (settings.keyboardShortcuts && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        undo();
      } else if (e.key === 'ArrowLeft') {
        if (state.viewingPrevious) return;
        dispatch({ type: 'previous' });
      } else if (e.key === 'ArrowRight' && state.viewingPrevious) {
        dispatch({ type: 'current' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reveal, rate, undo, state.viewingPrevious, settings.keyboardShortcuts]);

  const status = (
    <div aria-live="polite" className="min-h-6 text-sm text-muted">
      {sync.pending > 0 && (
        <span>
          Saving {sync.pending} answer{sync.pending === 1 ? '' : 's'}…
        </span>
      )}
      {sync.rejected > 0 && (
        <span role="alert" className="text-danger">
          {sync.rejected} answer{sync.rejected === 1 ? ' was' : 's were'} not saved (the card may
          have been deleted).
        </span>
      )}
    </div>
  );

  // Nothing to study at all.
  if (state.total === 0) {
    return (
      <Card className="space-y-3 text-center">
        <h2 className="text-xl font-semibold">Nothing due right now</h2>
        <p className="text-muted">
          You are all caught up. New cards and reviews appear here when they are due.
        </p>
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <Link
            to="/decks"
            className="inline-flex min-h-11 items-center rounded-xl bg-accent px-4 font-medium text-accent-contrast"
          >
            Go to decks
          </Link>
          <Button variant="secondary" onClick={onMore}>
            Check again
          </Button>
        </div>
      </Card>
    );
  }

  // Session finished.
  if (!current) {
    const counts = ratingCounts(state.answered);
    return (
      <Card className="space-y-4 text-center">
        <h2
          ref={completeHeading}
          tabIndex={-1}
          className="text-xl font-semibold focus:outline-none"
        >
          Session complete
        </h2>
        <p>
          You reviewed {state.answered.length} card{state.answered.length === 1 ? '' : 's'}.
        </p>
        <ul className="mx-auto grid max-w-md grid-cols-4 gap-2" aria-label="Ratings this session">
          {(Object.keys(counts) as Rating[]).map((r) => (
            <li key={r} className="rounded-xl bg-surface-muted p-2">
              <span className="block text-2xl font-semibold">{counts[r]}</span>
              <span className="text-sm text-muted">{ratingLabel[r]}</span>
            </li>
          ))}
        </ul>
        {status}
        <p className="text-sm text-muted">
          Cards you answered Again or Hard come back after a short wait.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button onClick={onMore}>Check for more cards</Button>
          {last && (
            <Button variant="secondary" onClick={undo}>
              Undo last answer
            </Button>
          )}
          <Link
            to="/decks"
            className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 font-medium"
          >
            Back to decks
          </Link>
        </div>
      </Card>
    );
  }

  const done = state.answered.length;
  const shown = state.viewingPrevious && last ? last.card : current;
  const showBack = state.viewingPrevious || state.revealed;
  const colored = settings.articleColors;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center gap-3">
        <progress
          className="h-2 flex-1 overflow-hidden rounded-full accent-[var(--accent)]"
          value={done}
          max={state.total}
          aria-label="Session progress"
        />
        <span className="text-sm text-muted tabular-nums">
          {done} / {state.total}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <Button
            variant="secondary"
            onClick={() => dispatch({ type: 'previous' })}
            disabled={state.answered.length === 0 || state.viewingPrevious}
            aria-keyshortcuts="ArrowLeft"
          >
            Previous card
          </Button>
          <Button variant="secondary" onClick={undo} disabled={!last} aria-keyshortcuts="z">
            Undo
          </Button>
        </div>
        {status}
      </div>

      <CardSurface
        ref={surface}
        revealed={showBack}
        dx={swipe.dx}
        dragging={swipe.dragging}
        hint={hint}
        aria-label={
          showBack ? 'Answer side of the card' : `Question side of the card${questionText(shown)}`
        }
        role="group"
        onClick={() => {
          if (swipe.wasDragged()) return;
          // While an answer is typed, a tap next to the field must not give it away.
          if (expected && !showBack) document.getElementById('typed-answer')?.focus();
          else reveal();
        }}
        {...swipe.handlers}
      >
        {showBack ? (
          <div className="space-y-4">
            {!state.viewingPrevious && answer?.result && <TypingVerdict result={answer.result} />}
            <CardBack key={shown.cardId} card={shown} settings={settings} userId={userId} />
          </div>
        ) : (
          <CardFront
            key={shown.cardId}
            card={shown}
            layout={settings.frontLayout}
            showImages={settings.showImages}
            colored={colored}
            audioRate={settings.audioRate}
            typing={typing}
          />
        )}
      </CardSurface>

      {state.viewingPrevious && last ? (
        <div className="space-y-3 text-center">
          <p role="status">
            You rated this card <strong>{ratingLabel[last.rating]}</strong>.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button onClick={undo}>Undo this rating</Button>
            <Button variant="secondary" onClick={() => dispatch({ type: 'current' })}>
              Back to current card
            </Button>
          </div>
        </div>
      ) : state.revealed ? (
        <>
          <RatingBar
            card={current}
            now={now}
            suggested={answer?.result ? suggestedRating[answer.result.verdict] : null}
            onRate={rate}
          />
          <p className="text-center text-xs text-muted">
            Swipe left = {ratingLabel[settings.swipeLeft]}, right ={' '}
            {ratingLabel[settings.swipeRight]}.
            {settings.keyboardShortcuts && ' Keys 1 to 4 rate, Z undoes.'}
          </p>
        </>
      ) : (
        <>
          {expected && (
            <TypingForm
              key={current.cardId}
              label={current.cloze ? 'Type the missing word' : 'Type the German word'}
              hint={
                current.cloze && current.cloze.gaps.length > 1
                  ? 'Several gaps: type the parts one after the other, with a space.'
                  : expected.article
                    ? 'With its article: der, die or das.'
                    : undefined
              }
              value={answer?.draft ?? ''}
              onChange={(draft) => setTyped({ cardId: current.cardId, draft, result: null })}
              onCheck={checkAnswer}
            />
          )}
          <button
            type="button"
            onClick={reveal}
            aria-keyshortcuts="Space"
            className={cn(
              'inline-flex min-h-14 w-full items-center justify-center rounded-xl px-6 text-base font-medium transition-colors select-none',
              expected
                ? 'border border-border bg-surface hover:bg-surface-muted'
                : 'bg-accent text-accent-contrast shadow-sm hover:bg-accent-hover',
            )}
          >
            Show answer
          </button>
        </>
      )}
      <p className="sr-only" aria-live="polite">
        {state.revealed && !state.viewingPrevious
          ? `${answer?.result ? `${verdictText(answer.result)}. ` : ''}Answer shown. Rate your answer.`
          : ''}
      </p>
    </div>
  );
}
