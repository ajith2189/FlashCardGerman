import { useState } from 'react';
import type { AudioCandidate, ImageCandidate, MediaAsset } from '@gvs/shared';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { ApiError, api } from '@/lib/api';
import { Chip } from '@/features/decks/note-card';
import { useInvalidateContent } from '@/lib/decks';

const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong.');

function AudioSection({
  noteId,
  german,
  exampleId,
}: {
  noteId: string;
  german: string;
  exampleId?: string;
}) {
  const [list, setList] = useState<AudioCandidate[]>();
  const [busy, setBusy] = useState<string>();
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const invalidate = useInvalidateContent();

  async function search() {
    setError(undefined);
    setDone(undefined);
    try {
      setList(
        await api<AudioCandidate[]>(
          'GET',
          `/api/media/audio/search?${new URLSearchParams({ text: german, kind: exampleId ? 'sentence' : 'word' })}`,
        ),
      );
    } catch (e) {
      setError(msg(e));
    }
  }

  async function attach(c: AudioCandidate) {
    setBusy(c.candidateId);
    setError(undefined);
    try {
      await api<MediaAsset>('POST', '/api/media/attach', {
        noteId,
        kind: 'audio',
        candidateId: c.candidateId,
        exampleId,
      });
      await invalidate();
      setDone(c.attribution);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section aria-label="Audio" className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={search}>
          Find a human recording
        </Button>
        <span className="text-sm text-muted">Real recordings only. Speech is never generated.</span>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {done && <Alert tone="success">Audio attached. {done}</Alert>}
      {list?.length === 0 && (
        <Alert>No human recording with a clear licence was found for “{german}”.</Alert>
      )}
      <ul className="space-y-3">
        {list?.map((c) => (
          <li key={c.candidateId} className="space-y-2 rounded-xl bg-surface-muted p-3">
            <audio controls preload="none" src={c.previewUrl} className="w-full" />
            <p className="text-sm">
              {c.attribution} <Chip>{c.licence}</Chip>{' '}
              {c.ncLicence && <Chip tone="warning">Non-commercial</Chip>}
            </p>
            <Button loading={busy === c.candidateId} onClick={() => attach(c)}>
              Use this recording
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ImageSection({ noteId, english }: { noteId: string; english: string }) {
  const [q, setQ] = useState(english);
  const [list, setList] = useState<ImageCandidate[]>();
  const [busy, setBusy] = useState<string>();
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const invalidate = useInvalidateContent();

  async function search() {
    setError(undefined);
    setDone(undefined);
    try {
      setList(
        await api<ImageCandidate[]>(
          'GET',
          `/api/media/images/search?${new URLSearchParams({ q })}`,
        ),
      );
    } catch (e) {
      setError(msg(e));
    }
  }
  async function attach(c: ImageCandidate) {
    setBusy(c.candidateId);
    try {
      await api<MediaAsset>('POST', '/api/media/attach', {
        noteId,
        kind: 'image',
        candidateId: c.candidateId,
      });
      await invalidate();
      setDone(c.attribution);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section aria-label="Image" className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          label="Image search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="min-w-56 flex-1"
        />
        <Button variant="secondary" onClick={search} disabled={!q.trim()}>
          Search images
        </Button>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {done && <Alert tone="success">Image attached. {done}</Alert>}
      {list?.length === 0 && <Alert>No image with a clear licence was found.</Alert>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {list?.map((c) => (
          <li key={c.candidateId} className="space-y-2 rounded-xl bg-surface-muted p-3">
            <img
              src={c.thumbUrl}
              alt={c.altText ?? ''}
              loading="lazy"
              className="h-36 w-full rounded-lg object-cover"
            />
            <p className="text-sm">
              {c.attribution} <Chip>{c.licence}</Chip>
            </p>
            <Button loading={busy === c.candidateId} onClick={() => attach(c)}>
              Use this image
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Attach a human recording and/or an image to a saved note. Licence and author are always shown. */
export function MediaPanel({
  noteId,
  german,
  english,
}: {
  noteId: string;
  german: string;
  english: string;
}) {
  return (
    <div className="space-y-6">
      <AudioSection noteId={noteId} german={german} />
      <ImageSection noteId={noteId} english={english} />
    </div>
  );
}
