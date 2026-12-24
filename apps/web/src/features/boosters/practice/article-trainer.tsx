import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type {
  Article,
  ArticleQuiz,
  ArticleQuizItem,
  LeftOutReason,
  UserSettings,
} from '@gvs/shared';
import { GermanNoun } from '@/components/ui/article';
import { Button } from '@/components/ui/button';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { AudioButton } from '@/features/study/audio-button';
import { cn } from '@/lib/cn';
import { useArticleQuiz, useResults } from './api';
import {
  BackLink,
  FocusedButton,
  LoadError,
  Progress,
  RoundSummary,
  StartCard,
  textLink,
  useFocusOn,
  useRound,
  useStopwatch,
} from './parts';

const ARTICLES: Article[] = ['der', 'die', 'das'];
/** After a right answer the next noun comes by itself. */
const NEXT_AFTER_MS = 1200;

const reasons: Record<LeftOutReason, string> = {
  'no-article': 'has no article yet',
  'ai-only': 'its article is only an AI suggestion that the dictionary does not confirm',
  'dictionary-disagrees': 'the dictionary gives another article',
  'several-articles': 'the dictionary gives more than one article',
};

function LeftOut({ leftOut }: { leftOut: ArticleQuiz['leftOut'] }) {
  if (leftOut.count === 0) return null;
  return (
    <details className="rounded-xl bg-surface-muted px-4 text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center">
        {leftOut.count === 1 ? '1 noun is' : `${leftOut.count} nouns are`} not asked, because the
        article is not certain
      </summary>
      <ul className="space-y-1 pb-3">
        {leftOut.items.map((n) => (
          <li key={n.noteId}>
            <Link to={`/notes/${n.noteId}`} lang="de" className={textLink}>
              {n.german}
            </Link>
            : {reasons[n.reason]}
          </li>
        ))}
        {leftOut.count > leftOut.items.length && (
          <li>and {leftOut.count - leftOut.items.length} more</li>
        )}
      </ul>
    </details>
  );
}

export function ArticleTrainer({ settings }: { settings: UserSettings }) {
  const [params, setParams] = useSearchParams();
  const deckId = params.get('deck') ?? '';
  const [run, setRun] = useState(0);
  const quiz = useArticleQuiz(deckId, run);

  return (
    <div className="space-y-4">
      <BackLink />
      <PageHeader title="Article trainer" description="der, die or das? With your own nouns." />
      {run === 0 ? (
        <StartCard
          deckId={deckId}
          onDeck={(id) =>
            setParams(id ? { deck: id } : {}, { replace: true, preventScrollReset: true })
          }
          onStart={() => setRun(1)}
        >
          <p>
            Nouns you got wrong or have rarely practised come first. The English meaning tells you
            which word is meant.
          </p>
          <p className="text-sm text-muted">
            Keyboard: 1 = der, 2 = die, 3 = das. This does not change when your cards are due.
          </p>
        </StartCard>
      ) : quiz.isPending ? (
        <p className="text-muted">Loading…</p>
      ) : quiz.isError ? (
        <LoadError error={quiz.error} onRetry={quiz.refetch} />
      ) : quiz.data.items.length === 0 ? (
        <>
          <Alert>
            There is no noun to practise here yet.{' '}
            <Link to="/add" className={textLink}>
              Add vocabulary
            </Link>
          </Alert>
          <LeftOut leftOut={quiz.data.leftOut} />
          <Button variant="secondary" onClick={() => setRun(0)}>
            Choose another deck
          </Button>
        </>
      ) : (
        <Round
          key={run}
          quiz={quiz.data}
          settings={settings}
          onAgain={() => setRun((r) => r + 1)}
        />
      )}
    </div>
  );
}

function Round({
  quiz,
  settings,
  onAgain,
}: {
  quiz: ArticleQuiz;
  settings: UserSettings;
  onAgain: () => void;
}) {
  const round = useRound(quiz.items);
  const results = useResults();
  const { item } = round;

  if (!item)
    return (
      <>
        <RoundSummary
          correct={round.correct}
          total={round.total}
          retry={round.retry}
          pending={results.pending}
          missed={round.missed.map((m) => ({
            id: m.noteId,
            content: (
              <Link
                to={`/notes/${m.noteId}`}
                className="flex min-h-11 flex-wrap items-center gap-2"
              >
                <GermanNoun article={m.article} word={m.german} colored={settings.articleColors} />
                <span className="text-muted">{m.english}</span>
              </Link>
            ),
          }))}
          onRetry={round.retryMissed}
          onAgain={onAgain}
        />
        <LeftOut leftOut={quiz.leftOut} />
      </>
    );
  return (
    <>
      <Progress done={round.index} total={round.length} retry={round.retry} />
      <Question
        key={round.step}
        item={item}
        settings={settings}
        onAnswer={(answer, correct, durationMs) => {
          if (round.retry) return;
          results.record({
            kind: 'article-quiz',
            noteId: item.noteId,
            correct,
            answer,
            durationMs,
          });
          if (round.index + 1 === round.length) results.flush();
        }}
        onNext={round.next}
      />
    </>
  );
}

