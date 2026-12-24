import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { HookSuggestion, MemoryHook, Note, UpdateMemoryHook } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Chip } from '@/features/decks/note-card';
import { api, ApiError } from '@/lib/api';
import { useInvalidateContent } from '@/lib/decks';

/** How a saved hook is shown, on the word page and on the back of a study card. */
export function MemoryHookText({ hook }: { hook: MemoryHook }) {
  return (
    <div className="rounded-xl border border-border bg-surface-muted p-3 text-sm">
      <p className="mb-1 flex items-center gap-2 font-medium">
        Memory hook {hook.source === 'ai' && <Chip tone="warning">Suggested by AI</Chip>}
      </p>
      <p>{hook.text}</p>
    </div>
  );
}

function aiProblem(err: Error): string {
  const code = err instanceof ApiError ? (err.problem as { code?: string }).code : undefined;
  if (code === 'ai_not_configured')
    return 'No AI provider is set up in this app, so there are no suggestions. You can write your own hook.';
  if (code === 'ai_limit_reached')
    return 'Your daily AI limit is reached. Try again tomorrow, or write your own hook.';
  if (code === 'ai_failed')
    return 'The AI gave no usable answer. Try again, or write your own hook.';
  return err.message;
}

/** Write, change or remove the personal memory hook. A suggestion is only text in the field until it is saved. */
export function MemoryHookEditor({ note }: { note: Note }) {
  const invalidate = useInvalidateContent();
  const [draft, setDraft] = useState<string | null>(null);
  /** The unchanged suggestion: saved as "AI" only while the text is still exactly this. */
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const reset = () => {
    setDraft(null);
    setSuggestion(null);
  };
  const save = useMutation({
    mutationFn: (body: UpdateMemoryHook) =>
      api<Note>('PUT', `/api/boosters/notes/${note.id}/memory-hook`, body),
    onSuccess: async () => {
      await invalidate();
      reset();
    },
  });
  const suggest = useMutation({
    mutationFn: () =>
      api<HookSuggestion>('POST', `/api/boosters/leeches/${note.id}/hook-suggestion`, {}),
    onSuccess: ({ text }) => {
      setDraft(text);
      setSuggestion(text);
    },
  });

  const saved = note.memoryHook;
  const text = draft?.trim() ?? '';
  const isAi = (saved?.source === 'ai' && text === saved.text) || text === suggestion;
  const fieldId = `memory-hook-${note.id}`;
  return (
    <section aria-label="Memory hook" className="space-y-3">
      {draft === null ? (
        <>
          {saved ? (
            <MemoryHookText hook={saved} />
          ) : (
            <p className="text-sm text-muted">
              A picture, a rhyme or a sound-alike that helps you remember this word.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setDraft(saved?.text ?? '')}>
              {saved ? 'Edit memory hook' : 'Write a memory hook'}
            </Button>
            <Button variant="ghost" loading={suggest.isPending} onClick={() => suggest.mutate()}>
              Suggest one with AI
            </Button>
            {saved && (
              <Button
                variant="ghost"
                loading={save.isPending}
                onClick={() => save.mutate({ text: null })}
              >
                Remove memory hook
              </Button>
            )}
          </div>
        </>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ text, source: isAi ? 'ai' : 'user' });
          }}
        >
          <label htmlFor={fieldId} className="flex items-center gap-2 text-sm font-medium">
            Memory hook {isAi && <Chip tone="warning">Suggested by AI</Chip>}
          </label>
          <textarea
            id={fieldId}
            rows={3}
            maxLength={500}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="block w-full rounded-xl border border-control bg-surface p-3 text-base text-text"
          />
          {isAi && (
            <p className="text-sm text-muted">
              Written by AI and not checked. It keeps this label until you change the text.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={save.isPending} disabled={!text}>
              Save memory hook
            </Button>
            <Button type="button" variant="ghost" onClick={reset}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {suggest.error && <Alert tone="warning">{aiProblem(suggest.error)}</Alert>}
      {save.error && <Alert tone="danger">{save.error.message}</Alert>}
    </section>
  );
}
