import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ARTICLES, WORD_TYPES } from '@gvs/shared';
import type { Note, SplitNote, SplitResult } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { api, ApiError } from '@/lib/api';
import { useInvalidateContent } from '@/lib/decks';

type Part = SplitNote['parts'][number];
const MAX_PARTS = 6;

/** Split one overloaded word into smaller ones. Article and plural start empty: they are never copied over. */
export function SplitDialog({ note, onClose }: { note: Note; onClose: () => void }) {
  const invalidate = useInvalidateContent();
  const empty = (): Part => ({ german: note.german, english: '', wordType: note.wordType });
  const [parts, setParts] = useState<Part[]>(() => {
    // "bread; loaf" is the usual reason for splitting: one card per meaning.
    const meanings = note.english.split(/\s*;\s*/).filter(Boolean);
    return meanings.length > 1
      ? meanings.slice(0, MAX_PARTS).map((english) => ({ ...empty(), english }))
      : [empty(), empty()];
  });
  const [suspendOriginal, setSuspendOriginal] = useState(true);
  const split = useMutation({
    mutationFn: (body: SplitNote) =>
      api<SplitResult>('POST', `/api/boosters/leeches/${note.id}/split`, body),
    onSuccess: async () => {
      await invalidate();
      onClose();
    },
  });
  const change = (i: number, patch: Partial<Part>) =>
    setParts((all) => all.map((p, k) => (k === i ? { ...p, ...patch } : p)));
  const errors = split.error instanceof ApiError ? split.error.fieldErrors() : {};

  return (
    <Dialog open onClose={onClose} title={`Split “${note.german}”`}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          split.mutate({ parts, suspendOriginal });
        }}
      >
        <p className="text-sm text-muted">
          One small fact per card is easier to remember. The new words start without examples.
        </p>
        {parts.map((p, i) => (
          <fieldset key={i} className="space-y-3 rounded-xl border border-border p-3">
            <legend className="px-1 text-sm font-medium">Word {i + 1}</legend>
            <TextField
              label="German"
              lang="de"
              value={p.german}
              error={errors[`parts.${i}.german`]}
              onChange={(e) => change(i, { german: e.target.value })}
            />
            <TextField
              label="English"
              value={p.english}
              error={errors[`parts.${i}.english`]}
              onChange={(e) => change(i, { english: e.target.value })}
            />
            <SelectField
              label="Type"
              value={p.wordType}
              onChange={(e) =>
                // Forms belong to a word type, so they start again with it.
                change(i, {
                  wordType: e.target.value as Part['wordType'],
                  article: null,
                  plural: null,
                })
              }
            >
              {WORD_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </SelectField>
            {p.wordType === 'noun' && (
              <>
                <SelectField
                  label="Article"
                  value={p.article ?? ''}
                  error={errors[`parts.${i}.article`]}
                  onChange={(e) =>
                    change(i, { article: (e.target.value || null) as Part['article'] })
                  }
                >
                  <option value="">Please choose</option>
                  {ARTICLES.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </SelectField>
                <TextField
                  label="Plural (optional)"
                  lang="de"
                  value={p.plural ?? ''}
                  error={errors[`parts.${i}.plural`]}
                  onChange={(e) => change(i, { plural: e.target.value })}
                />
              </>
            )}
            {parts.length > 2 && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setParts((all) => all.filter((_, k) => k !== i))}
              >
                Remove word {i + 1}
              </Button>
            )}
          </fieldset>
        ))}
        {parts.length < MAX_PARTS && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setParts((all) => [...all, empty()])}
          >
            Add another word
          </Button>
        )}
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-[var(--accent)]"
            checked={suspendOriginal}
            onChange={(e) => setSuspendOriginal(e.target.checked)}
          />
          Pause the original word
        </label>
        {split.error && <Alert tone="danger">{split.error.message}</Alert>}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={split.isPending}>
            Create {parts.length} words
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
