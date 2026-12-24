import { forwardRef, useState } from 'react';
import type { Rating, StudyCard, UserSettings } from '@gvs/shared';
import { GermanNoun } from '@/components/ui/article';
import { Chip } from '@/features/decks/note-card';
import { cn } from '@/lib/cn';
import { useUnavailableMedia } from '@/lib/offline/media-context';
import { AudioButton } from './audio-button';

type Note = StudyCard['note'];
type Layout = UserSettings['frontLayout'];

const swipeLabel: Record<Rating, string> = {
  again: 'Again',
  hard: 'Hard',
  good: 'Good',
  easy: 'Easy',
};

function GermanWord({ note, colored }: { note: Note; colored: boolean }) {
  return note.article ? (
    <GermanNoun article={note.article} word={note.german} colored={colored} />
  ) : (
    <span lang="de" className="font-semibold">
      {note.german}
    </span>
  );
}

function NoteImage({ note, onError }: { note: Note; onError?: () => void }) {
  const unavailable = useUnavailableMedia(note.imageAssetId);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (unavailable)
    return (
      <p className="text-center text-sm text-muted">
        {unavailable.reason === 'licence'
          ? `Picture not available offline because of its licence (${unavailable.licence}).`
          : 'Picture not downloaded yet.'}
      </p>
    );
  if (!note.imageAssetId || !note.imageUrl || failedUrl === note.imageUrl) return null;
  return (
    <img
      src={note.imageUrl}
      referrerPolicy="no-referrer"
      alt=""
      className="mx-auto max-h-48 rounded-xl object-contain sm:max-h-64"
      onError={() => {
        setFailedUrl(note.imageUrl);
        onError?.();
      }}
    />
  );
}

export function CardFront({
  card,
  layout,
  showImages,
  colored,
  audioRate,
}: {
  card: StudyCard;
  layout: Layout;
  showImages: boolean;
  colored: boolean;
  audioRate: number;
}) {
  const { note } = card;
  const germanFirst = card.direction === 'de_to_en';
  const unavailable = useUnavailableMedia(note.imageAssetId);
  const [imageFailed, setImageFailed] = useState(false);
  const withImage = showImages && layout !== 'english_only';
  // "Image only" needs a picture that is really there; otherwise the card would have no question at all.
  const imageIsPrompt = withImage && Boolean(note.imageUrl) && !unavailable && !imageFailed;
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      {withImage && <NoteImage note={note} onError={() => setImageFailed(true)} />}
      {germanFirst ? (
        <div className="flex items-center gap-3 text-3xl sm:text-4xl">
          <GermanWord note={note} colored={colored} />
          {note.audioAssetId && (
            <AudioButton assetId={note.audioAssetId} label={note.german} rate={audioRate} />
          )}
        </div>
      ) : (
        (layout !== 'image_only' || !imageIsPrompt) && (
          <p className="text-3xl font-medium sm:text-4xl">{note.english}</p>
        )
      )}
      <p className="text-sm text-muted">Tap to reveal</p>
    </div>
  );
}

export function CardBack({
  card,
  showImages,
  colored,
  audioRate,
}: {
  card: StudyCard;
  showImages: boolean;
  colored: boolean;
  audioRate: number;
}) {
  const { note } = card;
  const germanFirst = card.direction === 'de_to_en';
  return (
    <div className="flex flex-col gap-4">
      {showImages && <NoteImage note={note} />}
      <div className="text-center">
        {germanFirst ? (
          <>
            <p className="text-3xl font-medium sm:text-4xl">{note.english}</p>
            <p className="mt-2 flex items-center justify-center gap-3 text-xl text-muted">
              <GermanWord note={note} colored={colored} />
              {note.audioAssetId && (
                <AudioButton assetId={note.audioAssetId} label={note.german} rate={audioRate} />
              )}
            </p>
          </>
        ) : (
          <>
            <p className="flex items-center justify-center gap-3 text-3xl sm:text-4xl">
              <GermanWord note={note} colored={colored} />
              {note.audioAssetId && (
                <AudioButton assetId={note.audioAssetId} label={note.german} rate={audioRate} />
              )}
            </p>
            <p className="mt-2 text-xl text-muted">{note.english}</p>
          </>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm">
          {note.plural && (
            <span>
              Plural: <span lang="de">{note.plural}</span>
            </span>
          )}
          {note.infinitive && (
            <span>
              Infinitive: <span lang="de">{note.infinitive}</span>
            </span>
          )}
          {note.cefrLevel && <Chip tone="accent">CEFR {note.cefrLevel}</Chip>}
        </div>
      </div>

      {note.usageNotes && (
        <p className="rounded-xl bg-surface-muted p-3 text-sm">{note.usageNotes}</p>
      )}

      {note.examples.length > 0 && (
        <section aria-label="Examples">
          <h3 className="mb-2 text-sm font-medium text-muted">
            Examples{note.cefrLevel ? ` (${note.cefrLevel})` : ''}
          </h3>
          <ul className="space-y-3">
            {note.examples.map((ex, i) => (
              <li key={i} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p lang="de">{ex.german}</p>
                  <p className="text-sm text-muted">{ex.english}</p>
                  {ex.licence && <p className="text-xs text-muted">Licence: {ex.licence}</p>}
                </div>
                {ex.audioAssetId && (
                  <AudioButton
                    assetId={ex.audioAssetId}
                    label={ex.german}
                    rate={audioRate}
                    className="shrink-0"
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The large central card: a tap target for reveal, a drag surface for swipe, with a live rating hint. */
export const CardSurface = forwardRef<
  HTMLDivElement,
  {
    revealed: boolean;
    dx: number;
    dragging: boolean;
    hint: Rating | null;
    onClick: () => void;
    children: React.ReactNode;
  } & React.HTMLAttributes<HTMLDivElement>
>(function CardSurface({ revealed, dx, dragging, hint, onClick, children, ...rest }, ref) {
  return (
    <div className="relative">
      {hint && (
        <div
          aria-hidden
          className={cn(
            'pointer-events-none absolute top-3 z-10 rounded-full bg-accent px-4 py-1 text-sm font-semibold text-accent-contrast',
            dx < 0 ? 'right-3' : 'left-3',
          )}
        >
          {swipeLabel[hint]}
        </div>
      )}
      <div
        ref={ref}
        {...rest}
        tabIndex={-1}
        onClick={onClick}
        style={{
          touchAction: 'pan-y',
          transform: dragging ? `translateX(${dx}px) rotate(${dx / 40}deg)` : undefined,
        }}
        className={cn(
          'min-h-[18rem] cursor-pointer rounded-card bg-surface p-5 shadow-card select-none focus:outline-none sm:p-8',
          !dragging && 'motion-safe:transition-transform',
          revealed && 'cursor-default',
        )}
      >
        {children}
      </div>
    </div>
  );
});
