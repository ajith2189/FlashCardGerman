import { useId, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { ImportJob } from '@gvs/shared';
import { Alert, Card } from '@/components/ui/card';
import { SelectField } from '@/components/ui/field';
import { ApiError } from '@/lib/api';
import { useDecks } from '@/lib/decks';
import { ImportReview, linkButton } from './import-review';
import { checkFile, useImportList, useUpload } from './imports-api';

const STATUS: Record<ImportJob['status'], string> = {
  pending: 'Waiting',
  running: 'In progress',
  staged: 'Ready to check',
  committed: 'Imported',
  failed: 'Failed',
};

function UploadCard({ onOpen }: { onOpen: (id: string) => void }) {
  const inputId = useId();
  const upload = useUpload();
  const list = useImportList();
  const [error, setError] = useState<string>();

  async function choose(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    setError(undefined);
    const type = checkFile(file);
    if (typeof type === 'object') setError(type.error);
    else {
      try {
        onOpen((await upload.mutateAsync({ file, type })).id);
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message
            : 'The file could not be uploaded. Check your connection and try again.',
        );
      }
    }
    input.value = ''; // the same file can be chosen again
  }

  return (
    <Card className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Import</h2>
        <p id={`${inputId}-hint`} className="text-muted">
          An Anki package (.apkg, up to 100 MB) or a table (.csv, .tsv or .txt, up to 10 MB). You
          check everything before it is saved.
        </p>
      </div>
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-sm font-medium">
          File to import
        </label>
        {/* No `accept`: file pickers may grey out .apkg, a type they do not know. checkFile() decides. */}
        <input
          id={inputId}
          type="file"
          disabled={upload.isPending}
          aria-describedby={`${inputId}-hint`}
          onChange={(e) => void choose(e.currentTarget)}
          className="block min-h-11 w-full rounded-xl border border-border bg-surface text-sm file:mr-4 file:min-h-11 file:border-0 file:bg-accent file:px-4 file:font-medium file:text-accent-contrast"
        />
      </div>
      {upload.isPending && (
        <p role="status" className="text-muted">
          Uploading…
        </p>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      {list.error && <Alert tone="danger">Earlier imports could not be loaded.</Alert>}
      {list.data && list.data.length > 0 && (
        <section aria-labelledby={`${inputId}-recent`}>
          <h3 id={`${inputId}-recent`} className="mb-1 text-sm font-medium">
            Recent imports
          </h3>
          <ul className="divide-y divide-border">
            {list.data.map((j) => (
              <li key={j.id}>
                <button
                  type="button"
                  onClick={() => onOpen(j.id)}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-1 py-2 text-left hover:bg-surface-muted"
                >
                  <span className="min-w-0 truncate">{j.filename}</span>
                  <span className="shrink-0 text-sm text-muted">{STATUS[j.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  );
}

function ExportCard() {
  const decks = useDecks();
  const [deckId, setDeckId] = useState('');
  const query = deckId ? `?deckId=${encodeURIComponent(deckId)}` : '';
  return (
    <Card className="space-y-6">
      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Export</h2>
          <p className="text-muted">
            Your vocabulary as a file. Sources and licences are included; content from Wiktionary is
            CC BY-SA 4.0.
          </p>
        </div>
        {decks.error && <Alert tone="danger">Your decks could not be loaded.</Alert>}
        <SelectField
          label="What to export"
          className="max-w-sm"
          value={deckId}
          disabled={decks.isPending}
          onChange={(e) => setDeckId(e.target.value)}
        >
          <option value="">All decks</option>
          {decks.data?.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </SelectField>
        <div className="flex flex-wrap gap-3">
          <a className={linkButton} href={`/api/exports/csv${query}`} download>
            CSV for spreadsheets
          </a>
          <a className={linkButton} href={`/api/exports/json${query}`} download>
            JSON
          </a>
          <a className={linkButton} href={`/api/exports/anki${query}`} download>
            Text file for Anki
          </a>
        </div>
      </section>
      <section className="space-y-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Personal backup</h2>
          <p className="text-muted">
            Everything that is yours in one zip file: decks, notes, cards, review history, settings
            and imported pictures. It contains no passwords or keys.
          </p>
        </div>
        <a className={linkButton} href="/api/exports/backup" download>
          Download backup
        </a>
      </section>
    </Card>
  );
}

/** Import and export (/settings/data). The open import is part of the URL, so a reload does not lose it. */
export function DataSettings() {
  const [params, setParams] = useSearchParams();
  const active = params.get('import');
  return (
    <div className="space-y-6">
      {active ? (
        <ImportReview key={active} id={active} onClose={() => setParams({})} />
      ) : (
        <UploadCard onOpen={(id) => setParams({ import: id })} />
      )}
      <ExportCard />
    </div>
  );
}
