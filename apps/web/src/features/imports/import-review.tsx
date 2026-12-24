import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { Alert, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDeckMutations, useDecks, useInvalidateContent } from '@/lib/decks';
import { isBusy, useImport, useImportActions, useImportRows } from './imports-api';
import type { ImportDetail, PreviewRow, RowFilter } from './imports-api';
import { MappingEditor } from './mapping-editor';

const NEW_DECK = 'new';
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const messageOf = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
export const linkButton =
  'inline-flex min-h-11 items-center justify-center rounded-xl border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted';

const STATUS: Record<PreviewRow['status'], { label: string; className: string }> = {
  ready: { label: 'Ready', className: 'bg-accent-soft' },
  duplicate: { label: 'Duplicate', className: 'bg-surface-muted' },
  error: { label: 'Left out', className: 'bg-danger-soft text-danger' },
};

function Rows({ job }: { job: ImportDetail }) {
  const [filter, setFilter] = useState<RowFilter>('all');
  const [page, setPage] = useState(1);
  const rows = useImportRows(job.id, filter, page, true);
  const pages = rows.data ? Math.max(1, Math.ceil(rows.data.total / rows.data.pageSize)) : 1;
  const c = job.counts!;
  return (
    <section aria-labelledby="rows-title" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h3 id="rows-title" className="font-semibold">
          Preview
        </h3>
        <SelectField
          label="Show"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as RowFilter);
            setPage(1);
          }}
        >
          <option value="all">All rows ({c.total})</option>
          <option value="ready">Ready ({c.ready})</option>
          <option value="duplicate">Duplicates ({c.duplicates})</option>
          <option value="error">Left out ({c.errors})</option>
          <option value="warning">With remarks ({c.warnings})</option>
        </SelectField>
      </div>
      {rows.isPending && <p className="text-muted">Loading the preview…</p>}
      {rows.error && <Alert tone="danger">{rows.error.message}</Alert>}
      {rows.data?.items.length === 0 && <p className="text-muted">No rows here.</p>}
      <ul className="divide-y divide-border">
        {rows.data?.items.map((r) => (
          <li key={r.rowNumber} className="space-y-1 py-3">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 break-words">
                <span className="mr-2 text-sm text-muted">
                  <span className="sr-only">Row </span>
                  {r.rowNumber}
                </span>
                <span lang="de" className="font-semibold">
                  {r.article && `${r.article} `}
                  {r.german || '(empty)'}
                </span>
                {r.plural && (
                  <span className="text-muted">
                    {' '}
                    (Pl. <span lang="de">{r.plural}</span>)
                  </span>
                )}
                <span className="block">{r.english || '(empty)'}</span>
                {r.example && (
                  <span lang="de" className="block text-sm text-muted">
                    {r.example}
                  </span>
                )}
                {r.hasImage && <span className="block text-sm text-muted">With picture</span>}
              </p>
              <span
                className={cn(
                  'shrink-0 rounded-lg px-2 py-1 text-xs font-medium',
                  STATUS[r.status].className,
                )}
              >
                {STATUS[r.status].label}
              </span>
            </div>
            {r.problems.map((p) => (
              <p key={p} className="text-sm text-muted">
                {p}
              </p>
            ))}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        {pages > 1 && (
          <>
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Back
            </Button>
            <span className="text-sm text-muted">
              Page {page} of {pages}
            </span>
            <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </>
        )}
        {c.errors + c.duplicates + c.warnings > 0 && (
          <a className={linkButton} href={`/api/imports/${job.id}/report`} download>
            Download report (CSV)
          </a>
        )}
      </div>
    </section>
  );
}

function CommitForm({ job, blocked }: { job: ImportDetail; blocked: boolean }) {
  const decks = useDecks();
  const { create } = useDeckMutations();
  const { commit } = useImportActions(job.id);
  const [chosen, setChosen] = useState<string>();
  const [name, setName] = useState(job.filename.replace(/\.[a-z0-9]+$/i, '').slice(0, 80));
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [importHistory, setImportHistory] = useState(false);
  const [error, setError] = useState<string>();

  const deckId = chosen ?? decks.data?.[0]?.id ?? NEW_DECK;
  const counts = job.counts!;
  const amount = counts.ready + (skipDuplicates ? 0 : counts.duplicates);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    try {
      let target = deckId;
      if (deckId === NEW_DECK) {
        target = (await create.mutateAsync({ name })).id;
        setChosen(target); // a second try must not create the deck again
      }
      await commit.mutateAsync({ deckId: target, skipDuplicates, importHistory });
    } catch (err) {
      setError(messageOf(err, 'The import could not be started. Check your connection.'));
    }
  }

  if (decks.isPending) return <p className="text-muted">Loading your decks…</p>;
  if (decks.error) return <Alert tone="danger">{decks.error.message}</Alert>;
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <h3 className="font-semibold">Import into</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Deck" value={deckId} onChange={(e) => setChosen(e.target.value)}>
          {decks.data.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
          <option value={NEW_DECK}>New deck…</option>
        </SelectField>
        {deckId === NEW_DECK && (
          <TextField
            label="Name of the new deck"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </div>
      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          className="size-5"
          checked={skipDuplicates}
          onChange={(e) => setSkipDuplicates(e.target.checked)}
        />
        Skip words I already have
      </label>
      {job.reviews > 0 && (
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="size-5"
            checked={importHistory}
            onChange={(e) => setImportHistory(e.target.checked)}
          />
          Also import my Anki review history ({count(job.reviews, 'review')})
        </label>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      <Button
        type="submit"
        size="lg"
        disabled={blocked || amount === 0}
        loading={commit.isPending || create.isPending}
      >
        Import {count(amount, 'note')}
      </Button>
      {blocked && <p className="text-sm text-muted">Update the preview first.</p>}
    </form>
  );
}

function Working({ job }: { job: ImportDetail }) {
  const { done, total } = job.progress;
  return (
    <div role="status" className="space-y-2">
      <p>{job.status === 'pending' ? 'Waiting to start…' : 'Working on your file…'}</p>
      <progress
        className="h-2 w-full accent-accent"
        aria-label="Import progress"
        {...(total > 0 ? { value: done, max: total } : {})}
      />
      <p className="text-sm text-muted">You can leave this page. The import continues.</p>
    </div>
  );
}

function Result({ job }: { job: ImportDetail }) {
  const r = job.result!;
  return (
    <Alert tone="success" className="space-y-1">
      <p className="font-medium">{count(r.imported, 'note')} imported.</p>
      <p>
        {[
          r.images > 0 && count(r.images, 'picture'),
          r.reviews > 0 && count(r.reviews, 'review'),
          r.duplicates > 0 && `${count(r.duplicates, 'duplicate')} skipped`,
          r.errors > 0 && `${count(r.errors, 'row')} left out`,
          r.reviewsSkipped > 0 &&
            `${count(r.reviewsSkipped, 'review')} left out (the direction of their cards is unclear)`,
        ]
          .filter(Boolean)
          .join(', ')}
      </p>
      <Link to="/decks" className="inline-flex min-h-11 items-center font-medium underline">
        Open decks
      </Link>
    </Alert>
  );
}

export function ImportReview({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useImport(id);
  const { remap, remove } = useImportActions(id);
  const invalidateContent = useInvalidateContent();
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string>();
  const status = query.data?.status;

  useEffect(() => {
    if (status === 'committed') void invalidateContent();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per status change
  }, [status]);

  if (query.isPending)
    return (
      <Card>
        <p className="text-muted">Loading the import…</p>
      </Card>
    );
  if (!query.data)
    return (
      <Card className="space-y-4">
        <Alert tone="danger">{messageOf(query.error, 'The import could not be loaded.')}</Alert>
        <div className="flex gap-3">
          <Button onClick={() => query.refetch()}>Try again</Button>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </Card>
    );

  const job = query.data;
  const finished = job.status === 'committed' || job.status === 'failed';
  const discard = async () => {
    try {
      if (!finished) await remove.mutateAsync();
      onClose();
    } catch (err) {
      setError(messageOf(err, 'The import could not be discarded.'));
    }
  };

  return (
    <Card className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="min-w-0 text-lg font-semibold break-words">{job.filename}</h2>
        {!isBusy(job) && (
          <Button variant="ghost" onClick={discard} loading={remove.isPending}>
            {finished ? 'Close' : 'Discard'}
          </Button>
        )}
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {job.error && <Alert tone="danger">{job.error}</Alert>}
      {isBusy(job) && <Working job={job} />}
      {job.status === 'committed' && job.result && <Result job={job} />}
      {job.status === 'staged' && job.counts && (
        <>
          <Alert tone="info">
            Nothing is saved yet. {job.counts.ready} ready,{' '}
            {count(job.counts.duplicates, 'duplicate')}, {job.counts.errors} left out.
          </Alert>
          {job.recordings > 0 && (
            <Alert tone="warning">
              {count(job.recordings, 'note has', 'notes have')} a recording. Recordings are not
              imported, because their speaker and licence are unknown and they could be
              computer-generated. You can add a verified human recording to each note later.
            </Alert>
          )}
          {job.notices.map((n) => (
            <Alert key={n} tone="warning">
              {n}
            </Alert>
          ))}
          <MappingEditor
            job={job}
            saving={remap.isPending}
            error={
              remap.error ? messageOf(remap.error, 'The preview could not be updated.') : undefined
            }
            onDirtyChange={setDirty}
            onApply={(body) => remap.mutate(body, { onSuccess: () => setDirty(false) })}
          />
          <Rows job={job} />
          <CommitForm job={job} blocked={dirty} />
        </>
      )}
    </Card>
  );
}
