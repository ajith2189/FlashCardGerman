import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ARTICLES, CATEGORIES, CEFR_LEVELS, WORD_TYPES } from '@gvs/shared';
import type { FieldProvenance, GenerationPreview, Note } from '@gvs/shared';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import { useFocusError } from '@/lib/use-focus-error';
import { ApiError, api } from '@/lib/api';
import { useDecks, useInvalidateContent } from '@/lib/decks';
import { Chip } from '@/features/decks/note-card';
import { checkedFields, toForm } from './draft-form';
import type { Form } from './draft-form';
import { MediaPanel } from '@/features/media/media-panel';

const SOURCE_LABEL: Record<string, string> = {
  dictionary: 'Dictionary',
  tatoeba: 'Tatoeba',
  ai: 'AI',
  frequency: 'Frequency estimate',
  user: 'You',
};

/** Where a value came from, so nothing is trusted blindly. */
function Source({ meta, needsConfirm }: { meta?: FieldProvenance; needsConfirm?: boolean }) {
  if (!meta) return null;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
      <Chip tone={meta.source === 'ai' || needsConfirm ? 'warning' : 'accent'}>
        {SOURCE_LABEL[meta.source] ?? meta.source}
      </Chip>
      {meta.warnings.map((w) => (
        <span key={w}>{w}</span>
      ))}
    </span>
  );
}

