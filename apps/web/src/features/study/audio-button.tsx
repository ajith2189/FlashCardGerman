import { useEffect, useRef, useState } from 'react';
import { audioUrl } from '@/lib/study/queue-api';
import { cn } from '@/lib/cn';
import { useUnavailableMedia } from '@/lib/offline/media-context';

/**
 * Plays a stored HUMAN recording through an HTMLAudioElement. Rendered only when the caller has an audio asset id;
 * there is never speech synthesis here (MASTER_PROMPT §24).
 */
export function AudioButton({
  assetId,
  label,
  rate = 1,
  className,
}: {
  assetId: string;
  label: string;
  rate?: number;
  className?: string;
}) {
  const unavailable = useUnavailableMedia(assetId);
  const ref = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<'idle' | 'playing' | 'error'>('idle');

  useEffect(
    () => () => {
      ref.current?.pause();
      ref.current = null;
    },
    [],
  );

  const play = () => {
    if (!ref.current) {
      const el = new Audio(audioUrl(assetId));
      el.addEventListener('ended', () => setState('idle'));
      el.addEventListener('error', () => setState('error'));
      ref.current = el;
    }
    const el = ref.current;
    el.playbackRate = rate;
    el.currentTime = 0;
    setState('playing');
    Promise.resolve(el.play()).catch(() => setState('error'));
  };

  if (unavailable)
    return (
      <span className="text-sm font-normal text-muted">
        {unavailable.reason === 'licence'
          ? `Audio not available offline for this recording because of its licence (${unavailable.licence}).`
          : 'Audio not downloaded yet.'}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          play();
        }}
        aria-label={`Play audio: ${label}`}
        className={cn(
          'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border bg-surface-muted text-lg transition-colors hover:bg-accent-soft',
          state === 'playing' && 'bg-accent-soft',
          className,
        )}
      >
        <span aria-hidden>{state === 'playing' ? '◼' : '▶'}</span>
      </button>
      {state === 'error' && (
        <span role="alert" className="text-sm text-danger">
          Audio could not be played.
        </span>
      )}
    </span>
  );
}
