import { useCallback, useEffect, useRef, useState } from 'react';

/** Safari records MP4/AAC, the other browsers WebM or Ogg with Opus. */
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
export const MAX_RECORDING_MS = 30_000;

export const canRecord = () =>
  typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

export const recordingType = (): string | undefined =>
  TYPES.find((t) => MediaRecorder.isTypeSupported(t));

function explain(err: unknown): string {
  switch (err instanceof Error || err instanceof DOMException ? err.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'The microphone is blocked. Allow it for this site in the browser settings, then try again.';
    case 'NotFoundError':
      return 'No microphone was found.';
    case 'NotReadableError':
      return 'The microphone is used by another app.';
    default:
      return 'The recording did not work. Please try again.';
  }
}

export type RecorderState = 'idle' | 'starting' | 'recording';

/** Records from the microphone. The microphone is released after every recording and when the component goes away. */
export function useRecorder(onDone: (recording: Blob) => void) {
  const [state, setState] = useState<RecorderState>('idle');
  const [error, setError] = useState<string | null>(null);
  /** Counts the attempts, so that an answer of the browser that comes too late is recognised. */
  const attempt = useRef(0);
  const active = useRef<{ recorder: MediaRecorder; release: () => void } | null>(null);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  const stop = useCallback(() => {
    if (active.current?.recorder.state === 'recording') active.current.recorder.stop();
  }, []);

  const start = useCallback(async () => {
    const mine = ++attempt.current;
    setError(null);
    setState('starting');
    let stream: MediaStream | null = null;
    const releaseTracks = () => stream?.getTracks().forEach((t) => t.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (mine !== attempt.current) return releaseTracks(); // left while the browser was asking
      const mimeType = recordingType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      const timer = setTimeout(stop, MAX_RECORDING_MS);
      const release = () => {
        clearTimeout(timer);
        releaseTracks();
        active.current = null;
      };
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onerror = () => {
        release();
        if (mine !== attempt.current) return;
        attempt.current += 1; // the stop event that follows must not deliver half a recording
        setState('idle');
        setError(explain(null));
      };
      recorder.onstop = () => {
        release();
        if (mine !== attempt.current) return;
        setState('idle');
        if (chunks.length > 0)
          done.current(new Blob(chunks, { type: recorder.mimeType || mimeType || '' }));
        else setError('Nothing was recorded. Please try again.');
      };
      active.current = { recorder, release };
      recorder.start();
      setState('recording');
    } catch (err) {
      releaseTracks();
      if (mine !== attempt.current) return;
      setState('idle');
      setError(explain(err));
    }
  }, [stop]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') stop();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', stop);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', stop);
      attempt.current += 1;
      stop();
      active.current?.release();
    };
  }, [stop]);

  return { state, error, start, stop };
}
