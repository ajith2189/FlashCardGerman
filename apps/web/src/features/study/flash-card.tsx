import { forwardRef, useState } from 'react';
import { Link } from 'react-router';
import type { Cloze, Rating, StudyCard, UserSettings } from '@gvs/shared';
import { GermanNoun } from '@/components/ui/article';
import {
  GermanSentence,
  MarkedText,
  SeparableLegend,
} from '@/features/boosters/cards/german-sentence';
import { MemoryHookText } from '@/features/boosters/cards/memory-hook';
import { ShadowingToggle } from '@/features/boosters/cards/shadowing';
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

function NoteImage({
  note,
  alt = '',
  onError,
}: {
  note: Note;
  /** Only when the picture is the question itself; elsewhere the word stands next to it. */
  alt?: string;
  onError?: () => void;
}) {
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
      alt={alt}
      className="mx-auto max-h-48 rounded-xl object-contain sm:max-h-64"
      onError={() => {
        setFailedUrl(note.imageUrl);
        onError?.();
      }}
    />
  );
}

/** The sentence of a gap card. The gaps all have the same width, so they do not give the length away. */
function GapSentence({ cloze }: { cloze: Cloze }) {
  return (
    <p lang="de" className="text-2xl leading-relaxed font-medium sm:text-3xl">
      {cloze.gaps.map((g, i) => (
        <span key={g.start}>
          {cloze.text.slice(cloze.gaps[i - 1]?.end ?? 0, g.start)}
          <span
            role="img"
            aria-label="gap"
            className="inline-block w-20 border-b-2 border-accent align-baseline"
          >
            &nbsp;
          </span>
        </span>
      ))}
      {cloze.text.slice(cloze.gaps[cloze.gaps.length - 1]!.end)}
    </p>
  );
}

export function CardFront({
  card,
  layout,
  showImages,
  colored,
  audioRate,
  typing = false,
}: {
  card: StudyCard;
  layout: Layout;
  showImages: boolean;
  colored: boolean;
  audioRate: number;
  /** The answer is typed below the card. */
  typing?: boolean;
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
      {withImage && (
        <NoteImage
          note={note}
          alt={
            layout === 'image_only' && !card.cloze && !germanFirst ? `Picture: ${note.english}` : ''
          }
          onError={() => setImageFailed(true)}
        />
      )}
      {card.cloze ? (
        // Always with its sentence, also on "image only": the picture alone does not say which form is missing.
        <>
          <GapSentence cloze={card.cloze} />
          <p className="text-lg text-muted">{card.cloze.english}</p>
        </>
      ) : germanFirst ? (
        <div className="flex items-center gap-3 text-3xl sm:text-4xl">
          <GermanWord note={note} colored={colored} />
          {note.audioAssetId && (
            <AudioButton assetId={note.audioAssetId} label={note.german} rate={audioRate} />
          )}
        </div>
      ) : (
        (layout !== 'image_only' || !imageIsPrompt) && (
          <p className="max-w-full text-3xl font-medium wrap-anywhere sm:text-4xl">
            {note.english}
          </p>
        )
      )}
      {!typing && <p className="text-sm text-muted">Tap to reveal</p>}
    </div>
  );
}

export function CardBack({
  card,
  settings,
  userId,
}: {
  card: StudyCard;
  settings: UserSettings;
  userId: string | null;
}) {
  const { note, cloze } = card;
  const { showImages, articleColors: colored, audioRate, separableHighlight: highlight } = settings;
  const germanFirst = card.direction === 'de_to_en';
  // A recording belongs to exactly its sentence, so it is found by the unchanged text.
  const sentenceAudio =
    cloze && note.examples.find((e) => e.german === cloze.text && e.audioAssetId)?.audioAssetId;
  const examples = cloze ? note.examples.filter((e) => e.german !== cloze.text) : note.examples;
  return (
    <div className="flex flex-col gap-4">
      {showImages && <NoteImage note={note} />}
      {cloze && (
        <div className="text-center">
          <p className="flex items-center justify-center gap-3 text-2xl sm:text-3xl">
            <span lang="de">
              <MarkedText text={cloze.text} ranges={cloze.gaps} />
            </span>
            {sentenceAudio && (
              <AudioButton assetId={sentenceAudio} label={cloze.text} rate={audioRate} />
            )}
          </p>
          <p className="mt-1 text-muted">{cloze.english}</p>
          {cloze.licence && (
            <p className="text-xs text-muted">
              {[cloze.author, cloze.licence].filter(Boolean).join(', ')}
            </p>
          )}
        </div>
      )}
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
            <p
              className={cn(
                'flex items-center justify-center gap-3',
                cloze ? 'text-xl' : 'text-3xl sm:text-4xl',
              )}
            >
              <GermanWord note={note} colored={colored} />
              {note.audioAssetId && (
                <AudioButton assetId={note.audioAssetId} label={note.german} rate={audioRate} />
              )}
            </p>
            <p className={cn('mt-2 text-muted', !cloze && 'text-xl')}>{note.english}</p>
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

      {settings.shadowing && note.audioAssetId && (
        <ShadowingToggle
          noteId={card.noteId}
          assetId={note.audioAssetId}
          label={note.german}
          rate={audioRate}
          userId={userId}
        />
      )}

      {settings.leechRescue && note.memoryHook && <MemoryHookText hook={note.memoryHook} />}
      {settings.leechRescue && card.isLeech && (
        <p className="text-sm">
          You keep forgetting this word.{' '}
          <Link
            to={`/notes/${card.noteId}`}
            className="inline-flex min-h-11 items-center underline"
          >
            Get help with it
          </Link>
        </p>
      )}

      {note.usageNotes && (
        <p className="rounded-xl bg-surface-muted p-3 text-sm">{note.usageNotes}</p>
      )}

      {examples.length > 0 && (
        <section aria-label="Examples">
          <h2 className="mb-2 text-sm font-medium text-muted">
            Examples{note.cefrLevel ? ` (${note.cefrLevel})` : ''}
          </h2>
          <ul className="space-y-3">
            {examples.map((ex, i) => (
              <li key={i} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p lang="de">
                    <GermanSentence text={ex.german} word={note} highlight={highlight} />
                  </p>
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
          <SeparableLegend
            sentences={examples.map((e) => e.german)}
            word={note}
            highlight={highlight}
          />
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
