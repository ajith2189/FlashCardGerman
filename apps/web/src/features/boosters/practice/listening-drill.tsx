import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { ListeningDrill as Drill, ListeningItem, UserSettings } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { TextField } from '@/components/ui/field';
import { Chip } from '@/features/decks/note-card';
import { audioUrl } from '@/lib/study/queue-api';
import { cn } from '@/lib/cn';
import { useListeningDrill, useResults } from './api';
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
import { checkSentence, type CheckedWord } from './text';

export function ListeningDrill({ settings }: { settings: UserSettings }) {
  const [params, setParams] = useSearchParams();
  const deckId = params.get('deck') ?? '';
  const [run, setRun] = useState(0);
  const drill = useListeningDrill(deckId, run);

  return (
    <div className="space-y-4">
      <BackLink />
      <PageHeader title="Listening drill" description="Listen to a person and type the sentence." />
      {run === 0 ? (
        <StartCard
          deckId={deckId}
          onDeck={(id) =>
            setParams(id ? { deck: id } : {}, { replace: true, preventScrollReset: true })
          }
          onStart={() => setRun(1)}
        >
          <p>
            Only example sentences of your words with a human recording of exactly that sentence are
            asked. Speech is never generated.
          </p>
          <p className="text-sm text-muted">
            Capital letters and punctuation do not matter.
            {settings.typingAcceptAscii && ' ae, oe, ue and ss count as ä, ö, ü and ß.'}
          </p>
        </StartCard>
      ) : drill.isPending ? (
        <p className="text-muted">Loading…</p>
      ) : drill.isError ? (
        <LoadError error={drill.error} onRetry={drill.refetch} />
      ) : drill.data.items.length === 0 ? (
        <Nothing drill={drill.data} onBack={() => setRun(0)} />
      ) : (
        <Round
          key={run}
          drill={drill.data}
          settings={settings}
          onAgain={() => setRun((r) => r + 1)}
        />
      )}
    </div>
  );
}

function Nothing({ drill, onBack }: { drill: Drill; onBack: () => void }) {
  return (
    <Card className="space-y-4">
      {drill.sentences === 0 ? (
        <p>
          These words have no example sentences yet. Add an example to a word, then look for a
          recording of it.
        </p>
      ) : (
        <p>
          {drill.sentences === 1
            ? 'There is 1 example sentence here, but it has'
            : `There are ${drill.sentences} example sentences here, but they have`}{' '}
          no human recording attached yet. Open a word and choose “Find a recording of this
          sentence”.
        </p>
      )}
      <Missing drill={drill} />
      <div className="flex flex-wrap items-center gap-3">
        {drill.sentences === 0 && (
          <Link to="/decks" className={textLink}>
            Go to your decks
          </Link>
        )}
        <Button variant="secondary" onClick={onBack}>
          Choose another deck
        </Button>
      </div>
    </Card>
  );
}

function Missing({ drill }: { drill: Drill }) {
  if (drill.missing.length === 0) return null;
  return (
    <section aria-label="Words without a recording" className="space-y-1">
      <h2 className="text-sm font-medium text-muted">Look for a recording</h2>
      <ul>
        {drill.missing.map((m) => (
          <li key={m.noteId} className="flex flex-wrap items-center gap-2">
            <Link to={`/notes/${m.noteId}`} lang="de" className={textLink}>
              {m.word}
            </Link>
            {m.recordingKnown && <Chip tone="accent">Recording available on Tatoeba</Chip>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Round({
  drill,
  settings,
  onAgain,
}: {
  drill: Drill;
  settings: UserSettings;
  onAgain: () => void;
}) {
  const round = useRound(drill.items);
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
            id: m.exampleId,
            content: (
              <>
                <p lang="de">{m.german}</p>
                <p className="text-sm text-muted">{m.english}</p>
              </>
            ),
          }))}
          onRetry={round.retryMissed}
          onAgain={onAgain}
        />
        {drill.missing.length > 0 && (
          <Card>
            <p className="mb-3">
              {drill.withRecording} of {drill.sentences} example sentences have a recording.
            </p>
            <Missing drill={drill} />
          </Card>
        )}
      </>
    );
  return (
    <>
      <Progress done={round.index} total={round.length} retry={round.retry} />
      <Sentence
        key={round.step}
        item={item}
        settings={settings}
        onAnswer={(answer, correct, durationMs) => {
          if (round.retry) return;
          results.record({
            kind: 'listening',
            noteId: item.noteId,
            correct,
            durationMs,
            ...(answer && { answer: answer.slice(0, 500) }),
          });
          if (round.index + 1 === round.length) results.flush();
        }}
        onNext={round.next}
      />
    </>
  );
}

/** Plays a stored human recording. The file is loaded on the first tap. */
function useRecording(assetId: string) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(
    () => () => {
      ref.current?.pause();
      ref.current = null;
    },
    [assetId],
  );
  const play = useCallback(
    (rate: number) => {
      const el = (ref.current ??= new Audio(audioUrl(assetId)));
      el.playbackRate = rate;
      el.currentTime = 0;
      setFailed(false);
      Promise.resolve(el.play()).catch((e: unknown) => {
        // A second tap while the first is still loading interrupts it; that is no failure.
        if (!(e instanceof DOMException && e.name === 'AbortError')) setFailed(true);
      });
    },
    [assetId],
  );
  return { play, failed };
}