function Question({
  item,
  settings,
  onAnswer,
  onNext,
}: {
  item: ArticleQuizItem;
  settings: UserSettings;
  onAnswer: (answer: Article, correct: boolean, durationMs: number) => void;
  onNext: (correct: boolean) => void;
}) {
  const [chosen, setChosen] = useState<Article | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const elapsed = useStopwatch(item);
  const question = useFocusOn<HTMLHeadingElement>(item);
  const correct = chosen !== null && item.accepted.includes(chosen);

  const choose = (a: Article) => {
    if (chosen) return;
    setChosen(a);
    onAnswer(a, item.accepted.includes(a), elapsed());
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!settings.keyboardShortcuts || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const article = ARTICLES[['1', '2', '3'].indexOf(e.key)];
      if (article) choose(article);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const { homonyms } = item;
  const alsoRight = item.accepted.filter((a) => a !== (correct ? chosen : item.article));
  // Something to read: the user decides when to go on.
  const goOnAlone =
    settings.practiceAutoNext && correct && homonyms.length === 0 && alsoRight.length === 0;
  useEffect(() => {
    if (!goOnAlone) return;
    const t = setTimeout(() => onNext(true), NEXT_AFTER_MS);
    return () => clearTimeout(t);
    // onNext changes with every render of the parent; restarting the timer for that would delay it for ever.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goOnAlone]);

  const shown = chosen && (correct ? chosen : item.article);
  return (
    <Card className="space-y-6 text-center">
      {settings.showImages && item.imageUrl && !imageFailed && (
        <figure className="space-y-1">
          {/* No alternative text: it could name the article. The meaning is written below. */}
          <img
            src={item.imageUrl}
            referrerPolicy="no-referrer"
            alt=""
            className="mx-auto h-40 rounded-xl object-contain sm:h-56"
            onError={() => setImageFailed(true)}
          />
          <figcaption className="min-h-4 text-xs text-muted">
            {chosen && item.imageAttribution}
          </figcaption>
        </figure>
      )}
      <div className="space-y-1">
        <h2
          ref={question}
          tabIndex={-1}
          lang="de"
          className="text-german font-semibold break-words focus:outline-none"
        >
          {item.german}
        </h2>
        <p className="text-lg text-muted">{item.english}</p>
      </div>

      <div role="group" aria-label="Choose the article" className="grid grid-cols-3 gap-3">
        {ARTICLES.map((a, i) => {
          const right = chosen !== null && item.accepted.includes(a);
          const wrong = chosen === a && !correct;
          return (
            <button
              key={a}
              type="button"
              lang="de"
              disabled={chosen !== null}
              aria-keyshortcuts={String(i + 1)}
              onClick={() => choose(a)}
              className={cn(
                'min-h-20 rounded-2xl border-2 text-2xl font-semibold transition-colors select-none',
                chosen === null && 'border-border bg-surface hover:bg-surface-muted',
                right && 'border-accent bg-accent-soft',
                wrong && 'border-danger bg-danger-soft',
                chosen !== null && !right && !wrong && 'border-border text-muted',
              )}
            >
              {right && <span aria-hidden>✓ </span>}
              {wrong && <span aria-hidden>✗ </span>}
              {a}
            </button>
          );
        })}
      </div>

      <div role="status" className="min-h-16 space-y-1">
        {shown && (
          <>
            <p className="text-lg">
              {correct ? (
                '✓ Right: '
              ) : (
                <>
                  ✗ Not “<span lang="de">{chosen}</span>”. It is{' '}
                </>
              )}
              <GermanNoun article={shown} word={item.german} colored={settings.articleColors} />
              {!correct && '.'}
            </p>
            {alsoRight.length > 0 && (
              <p className="text-sm">
                Also right:{' '}
                <span lang="de">{alsoRight.map((a) => `${a} ${item.german}`).join(', ')}</span>
              </p>
            )}
            {homonyms.map((h) => (
              <p key={h.article} className="text-sm">
                Do not mix up:{' '}
                <span lang="de">
                  {h.article} {item.german}
                </span>{' '}
                means “{h.english}”.
              </p>
            ))}
          </>
        )}
      </div>
      {chosen && (
        <div className="flex items-center justify-center gap-3">
          {item.audioAssetId && (
            <AudioButton
              assetId={item.audioAssetId}
              label={item.german}
              rate={settings.audioRate}
            />
          )}
          <FocusedButton size="lg" onClick={() => onNext(correct)}>
            Next
          </FocusedButton>
        </div>
      )}
    </Card>
  );
}
