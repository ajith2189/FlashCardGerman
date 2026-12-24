import type { Note } from '@gvs/shared';
import { Card } from '@/components/ui/card';
import { useMe, useSettings } from '@/lib/auth';
import { ClozeTools } from './cloze-tools';
import { ConjugationTable } from './conjugation-table';
import { LeechActions } from './leech-tools';
import { MemoryHookEditor } from './memory-hook';
import { Shadowing } from './shadowing';

/** Sections of the word page (/notes/:id) that belong to the "cards" stream of Wave 4. */
export function CardNoteTools({ note }: { note: Note }) {
  const settings = useSettings().data;
  const me = useMe();
  if (!settings) return null;
  const isLeech = note.cards?.some((c) => c.isLeech) ?? false;
  const recordings = [
    ...(note.audioAssetId ? [{ assetId: note.audioAssetId, label: note.german }] : []),
    ...note.examples.flatMap((e) =>
      e.audioAssetId ? [{ assetId: e.audioAssetId, label: e.german }] : [],
    ),
  ];
  return (
    <>
      {settings.leechRescue && (
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">
            {isLeech ? 'Help with this difficult word' : 'Memory hook'}
          </h2>
          {isLeech && (
            <p className="text-sm text-muted">
              You have forgotten this word many times. A memory hook, a better picture (below), a
              gap card or smaller cards often help more than another repetition.
            </p>
          )}
          <MemoryHookEditor note={note} />
          {isLeech && <LeechActions note={note} />}
        </Card>
      )}
      {settings.clozeCards && (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">Gap cards</h2>
          <ClozeTools note={note} />
        </Card>
      )}
      {settings.separableHighlight && note.wordType === 'verb' && (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">Forms of the verb</h2>
          <ConjugationTable note={note} />
        </Card>
      )}
      {settings.shadowing && recordings.length > 0 && (
        <Card className="space-y-5">
          <h2 className="text-lg font-semibold">Say it yourself</h2>
          {recordings.map((r) => (
            <div key={r.assetId} className="space-y-2">
              <p lang="de" className="font-medium">
                {r.label}
              </p>
              <Shadowing
                noteId={note.id}
                assetId={r.assetId}
                label={r.label}
                rate={settings.audioRate}
                userId={me.data?.id ?? null}
              />
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
