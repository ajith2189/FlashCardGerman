import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type {
  GenerationPreview,
  Note,
  ReaderCandidate,
  ReaderEntry,
  ReaderWord,
} from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { ApiError, api } from '@/lib/api';
import { useDecks } from '@/lib/decks';
import { useSettings } from '@/lib/auth';
import { CardForm } from './card-form';
import { useEntries } from './reader-api';
import { GermanWord, WordFamilyList } from './word-family';

const TYPE_LABEL: Record<string, string> = {
  noun: 'noun',
  verb: 'verb',
  adjective: 'adjective',
  adverb: 'adverb',
  phrase: 'phrase',
  other: 'other word',
};

function Choice({
  name,
  checked,
  onChange,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3 rounded-xl border border-border px-3 py-2 has-checked:border-accent has-checked:bg-accent-soft">
      <input
        type="radio"
        name={name}
        className="size-5 shrink-0"
        checked={checked}
        onChange={onChange}
      />
      <span className="min-w-0">{children}</span>
    </label>
  );
}

function Facts({ entry }: { entry: ReaderEntry }) {
  const d = entry.draft;
  const parts = d.grammar.principalParts as Record<string, string[]> | undefined;
  const forms = [parts?.present3sg?.[0], parts?.preterite?.[0], parts?.participle2?.[0]].filter(
    Boolean,
  );
  return (
    <div className="space-y-2">
      <p className="text-xl">
        <GermanWord word={{ lemma: d.german, article: d.article }} />
      </p>
      <dl className="space-y-1 text-sm">
        {d.wordType === 'noun' && (
          <>
            {!d.article && (
              <div className="flex gap-2">
                <dt className="text-muted">Article</dt>
                <dd>not in the dictionary, or more than one</dd>
              </div>
            )}
            <div className="flex gap-2">
              <dt className="text-muted">Plural</dt>
              <dd>{d.plural ? <span lang="de">{d.plural}</span> : 'not in the dictionary'}</dd>
            </div>
          </>
        )}
        {forms.length > 0 && (
          <div className="flex gap-2">
            <dt className="text-muted">Forms</dt>
            <dd lang="de">{forms.join(', ')}</dd>
          </div>
        )}
        <div className="flex gap-2">
          <dt className="text-muted">Meaning</dt>
          <dd>
            {entry.glossesEn.length > 0 ? (
              entry.glossesEn.slice(0, 4).join('; ')
            ) : entry.glossesDe.length > 0 ? (
              <span lang="de">{entry.glossesDe.slice(0, 2).join('; ')}</span>
            ) : (
              'not in the dictionary'
            )}
          </dd>
        </div>
      </dl>
      <p className="text-xs text-muted">
        <a href={entry.source.url} target="_blank" rel="noreferrer" className="underline">
          Wiktionary
        </a>
        , {entry.source.licence}
      </p>
    </div>
  );
}

function CandidateLabel({ c }: { c: ReaderCandidate }) {
  return (
    <>
      <GermanWord word={c} />
      <span className="text-sm text-muted">
        {' '}
        ({TYPE_LABEL[c.wordType]}){c.known && ', in your decks'}
        {c.separated && ', suggestion: separated verb'}
      </span>
    </>
  );
}