function Draft({
  deckId,
  preview,
  onSaved,
}: {
  deckId: string;
  preview: GenerationPreview;
  onSaved: (n: Note) => void;
}) {
  const d = preview.draft;
  const invalidate = useInvalidateContent();
  const [f, setF] = useState<Form>(toForm(d));
  const [useEx, setUseEx] = useState<boolean[]>(
    // Sentences that may show another meaning of the word are not taken over unasked.
    d.examples.map((_, i) => {
      const meta = d.fields[`examples.${i}`];
      return !(meta?.source === 'tatoeba' && meta.warnings.length > 0);
    }),
  );
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const form = useFocusError<HTMLFormElement>(errors, formError);
  const [saving, setSaving] = useState(false);

  const set = (k: keyof Form) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }));
  const isNoun = f.wordType === 'noun';
  const isVerb = f.wordType === 'verb';
  const isSentence = f.wordType === 'sentence' || f.wordType === 'phrase';
  const pending = d.needsConfirmation.filter(
    (k) =>
      !confirmed.has(k) &&
      (k !== 'article' || isNoun) &&
      (k !== 'plural' || isNoun) &&
      (k !== 'infinitive' || isVerb),
  );
  const flagged = (k: string) => d.needsConfirmation.includes(k);

  const confirm = (name: string) => {
    if (
      !flagged(name) ||
      (['article', 'plural'].includes(name) && !isNoun) ||
      (name === 'infinitive' && !isVerb)
    )
      return null;
    return (
      <label className="mt-1 flex min-h-11 items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="size-5"
          checked={confirmed.has(name)}
          onChange={(e) =>
            setConfirmed((s) => {
              const n = new Set(s);
              if (e.target.checked) n.add(name);
              else n.delete(name);
              return n;
            })
          }
        />
        I checked this {name === 'english' ? 'translation' : name}
      </label>
    );
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors({});
    setFormError(undefined);
    setSaving(true);
    try {
      const note = await api<Note>('POST', '/api/generation/commit', {
        deckId,
        originalInput: d.originalInput,
        german: f.german,
        english: f.english,
        wordType: f.wordType,
        article: isNoun && f.article ? f.article : null,
        plural: isNoun && f.plural ? f.plural : null,
        infinitive: isVerb && f.infinitive ? f.infinitive : null,
        cefrLevel: f.cefrLevel || null,
        cefrEstimated: f.cefrLevel === (d.cefrLevel ?? '') ? d.cefrEstimated : false,
        category: f.category || null,
        tags: f.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        usageNotes: f.usageNotes || null,
        grammar: d.grammar,
        fieldMeta: checkedFields(d, f, confirmed),
        examples: d.examples
          .filter((_, i) => useEx[i])
          .map(({ german, english, source, sourceId, author, licence }) => ({
            german,
            english,
            source,
            sourceId,
            author,
            licence,
          })),
      });
      await invalidate();
      onSaved(note);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        const fe = err.fieldErrors();
        setErrors(fe);
        if (Object.keys(fe).length === 0) setFormError(err.message);
      } else setFormError('Could not save the note.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form ref={form} onSubmit={submit} className="space-y-5" noValidate>
      {preview.degraded && <Alert tone="warning">{preview.degradedReason}</Alert>}
      {d.duplicates.length > 0 && (
        <Alert tone="warning">
          You already have this word in {d.duplicates.map((x) => `“${x.deckName}”`).join(', ')}. You
          can still add it.
        </Alert>
      )}
      <SelectField label="Type" value={f.wordType} onChange={set('wordType')}>
        {WORD_TYPES.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </SelectField>
      <div>
        <TextField
          label={isSentence ? 'German' : 'German (without article)'}
          value={f.german}
          onChange={set('german')}
          error={errors.german}
          lang="de"
        />
        <Source meta={d.fields.german} needsConfirm={flagged('german')} />
        {confirm('german')}
      </div>
      <div>
        <TextField
          label="English"
          value={f.english}
          onChange={set('english')}
          error={errors.english}
          lang="en"
        />
        <Source meta={d.fields.english} needsConfirm={flagged('english')} />
        {confirm('english')}
      </div>
      {isNoun && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <SelectField
              label="Article"
              value={f.article}
              onChange={set('article')}
              error={errors.article}
            >
              <option value="">Choose…</option>
              {ARTICLES.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </SelectField>
            <Source meta={d.fields.article} needsConfirm={flagged('article')} />
            {confirm('article')}
          </div>
          <div>
            <TextField label="Plural" value={f.plural} onChange={set('plural')} lang="de" />
            <Source meta={d.fields.plural} needsConfirm={flagged('plural')} />
            {confirm('plural')}
          </div>
        </div>
      )}
      {isVerb && (
        <div>
          <TextField
            label="Infinitive"
            value={f.infinitive}
            onChange={set('infinitive')}
            error={errors.infinitive}
            lang="de"
          />
          <Source meta={d.fields.infinitive} needsConfirm={flagged('infinitive')} />
          {confirm('infinitive')}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <SelectField label="Level" value={f.cefrLevel} onChange={set('cefrLevel')}>
            <option value="">Not set</option>
            {CEFR_LEVELS.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </SelectField>
          {f.cefrLevel && f.cefrLevel === (d.cefrLevel ?? '') && d.cefrEstimated && (
            <Source meta={d.fields.cefrLevel} />
          )}
        </div>
        <div>
          <SelectField label="Category" value={f.category} onChange={set('category')}>
            <option value="">None</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </SelectField>
          <Source meta={d.fields.category} />
        </div>
      </div>
      <div>
        <TextField label="Usage notes" value={f.usageNotes} onChange={set('usageNotes')} />
        <Source meta={d.fields.usageNotes} />
      </div>
      <TextField label="Tags" hint="Separate with commas." value={f.tags} onChange={set('tags')} />

      {d.examples.length > 0 && (
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Example sentences</legend>
          {d.examples.map((ex, i) => (
            <label
              key={ex.german}
              className="flex items-start gap-3 rounded-xl bg-surface-muted p-3"
            >
              <input
                type="checkbox"
                className="mt-1 size-5"
                checked={useEx[i] ?? false}
                onChange={(e) => setUseEx((u) => u.map((v, j) => (j === i ? e.target.checked : v)))}
              />
              <span>
                <span lang="de" className="block font-medium">
                  {ex.german}
                </span>
                <span className="block text-muted">{ex.english}</span>
                <Source meta={d.fields[`examples.${i}`]} />
                {ex.source === 'tatoeba' && (
                  <span className="text-xs text-muted">
                    Tatoeba #{ex.sourceId}
                    {ex.author ? ` · ${ex.author}` : ''} · {ex.licence}
                  </span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {pending.length > 0 && <Alert tone="warning">Please check: {pending.join(', ')}.</Alert>}
      {formError && <Alert tone="danger">{formError}</Alert>}
      <Button type="submit" size="lg" loading={saving} disabled={pending.length > 0}>
        Save note
      </Button>
    </form>
  );
}

export function AddPage() {
  const decks = useDecks();
  const [params] = useSearchParams();
  const [deckChoice, setDeckChoice] = useState(params.get('deck') ?? '');
  const [input, setInput] = useState('');
  const [type, setType] = useState('');
  const [preview, setPreview] = useState<GenerationPreview>();
  const [saved, setSaved] = useState<Note>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const deckId = deckChoice || decks.data?.[0]?.id || '';

  async function generate(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setPreview(undefined);
    setSaved(undefined);
    setLoading(true);
    try {
      setPreview(
        await api<GenerationPreview>('POST', '/api/generation/preview', {
          input,
          deckId,
          ...(type ? { inputType: type } : {}),
        }),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not prepare the card.');
    } finally {
      setLoading(false);
    }
  }

  if (decks.data?.length === 0) {
    return (
      <div>
        <PageHeader title="Add vocabulary" />
        <Card>
          <p>Create a deck first.</p>
          <Link to="/decks" className="underline">
            Go to decks
          </Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Add vocabulary"
        description="Type a word, phrase or sentence. You review everything before it is saved."
      />
      <Card>
        <form onSubmit={generate} className="space-y-4" noValidate>
          <SelectField label="Deck" value={deckId} onChange={(e) => setDeckChoice(e.target.value)}>
            {decks.data?.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="German word, phrase or sentence"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            lang="de"
            autoFocus
            placeholder="das Brot"
          />
          <SelectField label="Type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Detect automatically</option>
            <option value="word">Word</option>
            <option value="phrase">Phrase</option>
            <option value="sentence">Sentence</option>
          </SelectField>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" loading={loading} disabled={!input.trim() || !deckId}>
            Prepare card
          </Button>
        </form>
      </Card>

      {preview && !saved && (
        <Card>
          <h2 className="mb-4 text-xl font-semibold">Review the card</h2>
          <Draft
            key={preview.draft.originalInput + preview.draft.german}
            deckId={deckId}
            preview={preview}
            onSaved={setSaved}
          />
        </Card>
      )}

      {saved && (
        <Card className="space-y-5">
          <Alert tone="success">
            Saved “
            <span lang="de">
              {saved.article ? `${saved.article} ` : ''}
              {saved.german}
            </span>
            ”.
          </Alert>
          <h2 className="text-xl font-semibold">Audio and image (optional)</h2>
          <MediaPanel
            noteId={saved.id}
            german={saved.german}
            english={saved.english}
            examples={saved.examples}
          />
          <Button
            variant="secondary"
            onClick={() => {
              setSaved(undefined);
              setPreview(undefined);
              setInput('');
            }}
          >
            Add another
          </Button>
        </Card>
      )}
    </div>
  );
}
