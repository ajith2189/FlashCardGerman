import { useState } from 'react';
import type { AudioCandidate, Example, ImageCandidate, MediaAsset } from '@gvs/shared';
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
  recorded = false,
}: {
  noteId: string;
  german: string;
  exampleId?: string;
  /** This text already has a recording; another one replaces it. */
  recorded?: boolean;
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
    <section aria-label={exampleId ? `Recording of “${german}”` : 'Audio'} className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          onClick={search}
          aria-label={exampleId ? `Find a recording of this sentence: ${german}` : undefined}
        >
          {exampleId ? 'Find a recording of this sentence' : 'Find a human recording'}
        </Button>
        {recorded && <Chip tone="accent">Has a recording</Chip>}
        {!exampleId && (
          <span className="text-sm text-muted">
            Real recordings only. Speech is never generated.
          </span>
        )}
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {done && <Alert tone="success">Audio attached. {done}</Alert>}
      {list?.length === 0 && (
        <Alert>No human recording with a clear licence was found for “{german}”.</Alert>
      )}
      <ul className="space-y-3">
        {list?.map((c, i) => (
          <li key={c.candidateId} className="space-y-2 rounded-xl bg-surface-muted p-3">
            <audio
              controls
              preload="none"
              src={c.previewUrl}
              aria-label={`Recording ${i + 1} of “${german}”`}
              className="w-full"
            />
            <p className="text-sm">
              {c.attribution} <Chip>{c.licence}</Chip>{' '}
              {c.ncLicence && <Chip tone="warning">Non-commercial</Chip>}
            </p>
            <Button
              loading={busy === c.candidateId}
              onClick={() => attach(c)}
              aria-label={`Use this recording: number ${i + 1}`}
            >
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
        {list?.map((c, i) => (
          <li key={c.candidateId} className="space-y-2 rounded-xl bg-surface-muted p-3">
            <img
              src={c.thumbUrl}
              alt={c.altText || `Picture ${i + 1}`}
              loading="lazy"
              className="h-36 w-full rounded-lg object-cover"
            />
            <p className="text-sm">
              {c.attribution} <Chip>{c.licence}</Chip>
            </p>
            <Button
              loading={busy === c.candidateId}
              onClick={() => attach(c)}
              aria-label={`Use this image: ${c.altText || `number ${i + 1}`}`}
            >
              Use this image
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Recordings for the example sentences: only ones in which exactly that sentence is spoken are offered. */
function ExampleRecordings({ noteId, examples }: { noteId: string; examples: ExampleRef[] }) {
  if (examples.length === 0) return null;
  return (
    <section aria-label="Recordings of the example sentences" className="space-y-4">
      <div>
        <h2 className="font-semibold">Recordings of the example sentences</h2>
        <p className="text-sm text-muted">
          Used on your cards and in the listening drill. Only recordings of exactly this sentence
          are found.
        </p>
      </div>
      <ul className="space-y-5">
        {examples.map((e) => (
          <li key={e.id} className="space-y-2">
            <p lang="de">{e.german}</p>
            <AudioSection
              noteId={noteId}
              german={e.german}
              exampleId={e.id}
              recorded={e.audioAssetId !== null}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

type ExampleRef = Pick<Example, 'id' | 'german' | 'audioAssetId'>;

/**
 * Attach a human recording and/or an image to a saved note, and with `examples` also recordings of its sentences.
 * Licence and author are always shown.
 */
export function MediaPanel({
  noteId,
  german,
  english,
  examples = [],
}: {
  noteId: string;
  german: string;
  english: string;
  examples?: ExampleRef[];
}) {
  return (
    <div className="space-y-6">
      <AudioSection noteId={noteId} german={german} />
      <ExampleRecordings noteId={noteId} examples={examples} />
      <ImageSection noteId={noteId} english={english} />
    </div>
  );
}
