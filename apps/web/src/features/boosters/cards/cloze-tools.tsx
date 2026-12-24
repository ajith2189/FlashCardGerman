import { useMutation, useQuery } from '@tanstack/react-query';
import { clozeReasonText } from '@gvs/shared';
import type { ClozeOptions, CreateCloze, CreatedCloze, Note } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { api } from '@/lib/api';
import { useInvalidateContent } from '@/lib/decks';
import { MarkedText } from './german-sentence';

/** Gap cards of one word: one per example sentence, made only when the user asks for it. */
export function ClozeTools({ note }: { note: Note }) {
  const invalidate = useInvalidateContent();
  // The version is part of the key: an edited note can have other examples and forms.
  const options = useQuery({
    queryKey: ['note', note.id, 'cloze', note.version],
    queryFn: () => api<ClozeOptions>('GET', `/api/boosters/cloze?noteId=${note.id}`),
  });
  const create = useMutation({
    mutationFn: (body: CreateCloze) => api<CreatedCloze>('POST', '/api/boosters/cloze', body),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (cardId: string) => api('DELETE', `/api/boosters/cloze/${cardId}`),
    onSuccess: invalidate,
  });
  const busy = create.isPending || remove.isPending;
  const removeButton = (cardId: string, sentence: string) => (
    <Button
      variant="secondary"
      disabled={busy}
      onClick={() => remove.mutate(cardId)}
      aria-label={`Remove the gap card: ${sentence}`}
    >
      Remove card
    </Button>
  );

  if (options.isPending) return <p className="text-sm text-muted">Loading…</p>;
  if (options.error) return <Alert tone="danger">{options.error.message}</Alert>;
  const listed = new Set(options.data.options.map((o) => o.cardId));
  const older = (note.cards ?? []).filter((c) => c.cloze && !listed.has(c.id));
  return (
    <section aria-label="Gap cards" className="space-y-3">
      <p className="text-sm text-muted">
        Leave the word out of an example sentence and get it as an extra card.
      </p>
      {options.data.options.length === 0 && (
        <Alert>This word has no example sentences yet. Add one with “Edit”.</Alert>
      )}
      <ul className="space-y-3">
        {options.data.options.map((o) => (
          <li key={o.exampleId} className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-60">
              <p lang="de">
                <MarkedText text={o.german} ranges={o.gaps ?? []} />
              </p>
              <p className="text-sm text-muted">{o.english}</p>
              {o.reason && !o.cardId && (
                <p className="text-sm text-muted">No gap card: {clozeReasonText[o.reason]}</p>
              )}
            </div>
            {o.cardId
              ? removeButton(o.cardId, o.german)
              : o.gaps && (
                  <Button
                    disabled={busy}
                    onClick={() => create.mutate({ noteId: note.id, exampleId: o.exampleId })}
                    aria-label={`Add a gap card: ${o.german}`}
                  >
                    Add gap card
                  </Button>
                )}
          </li>
        ))}
        {older.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-60">
              <p lang="de">
                <MarkedText text={c.cloze!.text} ranges={c.cloze!.gaps} />
              </p>
              <p className="text-sm text-muted">From an earlier version of the examples.</p>
            </div>
            {removeButton(c.id, c.cloze!.text)}
          </li>
        ))}
      </ul>
      {(create.error ?? remove.error) && (
        <Alert tone="danger">{(create.error ?? remove.error)!.message}</Alert>
      )}
    </section>
  );
}
