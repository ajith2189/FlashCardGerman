import { useState } from 'react';
import type { FormEvent } from 'react';
import { ARTICLES, CATEGORIES, CEFR_LEVELS, WORD_TYPES } from '@gvs/shared';
import type { Note } from '@gvs/shared';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { useFocusError } from '@/lib/use-focus-error';
import { ApiError } from '@/lib/api';
import { checkDuplicates, useDecks, useNoteMutations } from '@/lib/decks';

type Props = { open: boolean; onClose: () => void; deckId?: string; note?: Note };

const empty = {
  deckId: '',
  german: '',
  english: '',
  wordType: 'noun',
  article: '',
  plural: '',
  infinitive: '',
  cefrLevel: '',
  category: '',
  tags: '',
  usageNotes: '',
  exGerman: '',
  exEnglish: '',
};

function fromNote(n: Note, deckId: string) {
  return {
    deckId,
    german: n.german,
    english: n.english,
    wordType: n.wordType,
    article: n.article ?? '',
    plural: n.plural ?? '',
    infinitive: n.infinitive ?? '',
    cefrLevel: n.cefrLevel ?? '',
    category: n.category ?? '',
    tags: n.tags.join(', '),
    usageNotes: n.usageNotes ?? '',
    exGerman: n.examples[0]?.german ?? '',
    exEnglish: n.examples[0]?.english ?? '',
  };
}

/** Manual note editor. Forms follow the word type: only nouns have article/plural, only verbs an infinitive. */
export function NoteFormDialog({ open, onClose, deckId, note }: Props) {
  return (
    <Dialog open={open} onClose={onClose} title={note ? 'Edit note' : 'New note'}>
      <NoteForm onClose={onClose} deckId={deckId} note={note} />
    </Dialog>
  );
}

function NoteForm({ onClose, deckId, note }: Omit<Props, 'open'>) {
  const decks = useDecks();
  const { create, update } = useNoteMutations();
  const [f, setF] = useState(
    note ? fromNote(note, note.deckId) : { ...empty, deckId: deckId ?? '' },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const form = useFocusError<HTMLFormElement>(errors, formError);
  const [dupe, setDupe] = useState<string>();

  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }));
  const deckChoice = f.deckId || decks.data?.[0]?.id || '';
  const isNoun = f.wordType === 'noun';
  const isVerb = f.wordType === 'verb';
  const isSentence = f.wordType === 'sentence' || f.wordType === 'phrase';

  async function onGermanBlur() {
    if (note || !f.german.trim()) return setDupe(undefined);
    try {
      const { duplicates } = await checkDuplicates(f.german);
      setDupe(
        duplicates.length > 0
          ? `Already in ${duplicates.map((d) => `“${d.deckName}”`).join(', ')}: ${duplicates[0]!.german} = ${duplicates[0]!.english}`
          : undefined,
      );
    } catch {
      setDupe(undefined);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors({});
    setFormError(undefined);
    const body = {
      deckId: deckChoice,
      german: f.german,
      english: f.english,
      wordType: f.wordType,
      article: isNoun && f.article ? f.article : null,
      plural: isNoun && f.plural ? f.plural : null,
      infinitive: isVerb && f.infinitive ? f.infinitive : null,
      cefrLevel: f.cefrLevel || null,
      category: f.category || null,
      tags: f.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      usageNotes: f.usageNotes || null,
      examples: f.exGerman && f.exEnglish ? [{ german: f.exGerman, english: f.exEnglish }] : [],
    };
    try {
      if (note) await update.mutateAsync({ ...body, id: note.id, version: note.version });
      else await create.mutateAsync(body);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setFormError(
          'This note was changed elsewhere. Close this editor and reopen it to see the latest version.',
        );
      } else if (err instanceof ApiError && err.status === 400) {
        const fe = err.fieldErrors();
        setErrors(fe);
        if (Object.keys(fe).length === 0) setFormError(err.message);
      } else {
        setFormError('Could not save the note.');
      }
    }
  }

  return (
    <>
      <form
        ref={form}
        onSubmit={submit}
        className="max-h-[70dvh] space-y-4 overflow-y-auto p-1"
        noValidate
      >
        {formError && <Alert tone="danger">{formError}</Alert>}
        <SelectField label="Deck" value={deckChoice} onChange={set('deckId')} error={errors.deckId}>
          {decks.data?.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Type" value={f.wordType} onChange={set('wordType')}>
          {WORD_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </SelectField>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={isSentence ? 'German' : 'German (without article)'}
            value={f.german}
            onChange={set('german')}
            onBlur={onGermanBlur}
            error={errors.german}
            lang="de"
            required
          />
          <TextField
            label="English"
            value={f.english}
            onChange={set('english')}
            error={errors.english}
            lang="en"
            required
          />
        </div>
        {dupe && <Alert tone="warning">{dupe}</Alert>}
        {isNoun && (
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Article"
              value={f.article}
              onChange={set('article')}
              error={errors.article}
            >
              <option value="">Choose…</option>
              {ARTICLES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Plural"
              value={f.plural}
              onChange={set('plural')}
              error={errors.plural}
              lang="de"
            />
          </div>
        )}
        {isVerb && (
          <TextField
            label="Infinitive"
            value={f.infinitive}
            onChange={set('infinitive')}
            error={errors.infinitive}
            lang="de"
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="Level" value={f.cefrLevel} onChange={set('cefrLevel')}>
            <option value="">Not set</option>
            {CEFR_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </SelectField>
          <SelectField label="Category" value={f.category} onChange={set('category')}>
            <option value="">None</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </SelectField>
        </div>
        <TextField
          label="Tags"
          hint="Separate with commas."
          value={f.tags}
          onChange={set('tags')}
        />
        <TextField
          label="Usage notes (optional)"
          value={f.usageNotes}
          onChange={set('usageNotes')}
        />
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Example sentence (optional)</legend>
          <TextField
            label="German example"
            value={f.exGerman}
            onChange={set('exGerman')}
            lang="de"
          />
          <TextField
            label="English translation"
            value={f.exEnglish}
            onChange={set('exEnglish')}
            lang="en"
          />
        </fieldset>
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending || update.isPending}>
            {note ? 'Save changes' : 'Add note'}
          </Button>
        </div>
      </form>
    </>
  );
}
