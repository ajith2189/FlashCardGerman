import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { READER_MAX_CHARS, knownWordOf, withKnownWord } from '@gvs/shared';
import type { Note, ReaderAnalysis } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMe, useSettings } from '@/lib/auth';
import { analysisKey, useAnalysis } from './reader-api';
import { findMarked, isMarked, markOf, toParagraphs } from './reader-model';
import type { Mark } from './reader-model';
import { emptyReader, loadReader, saveReader } from './reader-store';
import type { ReaderState } from './reader-store';
import { ReaderText, markClass, markLabel, wordId } from './reader-text';
import { WordPanel } from './word-panel';

export function ReaderPage() {
  const me = useMe();
  const settings = useSettings();
  if (settings.isPending || !me.data) return <p className="text-muted">Loading…</p>;
  if (settings.data && !settings.data.textReader)
    return (
      <div>
        <PageHeader title="Text reader" />
        <Card>
          <p>
            The text reader is switched off.{' '}
            <Link to="/settings/boosters" className="underline">
              Learning tools settings
            </Link>
          </p>
        </Card>
      </div>
    );
  return <Reader key={me.data.id} userId={me.data.id} />;
}

let runs = 0;

function Reader({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const [state, setState] = useState<ReaderState>(() => loadReader(userId));
  const [run, setRun] = useState(() => ++runs);
  const update = useCallback((patch: Partial<ReaderState>) => {
    setState((s) => ({ ...s, ...patch }));
  }, []);
  useEffect(() => saveReader(userId, state), [userId, state]);
  const analysis = useAnalysis(userId, run, state.text, state.reading);

  const start = (e: FormEvent) => {
    e.preventDefault();
    setRun(++runs);
    update({ reading: true, position: 0 });
  };
  const clear = () => {
    qc.removeQueries({ queryKey: ['reader', userId] });
    setState({ ...emptyReader, deckId: state.deckId, hideCommon: state.hideCommon });
    focusInput();
  };
  const edit = () => {
    update({ reading: false });
    focusInput();
  };

  if (state.reading && analysis.data)
    return (
      <Reading
        state={state}
        analysis={analysis.data}
        update={update}
        onWords={(words) =>
          qc.setQueryData<ReaderAnalysis>(analysisKey(userId, run), (a) => a && { ...a, words })
        }
        onEdit={edit}
        onClear={clear}
      />
    );

  const loading = state.reading && analysis.isFetching;
  const tooLong = state.text.length > READER_MAX_CHARS;
  return (
    <div>
      <PageHeader
        title="Text reader"
        description="Paste a German text to see which words are not in your decks yet."
      />
      <Card>
        <form onSubmit={start} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="reader-input" className="block text-sm font-medium">
              German text
            </label>
            <textarea
              id="reader-input"
              lang="de"
              rows={12}
              value={state.text}
              onChange={(e) => update({ text: e.target.value, reading: false })}
              aria-describedby="reader-hint"
              aria-invalid={tooLong || undefined}
              className="block w-full rounded-xl border border-control bg-surface p-3.5 text-base leading-7 focus-visible:border-accent aria-[invalid=true]:border-danger"
            />
            <p
              id="reader-hint"
              className={cn('text-sm', tooLong ? 'text-danger' : 'text-muted')}
              role={tooLong ? 'alert' : undefined}
            >
              {state.text.length.toLocaleString('en')} of {READER_MAX_CHARS.toLocaleString('en')}{' '}
              characters.
              {tooLong && ' Please shorten the text.'}
            </p>
          </div>
          <p className="text-sm text-muted">
            The text stays in this browser tab. The server looks up the words and does not store the
            text.
          </p>
          {state.reading && analysis.isError && !analysis.isFetching && (
            <Alert tone="danger">
              {analysis.error instanceof ApiError
                ? 'The text could not be checked. Please try again.'
                : 'No connection to the server. Your text is still here; try again when you are online.'}
            </Alert>
          )}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={loading} disabled={!state.text.trim() || tooLong}>
              Find new words
            </Button>
            {state.text && (
              <Button type="button" variant="ghost" onClick={clear}>
                Clear
              </Button>
            )}
          </div>
        </form>
      </Card>
    </div>
  );
}

const LEGEND = ['unknown', 'ambiguous', 'missing'] as const;
const LEGEND_TEXT: Record<(typeof LEGEND)[number], string> = {
  unknown: 'new',
  ambiguous: 'unclear',
  missing: 'not in the dictionary',
};

/** The panel is drawn after this event. */
const focusPanel = () =>
  requestAnimationFrame(() =>
    document.getElementById('reader-panel-title')?.focus({ preventScroll: true }),
  );
const focusInput = () =>
  requestAnimationFrame(() => document.getElementById('reader-input')?.focus());

function Reading({
  state,
  analysis,
  update,
  onWords,
  onEdit,
  onClear,
}: {
  state: ReaderState;
  analysis: ReaderAnalysis;
  update: (patch: Partial<ReaderState>) => void;
  onWords: (words: ReaderAnalysis['words']) => void;
  onEdit: () => void;
  onClear: () => void;
}) {
  const { text, hideCommon } = state;
  const { sentences, words } = analysis;
  // Adding a card changes `words` only, so the text itself is not laid out again.
  const paragraphs = useMemo(
    () => toParagraphs(text, { sentences } as ReaderAnalysis),
    [text, sentences],
  );
  const tokens = useMemo(
    () => paragraphs.flatMap((p) => p.sentences.flatMap((s) => s.tokens)),
    [paragraphs],
  );
  const marks = useMemo<Mark[]>(() => words.map((w) => markOf(w, hideCommon)), [words, hideCommon]);
  const [current, setCurrent] = useState(0);
  const [selected, setSelected] = useState(-1);
  const [announcement, setAnnouncement] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);

  /* ---- reading position ---- */
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    if (state.position > 0)
      root.current
        ?.querySelector(`[data-start="${state.position}"]`)
        ?.scrollIntoView({ block: 'start' });
  }, [state.position]);
  useEffect(() => {
    let timer = 0;
    const save = () => {
      timer = 0;
      const all = [...(root.current?.querySelectorAll<HTMLElement>('[data-start]') ?? [])];
      // The sentences follow each other from top to bottom: look for the first visible one by halving.
      let [low, high] = [0, all.length - 1];
      while (low < high) {
        const middle = (low + high) >> 1;
        if (all[middle]!.getBoundingClientRect().bottom > 112) high = middle;
        else low = middle + 1;
      }
      const top = all[low];
      if (top) update({ position: low === 0 ? 0 : Number(top.dataset.start) });
    };
    const onScroll = () => {
      timer ||= window.setTimeout(save, 200);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(timer);
    };
  }, [update]);

  /** Scrolls only when the word is hidden, e.g. behind the panel at the bottom of a phone. */
  const reveal = (index: number) => {
    const word = document.getElementById(wordId(index));
    if (!word) return;
    const box = word.getBoundingClientRect();
    const sheet = panel.current?.getBoundingClientRect();
    const covered = sheet && box.right > sheet.left && box.left < sheet.right;
    const bottom = covered ? sheet.top : window.innerHeight - 64;
    if (box.top < 80 || box.bottom > bottom) {
      const middle = (80 + bottom) / 2;
      window.scrollBy({ top: box.top - middle });
    }
  };
  useEffect(() => {
    if (selected < 0) return;
    reveal(selected);
  }, [selected]);

  const select = useCallback((index: number) => {
    setCurrent(index);
    setSelected(index);
    focusPanel();
  }, []);
  const close = () => {
    setSelected(-1);
    document.getElementById(wordId(selected))?.focus({ preventScroll: true });
  };
  const from = selected >= 0 ? selected : current;
  const anyMarked = tokens.some((t) => isMarked(marks[t.word]));
  /** Focus stays on the button, so that it can be pressed again. */
  const go = (step: 1 | -1, fromPanel = false) => {
    // Nothing chosen yet: the first new word counts, too.
    const next = findMarked(tokens, marks, selected < 0 && step === 1 ? from - 1 : from, step);
    if (next === null) return;
    setCurrent(next);
    setSelected(next);
    const t = tokens[next]!;
    if (fromPanel) return focusPanel();
    setAnnouncement(`${text.slice(t.start, t.end)}, ${markLabel[marks[t.word]!]}`);
  };

  const token = tokens[selected];
  const sentence = token && sentences.find((s) => token.start >= s.start && token.end <= s.end);
  /** First occurrence of every marked word, for the list below the text. */
  const listed = useMemo(() => {
    const seen = new Set<string>();
    return tokens.filter((t) => {
      const key = words[t.word]!.surface.toLocaleLowerCase('de');
      if (!isMarked(marks[t.word]) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [tokens, words, marks]);
  const counts = LEGEND.map((m) => [m, listed.filter((t) => marks[t.word] === m).length] as const);

  const onSaved = (note: Note, chosen: boolean) => {
    const known = knownWordOf(note);
    if (!known || !token) return;
    const next = withKnownWord(words, known, chosen ? token.word : -1);
    // A word that is not in the dictionary has nothing but its spelling to recognise it by.
    const surface = words[token.word]!.surface.toLocaleLowerCase('de');
    onWords(
      chosen && words[token.word]!.candidates.length === 0
        ? next.map((w) =>
            w.surface.toLocaleLowerCase('de') === surface ? { ...w, surfaceKnown: true } : w,
          )
        : next,
    );
  };

  return (
    <div>
      <PageHeader title="Text reader" />
      {!analysis.dictionaryAvailable && (
        <Alert tone="warning" className="mb-4">
          No dictionary is imported yet. Words are compared only with the exact forms in your decks,
          so “ging” is not recognised as “gehen”. An administrator can import the dictionary.
        </Alert>
      )}
      <div className="sr-only">
        {(Object.keys(markLabel) as Mark[]).map((m) => (
          <span key={m} id={`reader-mark-${m}`}>
            {markLabel[m]}
          </span>
        ))}
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>

      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2">
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm" aria-label="Different words">
          {counts.map(([m, n]) => (
            <li key={m}>
              {n} <span className={markClass[m]}>{LEGEND_TEXT[m]}</span>
            </li>
          ))}
        </ul>
        {analysis.frequencyAvailable && (
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5"
              checked={hideCommon}
              onChange={(e) => update({ hideCommon: e.target.checked })}
            />
            Do not mark very common words
          </label>
        )}
        <div className="flex gap-1">
          <Button variant="ghost" onClick={onEdit}>
            Edit text
          </Button>
          <Button variant="ghost" onClick={onClear}>
            Clear
          </Button>
        </div>
      </div>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-6">
        <div ref={root}>
          <div
            className="sticky top-0 z-[5] mb-3 flex gap-2 bg-bg py-2"
            style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}
          >
            <Button variant="secondary" disabled={!anyMarked} onClick={() => go(-1)}>
              Previous new word
            </Button>
            <Button variant="secondary" disabled={!anyMarked} onClick={() => go(1)}>
              Next new word
            </Button>
          </div>
          {!anyMarked && (
            <Alert tone="success" className="mb-3">
              No new words left in this text.
            </Alert>
          )}
          <p id="reader-text-label" className="sr-only">
            Your text. Use the left and right arrow keys to move from word to word.
          </p>
          <Card>
            <ReaderText
              text={text}
              paragraphs={paragraphs}
              marks={marks}
              count={tokens.length}
              current={current}
              selected={selected}
              onFocusWord={setCurrent}
              onSelect={select}
            />
          </Card>
          {listed.length > 0 && (
            <details className="mt-4">
              <summary className="min-h-11 cursor-pointer py-2.5 font-medium">
                List of new words ({listed.length})
              </summary>
              <ul className="flex flex-wrap gap-2 pt-2">
                {listed.map((t) => (
                  <li key={t.index}>
                    <Button variant="secondary" lang="de" onClick={() => select(t.index)}>
                      {words[t.word]!.surface}
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {/* Room to scroll the last lines above the panel. */}
          {token && <div aria-hidden className="h-[60dvh] lg:hidden" />}
        </div>
        <aside
          ref={panel}
          aria-label="Word"
          className={cn(
            'bg-surface p-5 shadow-card lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto lg:rounded-card',
            token
              ? 'fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-10 max-h-[60dvh] overflow-y-auto overscroll-contain rounded-t-card border-t border-border lg:inset-x-auto lg:bottom-auto lg:border-t-0'
              : 'hidden lg:block',
          )}
        >
          {token && sentence ? (
            <WordPanel
              key={selected}
              word={words[token.word]!}
              sentence={text.slice(sentence.start, sentence.end)}
              dictionaryAvailable={analysis.dictionaryAvailable}
              deckId={state.deckId}
              onDeckChange={(deckId) => update({ deckId })}
              onSaved={onSaved}
              onClose={close}
              // The panel is replaced together with the button, so the focus moves to the new word.
              onNext={anyMarked ? () => go(1, true) : null}
            />
          ) : (
            <p className="text-muted">Choose a word in the text to see what it means.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
