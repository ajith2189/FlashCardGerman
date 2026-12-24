import type { Note } from '@gvs/shared';
import { Card } from '@/components/ui/card';
import { useSettings } from '@/lib/auth';
import { WordFamilyList } from './word-family';

/** Word family on the word page (/notes/:id). */
export function ReaderNoteTools({ note }: { note: Note }) {
  const settings = useSettings();
  if (!settings.data?.wordFamilies) return null;
  if (note.wordType === 'sentence' || note.wordType === 'phrase') return null;
  return (
    <Card className="space-y-4" role="region" aria-labelledby="word-family">
      <h2 id="word-family" className="text-xl font-semibold">
        Word family
      </h2>
      <WordFamilyList target={{ noteId: note.id }} deckId={note.deckId} />
    </Card>
  );
}
