import type { Note } from '@gvs/shared';
import { cn } from '@/lib/cn';

export function noteTitle(n: Pick<Note, 'german' | 'article'>) {
  return n.article ? `${n.article} ${n.german}` : n.german;
}

const stateLabel: Record<string, string> = {
  new: 'New',
  learning: 'Learning',
  relearning: 'Relearning',
  review: 'Review',
};

export function Chip({
  children,
  tone = 'muted',
}: {
  children: React.ReactNode;
  tone?: 'muted' | 'accent' | 'warning';
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium',
        tone === 'muted' && 'bg-surface-muted text-muted',
        tone === 'accent' && 'bg-accent-soft text-text',
        tone === 'warning' && 'bg-warning-soft text-text',
      )}
    >
      {children}
    </span>
  );
}

/** Compact summary of a note's cards, only shown to the owner. */
export function CardStates({ note }: { note: Note }) {
  if (!note.cards) return null;
  const states = [...new Set(note.cards.map((c) => c.state))];
  return (
    <>
      {states.map((s) => (
        <Chip key={s}>{stateLabel[s] ?? s}</Chip>
      ))}
      {note.cards.some((c) => c.suspended) && <Chip tone="warning">Suspended</Chip>}
      {note.cards.some((c) => c.isLeech) && <Chip tone="warning">Leech</Chip>}
    </>
  );
}