function Words({ words, label }: { words: CheckedWord[]; label: string }) {
  return (
    <div>
      <p className="text-sm text-muted">{label}</p>
      <p lang="de" className="text-xl leading-relaxed">
        {words.map((w, i) => (
          <span key={i}>
            {i > 0 && ' '}
            {w.ok ? (
              w.text
            ) : (
              <mark className="rounded bg-danger-soft px-1 font-semibold text-danger underline decoration-wavy underline-offset-4">
                {w.text}
              </mark>
            )}
          </span>
        ))}
      </p>
    </div>
  );
}

function Sentence({
  item,
  settings,
  onAnswer,
  onNext,
}: {
  item: ListeningItem;
  settings: UserSettings;
  onAnswer: (answer: string, correct: boolean, durationMs: number) => void;
  onNext: (correct: boolean) => void;
}) {
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const recording = useRecording(item.audioAssetId);
  const elapsed = useStopwatch(item);
  const result = useFocusOn<HTMLParagraphElement>(answer);
  const input = useRef<HTMLInputElement>(null);
  const check =
    answer === null ? null : checkSentence(item.german, answer, settings.typingAcceptAscii);
  // Within the range every browser plays.
  const slow = Math.max(0.5, Math.round(settings.audioRate * 70) / 100);

  const listen = (rate: number) => {
    recording.play(rate);
    if (answer === null) input.current?.focus();
  };
  const finish = (value: string) => {
    if (answer !== null) return;
    setAnswer(value);
    onAnswer(
      value,
      checkSentence(item.german, value, settings.typingAcceptAscii).correct,
      elapsed(),
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) finish(text.trim());
  };
  const credit = [item.recording.attribution ?? item.recording.author, item.recording.licence];

  return (
    <Card className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <FocusedButton
          size="lg"
          aria-label="Play the sentence"
          onClick={() => listen(settings.audioRate)}
        >
          <span aria-hidden>▶</span> Play
        </FocusedButton>
        <Button
          size="lg"
          variant="secondary"
          aria-label="Play the sentence slowly"
          onClick={() => listen(slow)}
        >
          <span aria-hidden>▶</span> Slowly
        </Button>
        <span className="text-sm text-muted">As often as you like</span>
      </div>
      {recording.failed && (
        <Alert tone="danger">The recording could not be played. Check your connection.</Alert>
      )}

      {check === null ? (
        <form onSubmit={submit} className="space-y-4">
          <TextField
            ref={input}
            label="What do you hear?"
            hint={/\d/.test(item.german) ? 'Write numbers as digits.' : undefined}
            value={text}
            onChange={(e) => setText(e.target.value)}
            lang="de"
            maxLength={500}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="lg" disabled={!text.trim()}>
              Check
            </Button>
            <Button type="button" size="lg" variant="ghost" onClick={() => finish('')}>
              Show the sentence
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-5">
          <p
            ref={result}
            tabIndex={-1}
            role="status"
            className={cn(
              'text-lg font-semibold focus:outline-none',
              check.correct ? 'text-accent' : 'text-danger',
            )}
          >
            {check.correct ? '✓ Right' : answer ? '✗ Not quite' : 'This is the sentence'}
          </p>
          {!check.correct && answer && <Words label="You wrote" words={check.typed} />}
          <Words
            label="The sentence"
            words={answer ? check.expected : check.expected.map((w) => ({ ...w, ok: true }))}
          />
          <div>
            <p className="text-sm text-muted">In English</p>
            <p>{item.english}</p>
          </div>
          <div className="space-y-1 text-xs text-muted">
            <p>
              Recording: {credit.filter(Boolean).join(', ')}{' '}
              {item.recording.licenceUrl && (
                <a
                  href={item.recording.licenceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  Licence text
                </a>
              )}{' '}
              {item.recording.ncLicence && <Chip tone="warning">Non-commercial</Chip>}
            </p>
            {(item.sentenceAuthor || item.sentenceLicence) && (
              <p>
                Sentence: {[item.sentenceAuthor, item.sentenceLicence].filter(Boolean).join(', ')}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Button size="lg" onClick={() => onNext(check.correct)}>
              Next
            </Button>
            <Link to={`/notes/${item.noteId}`} lang="de" className={textLink}>
              {item.word}
            </Link>
          </div>
        </div>
      )}
    </Card>
  );
}