/** Everything about one word of the text. Give it a new `key` for every word. */
export function WordPanel({
  word,
  sentence,
  dictionaryAvailable,
  deckId,
  onDeckChange,
  onSaved,
  onClose,
  onNext,
}: {
  word: ReaderWord;
  sentence: string;
  dictionaryAvailable: boolean;
  deckId: string;
  onDeckChange: (id: string) => void;
  /** `chosen`: the note is this word of the text (and not a related word). */
  onSaved: (note: Note, chosen: boolean) => void;
  onClose: () => void;
  onNext: (() => void) | null;
}) {
  const settings = useSettings();
  const decks = useDecks();
  // Only one word is possible here: nothing to decide. Otherwise the user decides.
  const [picked, setPicked] = useState(() => {
    const likely = word.candidates.flatMap((c, i) => (c.likely ? [i] : []));
    return likely.length === 1 ? likely[0]! : -1;
  });
  const candidate = word.candidates[picked];
  const entries = useEntries(candidate?.entryIds);
  const [entryId, setEntryId] = useState<string>();
  const list = entries.data?.entries ?? [];
  const entry = list.length === 1 ? list[0] : list.find((e) => e.entryId === entryId);
  const [creating, setCreating] = useState(false);
  const [preview, setPreview] = useState<GenerationPreview>();
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<Note>();
  const [family, setFamily] = useState(false);
  const savedMessage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (saved) savedMessage.current?.focus({ preventScroll: true });
  }, [saved]);

  const deck = deckId || decks.data?.[0]?.id || '';
  const pick = (i: number) => {
    setPicked(i);
    setEntryId(undefined);
    setCreating(false);
    setFamily(false);
  };

  /** Not in the dictionary: the normal pipeline looks for a similar spelling and asks the AI, if there is one. */
  async function prepare() {
    setError(undefined);
    setPreparing(true);
    try {
      setPreview(
        await api<GenerationPreview>('POST', '/api/generation/preview', {
          input: word.surface,
          deckId: deck,
          inputType: 'word',
        }),
      );
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? 'Create a deck first.'
          : 'The card could not be prepared. Please try again.',
      );
    } finally {
      setPreparing(false);
    }
  }
  const done = (note: Note) => {
    setSaved(note);
    setCreating(false);
    setPreview(undefined);
    onSaved(note, true);
  };

  return (
    <section
      aria-labelledby="reader-panel-title"
      className="space-y-4"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <h2
          id="reader-panel-title"
          tabIndex={-1}
          lang="de"
          className="min-w-0 pt-1.5 text-2xl font-semibold break-words"
        >
          {word.surface}
        </h2>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>

      {saved ? (
        <div ref={savedMessage} tabIndex={-1} className="space-y-4">
          <Alert tone="success">
            Saved “
            <span lang="de">
              {saved.article ? `${saved.article} ` : ''}
              {saved.german}
            </span>
            ”.{' '}
            <Link to={`/notes/${saved.id}`} className="inline-flex min-h-11 items-center underline">
              Open the card
            </Link>
          </Alert>
          {onNext && <Button onClick={onNext}>Next new word</Button>}
        </div>
      ) : (
        <>
          {word.candidates.length > 1 && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Which word is it here?</legend>
              {word.candidates.map((c, i) => (
                <Choice
                  key={c.entryIds[0]}
                  name="reader-candidate"
                  checked={picked === i}
                  onChange={() => pick(i)}
                >
                  <CandidateLabel c={c} />
                </Choice>
              ))}
            </fieldset>
          )}
          {word.candidates.length === 0 && (
            <>
              <p className="text-muted">
                {word.surfaceKnown
                  ? 'This word is in your decks.'
                  : dictionaryAvailable
                    ? 'This word is not in the dictionary. You can still make a card and fill in the facts yourself.'
                    : 'No dictionary is imported yet, so article, plural and meaning are not known.'}
              </p>
              {error && <Alert tone="danger">{error}</Alert>}
              {!preview && (
                <Button
                  variant={word.surfaceKnown ? 'secondary' : 'primary'}
                  loading={preparing}
                  onClick={prepare}
                >
                  Create card
                </Button>
              )}
              {preview && (
                <>
                  {preview.degraded && <Alert>{preview.degradedReason}</Alert>}
                  <CardForm
                    draft={preview.draft}
                    sentence={sentence}
                    deckId={deck}
                    onDeckChange={onDeckChange}
                    onCancel={() => setPreview(undefined)}
                    onSaved={done}
                  />
                </>
              )}
            </>
          )}

          {candidate && entries.isPending && <p className="text-muted">Loading…</p>}
          {candidate && entries.isError && (
            <Alert tone="danger">
              The dictionary entry could not be loaded.{' '}
              <button
                type="button"
                className="min-h-11 underline"
                onClick={() => void entries.refetch()}
              >
                Try again
              </button>
            </Alert>
          )}
          {list.length > 1 && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Which meaning fits?</legend>
              {list.map((e) => (
                <Choice
                  key={e.entryId}
                  name="reader-entry"
                  checked={entryId === e.entryId}
                  onChange={() => {
                    setEntryId(e.entryId);
                    setCreating(false);
                  }}
                >
                  {e.glossesEn[0] ?? e.glossesDe[0] ?? 'No meaning in the dictionary'}
                </Choice>
              ))}
            </fieldset>
          )}
          {candidate && entry && (
            <>
              <Facts entry={entry} />
              {entry.draft.duplicates.length > 0 && (
                <p className="text-sm">
                  In your decks:{' '}
                  {entry.draft.duplicates.map((d, i) => (
                    <span key={d.noteId}>
                      {i > 0 && ', '}
                      <Link to={`/notes/${d.noteId}`} className="underline">
                        {d.deckName}
                      </Link>
                    </span>
                  ))}
                </p>
              )}
              {creating ? (
                <CardForm
                  key={entry.entryId}
                  draft={entry.draft}
                  sentence={sentence}
                  deckId={deck}
                  onDeckChange={onDeckChange}
                  onCancel={() => setCreating(false)}
                  onSaved={done}
                />
              ) : (
                <Button
                  variant={entry.draft.duplicates.length > 0 ? 'secondary' : 'primary'}
                  onClick={() => setCreating(true)}
                >
                  {entry.draft.duplicates.length > 0 ? 'Create another card' : 'Create card'}
                </Button>
              )}
              {settings.data?.wordFamilies && !creating && (
                <div className="border-t border-border pt-2">
                  <button
                    type="button"
                    aria-expanded={family}
                    className="min-h-11 font-medium underline"
                    onClick={() => setFamily((x) => !x)}
                  >
                    {family ? 'Hide word family' : 'Show word family'}
                  </button>
                  {family && (
                    <WordFamilyList
                      target={{ entryId: entry.entryId }}
                      deckId={deck}
                      onSaved={(n) => onSaved(n, false)}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
