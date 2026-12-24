import { useState } from 'react';
import type { Confusables, ConfusableWord, UserSettings } from '@gvs/shared';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { useConfusablesRound, useResults } from './api';
import { MarkedWord } from './confusable-pairs';
import {
  BackLink,
  FocusedButton,
  LoadError,
  Progress,
  RoundSummary,
  useFocusOn,
  useRound,
  useStopwatch,
} from './parts';
import { buildQuestions, type FitQuestion } from './text';

const QUESTIONS = 10;

/** "Which one fits?": a sentence with a gap, or a meaning, and the two words of a pair. */
export function ConfusableQuiz({ settings }: { settings: UserSettings }) {
  const [run, setRun] = useState(1);
  const list = useConfusablesRound(run);
  return (
    <div className="space-y-4">
      <BackLink to="/practice/confusables">Confusable words</BackLink>
      <PageHeader title="Which one fits?" />
      {list.isPending ? (
        <p className="text-muted">Loading…</p>
      ) : list.isError ? (
        <LoadError error={list.error} onRetry={list.refetch} />
      ) : (
        <Round
          key={run}
          list={list.data}
          settings={settings}
          onAgain={() => setRun((r) => r + 1)}
        />
      )}
    </div>
  );
}

function Round({
  list,
  settings,
  onAgain,
}: {
  list: Confusables;
  settings: UserSettings;
  onAgain: () => void;
}) {
  const [questions] = useState(() => buildQuestions(list.pairs, QUESTIONS));
  const round = useRound(questions);
  const results = useResults();
  if (questions.length === 0)
    return <Alert>There is no pair with two clearly different meanings to ask about yet.</Alert>;
  const { item } = round;
  if (!item)
    return (
      <RoundSummary
        correct={round.correct}
        total={round.total}
        retry={round.retry}
        pending={results.pending}
        missed={round.missed.map((q) => ({
          id: q.pair.a.noteId + q.pair.b.noteId,
          content: (
            <>
              {[q.pair.a, q.pair.b].map((w) => (
                <p key={w.noteId}>
                  <MarkedWord word={w} colored={settings.articleColors} />{' '}
                  <span className="text-muted">{w.english}</span>
                </p>
              ))}
              {q.pair.contrastNote && <p className="text-sm">{q.pair.contrastNote}</p>}
            </>
          ),
        }))}
        onRetry={round.retryMissed}
        onAgain={onAgain}
      />
    );
  return (
    <>
      <Progress done={round.index} total={round.length} retry={round.retry} />
      <Question
        key={round.step}
        question={item}
        settings={settings}
        onAnswer={(chosen, durationMs) => {
          if (round.retry) return;
          results.record({
            kind: 'confusables',
            noteId: item.target.noteId,
            correct: chosen === item.target,
            answer: chosen.german,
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
  question: q,
  settings,
  onAnswer,
  onNext,
}: {
  question: FitQuestion;
  settings: UserSettings;
  onAnswer: (chosen: ConfusableWord, durationMs: number) => void;
  onNext: (correct: boolean) => void;
}) {
  const [chosen, setChosen] = useState<ConfusableWord | null>(null);
  const elapsed = useStopwatch(q);
  const prompt = useFocusOn<HTMLDivElement>(q);
  const correct = chosen === q.target;
  // Only a pair like der See / die See needs its articles; elsewhere they could give the answer away.
  const withArticle = q.pair.a.german === q.pair.b.german;
  const label = (w: ConfusableWord) =>
    withArticle && w.article ? `${w.article} ${w.german}` : w.german;
  return (
    <Card className="space-y-6">
      <div ref={prompt} tabIndex={-1} className="space-y-1 focus:outline-none">
        {q.gap ? (
          <>
            <p lang="de" className="text-2xl font-semibold">
              {q.gap.text}
            </p>
            <p className="text-muted">{q.gap.english}</p>
          </>
        ) : (
          <p className="text-xl">
            Which word means <strong>“{q.target.english}”</strong>?
          </p>
        )}
      </div>
      <div role="group" aria-label="Choose the word" className="grid gap-3 sm:grid-cols-2">
        {q.options.map((w) => {
          const right = chosen !== null && w === q.target;
          const wrong = chosen === w && !correct;
          return (
            <button
              key={w.noteId}
              type="button"
              lang="de"
              disabled={chosen !== null}
              onClick={() => {
                setChosen(w);
                onAnswer(w, elapsed());
              }}
              className={cn(
                'min-h-16 rounded-2xl border-2 px-3 text-xl font-semibold break-words',
                chosen === null && 'border-border hover:bg-surface-muted',
                right && 'border-accent bg-accent-soft',
                wrong && 'border-danger bg-danger-soft',
                chosen !== null && !right && !wrong && 'border-border text-muted',
              )}
            >
              {right && <span aria-hidden>✓ </span>}
              {wrong && <span aria-hidden>✗ </span>}
              {label(w)}
            </button>
          );
        })}
      </div>
      <div role="status" className="space-y-2">
        {chosen && (
          <>
            <p className="text-lg font-semibold">
              {correct ? (
                '✓ Right'
              ) : (
                <>
                  ✗ It is “<span lang="de">{label(q.target)}</span>”
                </>
              )}
            </p>
            {q.options.map((w) => (
              <p key={w.noteId}>
                <MarkedWord word={w} colored={settings.articleColors} />{' '}
                <span className="text-muted">{w.english}</span>
              </p>
            ))}
            {q.pair.contrastNote && (
              <p className="rounded-xl bg-surface-muted p-3 text-sm">{q.pair.contrastNote}</p>
            )}
            {q.gap?.licence && (
              <p className="text-xs text-muted">
                {[q.gap.author, q.gap.licence].filter(Boolean).join(', ')}
              </p>
            )}
          </>
        )}
      </div>
      {chosen && (
        <FocusedButton size="lg" onClick={() => onNext(correct)}>
          Next
        </FocusedButton>
      )}
    </Card>
  );
}
