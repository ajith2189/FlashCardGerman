import { useState } from 'react';
import type { Note } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { useNoteMutations } from '@/lib/decks';
import { SplitDialog } from './split-dialog';

/** Actions for a word that is forgotten again and again: smaller cards, or a break. */
export function LeechActions({ note }: { note: Note }) {
  const { bulk } = useNoteMutations();
  const [splitting, setSplitting] = useState(false);
  const paused = note.cards?.every((c) => c.suspended) ?? false;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => setSplitting(true)}>
          Split into smaller words
        </Button>
        <Button
          variant="secondary"
          loading={bulk.isPending}
          onClick={() => bulk.mutate({ action: 'suspend', noteIds: [note.id], suspended: !paused })}
        >
          {paused ? 'Study it again' : 'Pause this word'}
        </Button>
      </div>
      {bulk.error && <Alert tone="danger">{bulk.error.message}</Alert>}
      {splitting && <SplitDialog note={note} onClose={() => setSplitting(false)} />}
    </div>
  );
}
