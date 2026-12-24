import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { useUnavailableMedia } from '@/lib/offline/media-context';
import { audioUrl } from '@/lib/study/queue-api';
import {
  deleteRecordingsExcept,
  recordingId,
  recordingStore,
  watchSignOut,
} from '@/lib/study/recordings';
import { canRecord, useRecorder } from './use-recorder';

watchSignOut();

interface OwnRecording {
  blob: Blob;
  url: string;
  kept: boolean;
}
const withUrl = (blob: Blob, kept: boolean): OwnRecording => ({
  blob,
  url: URL.createObjectURL(blob),
  kept,
});

type Track = 'native' | 'own';
const playing: Record<Track, string> = {
  native: 'Playing the native recording…',
  own: 'Playing your recording…',
};

/** Plays one recording after the other through ONE audio element: Safari allows only elements the user has started. */
function usePlayer(rate: number) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [now, setNow] = useState<Track | null>(null);
  const [failed, setFailed] = useState<Track | null>(null);

  const stop = useCallback(() => {
    if (audio.current) {
      audio.current.onended = audio.current.onerror = null;
      audio.current.pause();
    }
    setNow(null);
  }, []);
  useEffect(() => stop, [stop]);

  const play = (queue: { track: Track; url: string }[]) => {
    stop();
    setFailed(null);
    const el = (audio.current ??= new Audio());
    const next = (i: number) => {
      const item = queue[i];
      if (!item) return stop();
      let over = false;
      const fail = () => {
        if (over) return;
        over = true;
        setFailed(item.track);
        next(i + 1); // the other recording may still work
      };
      setNow(item.track);
      el.onended = () => next(i + 1);
      el.onerror = fail;
      el.src = item.url;
      el.playbackRate = item.track === 'native' ? rate : 1;
      Promise.resolve(el.play()).catch((err: unknown) => {
        // Stopping or starting something else interrupts play(); that is not a failure.
        if (!(err instanceof DOMException && err.name === 'AbortError')) fail();
      });
    };
    next(0);
  };
  return { now, failed, play, stop };
}

/**
 * Speaking practice next to a HUMAN recording: record yourself and play both one after the other. The own recording
 * stays in memory, or on this device if the user says so. It is never uploaded, and there is no score.
 */
export function Shadowing({
  noteId,
  assetId,
  label,
  rate = 1,
  userId,
}: {
  noteId: string;
  assetId: string;
  label: string;
  rate?: number;
  userId: string | null;
}) {
  const unavailable = useUnavailableMedia(assetId);
  const [own, setOwn] = useState<OwnRecording | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const store = useMemo(
    () => (userId && typeof indexedDB !== 'undefined' ? recordingStore(userId) : null),
    [userId],
  );
  const id = recordingId(noteId, assetId);
  const player = usePlayer(rate);

  const ownUrl = own?.url;
  useEffect(
    () => () => {
      if (ownUrl) URL.revokeObjectURL(ownUrl);
    },
    [ownUrl],
  );

  useEffect(() => {
    if (!store || !userId) return;
    let current = true;
    void deleteRecordingsExcept(userId)
      .then(() => store.load(id))
      .then((saved) => {
        // A new recording that was made in the meantime wins.
        if (saved && current) setOwn((o) => o ?? withUrl(saved, true));
      })
      .catch(() => undefined); // private mode without storage: recordings live in memory only
    return () => {
      current = false;
    };
  }, [store, userId, id]);

  const attempt = async (work: () => Promise<void>, message: string) => {
    setStorageError(null);
    try {
      await work();
    } catch {
      setStorageError(message);
    }
  };
  const recorder = useRecorder((recording) => {
    const replaced = own?.kept;
    setOwn(withUrl(recording, false));
    // The kept one was replaced; keeping the new one is a new decision.
    if (replaced && store)
      void attempt(() => store.remove(id), 'The old recording could not be deleted.');
  });

  if (unavailable) return null;
  if (!canRecord())
    return (
      <p className="text-sm text-muted">
        This browser cannot record here. Recording needs a current browser and a secure (HTTPS)
        connection.
      </p>
    );

  const busy = recorder.state !== 'idle';
  const native = { track: 'native' as const, url: audioUrl(assetId) };
  return (
    <div role="group" aria-label={`Speaking practice: ${label}`} className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {recorder.state === 'recording' ? (
          <Button variant="danger" onClick={recorder.stop}>
            <span aria-hidden>■</span> Stop recording
          </Button>
        ) : (
          <Button
            variant={own ? 'secondary' : 'primary'}
            loading={recorder.state === 'starting'}
            onClick={() => {
              player.stop();
              void recorder.start();
            }}
          >
            <span aria-hidden>●</span> {own ? 'Record again' : 'Record yourself'}
          </Button>
        )}
        {ownUrl && (
          <>
            <Button
              disabled={busy}
              onClick={() => player.play([native, { track: 'own', url: ownUrl }])}
            >
              Play both
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => player.play([{ track: 'own', url: ownUrl }])}
            >
              Play mine
            </Button>
          </>
        )}
      </div>
      {own && !busy && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {own.kept ? (
            <span>Kept on this device until you delete it or sign out.</span>
          ) : (
            store && (
              <Button
                variant="ghost"
                onClick={() =>
                  void attempt(async () => {
                    await store.save(id, own.blob);
                    setOwn({ ...own, kept: true });
                  }, 'The recording could not be stored on this device.')
                }
              >
                Keep on this device
              </Button>
            )
          )}
          <Button
            variant="ghost"
            onClick={() => {
              player.stop();
              void attempt(async () => {
                if (own.kept) await store?.remove(id);
                setOwn(null);
              }, 'The recording could not be deleted.');
            }}
          >
            Delete my recording
          </Button>
        </div>
      )}
      <p role="status" className="min-h-5 text-sm text-muted">
        {recorder.state === 'recording'
          ? 'Recording… speak now.'
          : player.now
            ? playing[player.now]
            : 'Your recording stays on this device and is never uploaded.'}
      </p>
      {(recorder.error ?? storageError) && (
        <Alert tone="danger">{recorder.error ?? storageError}</Alert>
      )}
      {player.failed && (
        <Alert tone="danger">
          {player.failed === 'native' ? 'The native recording' : 'Your recording'} could not be
          played.
        </Alert>
      )}
    </div>
  );
}

/** The same, folded away: for the back of a study card. */
export function ShadowingToggle(props: Parameters<typeof Shadowing>[0]) {
  const [open, setOpen] = useState(false);
  if (open) return <Shadowing {...props} />;
  return (
    <Button variant="secondary" className="self-center" onClick={() => setOpen(true)}>
      Practise saying it
    </Button>
  );
}
