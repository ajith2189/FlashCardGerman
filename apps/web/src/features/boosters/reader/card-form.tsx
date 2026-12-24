import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { ARTICLES, READER_MAX_EXAMPLE_CHARS, WORD_TYPES } from '@gvs/shared';
import type { FieldProvenance, GenerationDraft, Note, ReaderTranslation } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { SelectField, TextField } from '@/components/ui/field';
import { Chip } from '@/features/decks/note-card';
import { ApiError, api } from '@/lib/api';
import { useDecks, useInvalidateContent } from '@/lib/decks';

const SOURCE_LABEL: Record<FieldProvenance['source'], string> = {
  dictionary: 'Dictionary',
  tatoeba: 'Tatoeba',
  ai: 'AI',
  frequency: 'Frequency estimate',
  user: 'You',
};
const BY_USER: FieldProvenance = { source: 'user', confidence: 1, warnings: [], reference: null };

type Field = 'german' | 'english' | 'article' | 'plural' | 'infinitive' | 'usageNotes';
type Values = Record<Field, string> & { wordType: string };

/** Turns a draft into a card. The user sees where every value comes from and confirms what is not certain. */
export function CardForm({
  draft,
  sentence,
  deckId,
  onDeckChange,
  onSaved,
  onCancel,
}: {
  draft: GenerationDraft;
  /** The sentence of the text in which the word was found; it becomes the example. */
  sentence?: string;
  deckId: string;
  onDeckChange: (id: string) => void;
  onSaved: (note: Note) => void;
  onCancel: () => void;
}) {
  const decks = useDecks();
  const invalidate = useInvalidateContent();
  const [v, setV] = useState<Values>({
    german: draft.german,
    english: draft.english,
    article: draft.article ?? '',
    plural: draft.plural ?? '',
    infinitive: draft.infinitive ?? '',
    usageNotes: draft.usageNotes ?? '',
    wordType: draft.wordType,
  });
  const [changed, setChanged] = useState<ReadonlySet<Field>>(new Set());
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  const fits = sentence !== undefined && sentence.length <= READER_MAX_EXAMPLE_CHARS;
  const [useSentence, setUseSentence] = useState(fits);
  const [translation, setTranslation] = useState('');
  /** Set while the translation is the AI's own text; editing it makes it the user's. */
  const [aiModel, setAiModel] = useState<string>();
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const list = decks.data ?? [];
  const deck = list.some((d) => d.id === deckId) ? deckId : (list[0]?.id ?? '');
  if (decks.isSuccess && list.length === 0)
    return (
      <Alert tone="warning">
        You have no deck yet.{' '}
        <Link to="/decks" className="underline">
          Create a deck
        </Link>{' '}
        first. Your text stays here.
      </Alert>
    );

  const isNoun = v.wordType === 'noun';
  const isVerb = v.wordType === 'verb';
  const applies = (f: string) =>
    f === 'article' || f === 'plural' ? isNoun : f === 'infinitive' ? isVerb : true;
  const set = (f: Field) => (e: { target: { value: string } }) => {
    setV((p) => ({ ...p, [f]: e.target.value }));
    setChanged((s) => new Set(s).add(f));
  };
  /** A value the user entered needs no second confirmation; one that was only suggested does. */
  const open = draft.needsConfirmation.filter(
    (f) => applies(f) && !confirmed.has(f) && !(changed.has(f as Field) && v[f as Field]?.trim()),
  );

  const about = (f: Field) => {
    const meta = changed.has(f) ? undefined : draft.fields[f];
    if (!meta) return null;
    const needs = draft.needsConfirmation.includes(f);
    return (
      <div className="mt-1 space-y-1 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-1.5">
          {meta.confidence > 0 && (
            <Chip tone={meta.source === 'ai' || needs ? 'warning' : 'accent'}>
              {SOURCE_LABEL[meta.source]}
            </Chip>
          )}
          {meta.warnings.map((w) => (
            <span key={w}>{w}</span>
          ))}
        </div>
        {needs && v[f].trim() && (
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-text">
            <input
              type="checkbox"
              className="size-5"
              checked={confirmed.has(f)}
              onChange={(e) =>
                setConfirmed((s) => {
                  const next = new Set(s);
                  if (e.target.checked) next.add(f);
                  else next.delete(f);
                  return next;
                })
              }
            />
            I checked this {f === 'german' ? 'word' : f === 'english' ? 'translation' : f}
          </label>
        )}
      </div>
    );
  };

  async function translate() {
    setTranslateError(undefined);
    setTranslating(true);
    try {
      const res = await api<ReaderTranslation>('POST', '/api/boosters/reader/translate', {
        sentence,
      });
      setTranslation(res.english);
      setAiModel(res.model);
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      setTranslateError(
        status === 503
          ? 'No AI is set up here. Please type the translation yourself.'
          : status === 429
            ? 'Your daily AI limit is reached. Please type the translation yourself.'
            : 'The AI gave no translation. Try again, or type it yourself.',
      );
    } finally {
      setTranslating(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const missing: Record<string, string> = {};
    if (!v.english.trim()) missing.english = 'Enter the English meaning.';
    if (isNoun && !v.article) missing.article = 'Choose der, die or das.';
    if (useSentence && !translation.trim())
      missing.translation = 'Enter the translation, or save the card without this sentence.';
    setErrors(missing);
    setFormError(undefined);
    if (Object.keys(missing).length > 0) return;

    const fieldMeta: Record<string, unknown> = {};
    for (const [f, meta] of Object.entries(draft.fields))
      if (applies(f) && !f.startsWith('examples.') && f !== 'category')
        fieldMeta[f] = changed.has(f as Field)
          ? BY_USER
          : confirmed.has(f)
            ? { ...BY_USER, reference: `Checked by you; suggested by: ${meta.source}` } // as on the Add page
            : meta;
    for (const f of changed) if (applies(f) && v[f].trim()) fieldMeta[f] = BY_USER;
    if (useSentence) {
      fieldMeta['examples.0'] = BY_USER;
      if (aiModel)
        fieldMeta['examples.0.english'] = {
          source: 'ai',
          confidence: 0.7,
          warnings: ['Translation suggested by AI.'],
          reference: `ai:${aiModel}`,
        } satisfies FieldProvenance;
    }
    setSaving(true);
    try {
      const note = await api<Note>('POST', '/api/generation/commit', {
        deckId: deck,
        originalInput: draft.originalInput,
        german: v.german,
        english: v.english,
        wordType: v.wordType,
        article: isNoun ? v.article : null,
        plural: isNoun && v.plural.trim() ? v.plural : null,
        infinitive: isVerb && v.infinitive.trim() ? v.infinitive : null,
        cefrLevel: draft.cefrLevel,
        cefrEstimated: draft.cefrEstimated,
        usageNotes: v.usageNotes.trim() || null,
        grammar: draft.grammar,
        fieldMeta,
        examples: useSentence ? [{ german: sentence, english: translation, source: 'user' }] : [],
      });
      await invalidate();
      onSaved(note);
    } catch (err) {
      const fields = err instanceof ApiError && err.status === 400 ? err.fieldErrors() : {};
      setErrors(fields);
      setFormError(
        Object.keys(fields).length > 0
          ? 'Please check the marked fields.'
          : 'The card was not saved. Please try again.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate aria-label="New card">
      <SelectField label="Deck" value={deck} onChange={(e) => onDeckChange(e.target.value)}>
        {list.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </SelectField>
      {!draft.fields.german || draft.fields.german.source !== 'dictionary' ? (
        <SelectField
          label="Type"
          value={v.wordType}
          onChange={(e) => setV((p) => ({ ...p, wordType: e.target.value }))}
        >
          {WORD_TYPES.filter((t) => t !== 'sentence' && t !== 'phrase').map((t) => (
            <option key={t}>{t}</option>
          ))}
        </SelectField>
      ) : null}
      <div>
        <TextField
          label={isNoun ? 'German (without article)' : 'German'}
          value={v.german}
          onChange={set('german')}
          error={errors.german}
          lang="de"
        />
        {about('german')}
      </div>
      {isNoun && (
        <>
          <div>
            <SelectField
              label="Article"
              value={v.article}
              onChange={set('article')}
              error={errors.article}
            >
              <option value="">Choose…</option>
              {ARTICLES.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </SelectField>
            {about('article')}
          </div>
          <div>
            <TextField label="Plural" value={v.plural} onChange={set('plural')} lang="de" />
            {about('plural')}
          </div>
        </>
      )}
      {isVerb && v.infinitive !== v.german && (
        <div>
          <TextField
            label="Infinitive"
            value={v.infinitive}
            onChange={set('infinitive')}
            error={errors.infinitive}
            lang="de"
          />
          {about('infinitive')}
        </div>
      )}
      <div>
        <TextField
          label="English"
          value={v.english}
          onChange={set('english')}
          error={errors.english}
          lang="en"
        />
        {about('english')}
      </div>
      {draft.usageNotes && (
        <div>
          <TextField label="Usage notes" value={v.usageNotes} onChange={set('usageNotes')} />
          {about('usageNotes')}
        </div>
      )}

      {sentence !== undefined && !fits && (
        <Alert>
          This sentence is longer than {READER_MAX_EXAMPLE_CHARS} characters, so the card is saved
          without it.
        </Alert>
      )}
      {fits && (
        <fieldset className="space-y-3 rounded-xl bg-surface-muted p-3">
          <legend className="sr-only">Example sentence</legend>
          <label className="flex min-h-11 items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 size-5 shrink-0"
              checked={useSentence}
              onChange={(e) => setUseSentence(e.target.checked)}
            />
            <span>
              <span className="block text-sm text-muted">Use this sentence as the example</span>
              <span lang="de" className="font-medium">
                {sentence}
              </span>
            </span>
          </label>
          {useSentence && (
            <>
              <TextField
                label="English translation of the sentence"
                value={translation}
                onChange={(e) => {
                  setTranslation(e.target.value);
                  setAiModel(undefined);
                }}
                error={errors.translation}
                lang="en"
              />
              {aiModel && (
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <Chip tone="warning">AI</Chip> Translation suggested by AI. Please check it.
                </p>
              )}
              {translateError && <Alert tone="warning">{translateError}</Alert>}
              <Button variant="secondary" loading={translating} onClick={translate} type="button">
                Suggest with AI
              </Button>
            </>
          )}
        </fieldset>
      )}

      {open.length > 0 && <Alert tone="warning">Please check: {open.join(', ')}.</Alert>}
      {formError && <Alert tone="danger">{formError}</Alert>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={saving} disabled={open.length > 0 || !deck}>
          Save card
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
