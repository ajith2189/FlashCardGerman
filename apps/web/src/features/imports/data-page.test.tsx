import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { DataSettings } from './data-page';
import { checkFile } from './imports-api';
import type { ImportDetail, PreviewRow } from './imports-api';
import { assignField } from './mapping-editor';

const job = (over: Partial<ImportDetail> = {}): ImportDetail => ({
  id: 'j1',
  type: 'csv',
  status: 'staged',
  filename: 'words.csv',
  rowCount: 2,
  errorCount: 1,
  error: null,
  createdAt: new Date().toISOString(),
  progress: { done: 2, total: 2 },
  types: [{ id: 'csv', name: 'Columns', fields: ['Deutsch', 'English', 'Mehrzahl'], notes: 2 }],
  mapping: { german: 0, english: 1, hasHeader: true },
  source: { delimiter: ',', encoding: 'utf-8' },
  counts: { total: 3, ready: 1, duplicates: 1, errors: 1, warnings: 0 },
  notices: [],
  recordings: 0,
  reviews: 0,
  result: null,
  ...over,
});
const row: PreviewRow = {
  rowNumber: 2,
  german: 'Brot',
  english: 'bread',
  article: 'das',
  plural: null,
  example: null,
  hasImage: false,
  status: 'ready',
  problems: ['No plural in the file.'],
};

type Handler = (body: unknown, url: string) => unknown;
function setup(path: string, handlers: Record<string, Handler>) {
  const calls: { key: string; url: string; body: unknown }[] = [];
  const routes: Record<string, Handler> = {
    'GET /api/decks': () => [{ id: 'd1', name: 'German A1' }],
    'GET /api/imports': () => [],
    'GET /api/imports/j1/rows': () => ({ items: [row], total: 1, pageSize: 20 }),
    ...handlers,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const key = `${init.method ?? 'GET'} ${url.split('?')[0]}`;
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
      calls.push({ key, url, body });
      const result = routes[key]?.(body, url);
      if (result instanceof Response) return result;
      return Response.json(result ?? { title: 'Not Found' }, { status: result ? 200 : 404 });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <DataSettings />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}
const open = '/settings/data?import=j1';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('helpers', () => {
  it('recognises the file type and refuses others', () => {
    expect(checkFile({ name: 'A.APKG', size: 1 })).toBe('apkg');
    expect(checkFile({ name: 'a.tsv', size: 1 })).toBe('csv');
    expect(checkFile({ name: 'a.exe', size: 1 })).toHaveProperty('error');
    expect(checkFile({ name: 'a.csv', size: 0 })).toHaveProperty('error');
    expect(checkFile({ name: 'a.csv', size: 11 * 1024 * 1024 })).toHaveProperty('error');
  });

  it('swaps German and English instead of mapping both to one column', () => {
    expect(assignField({ german: 0, english: 1 }, 'german', 1)).toEqual({ german: 1, english: 0 });
    expect(assignField({ german: 0, english: 1, plural: 2 }, 'plural', undefined)).toEqual({
      german: 0,
      english: 1,
    });
  });
});

describe('DataSettings', () => {
  it('uploads a file and shows the dry run', async () => {
    const calls = setup('/settings/data', {
      'POST /api/imports': () => job({ status: 'pending', counts: null }),
      'GET /api/imports/j1': () => job(),
    });
    const file = new File(['a,b'], 'words.csv', { type: 'text/csv' });
    await userEvent.upload(await screen.findByLabelText('File to import'), file);
    expect(await screen.findByText(/Nothing is saved yet/)).toBeInTheDocument();
    const upload = calls.find((c) => c.key === 'POST /api/imports')!;
    expect(upload.url).toContain('type=csv&filename=words.csv');
    expect(upload.body).toBe(file);
    expect(await screen.findByText('No plural in the file.')).toBeInTheDocument();
  });

  it('refuses an unknown file without uploading, and shows server errors', async () => {
    const calls = setup('/settings/data', {
      'POST /api/imports': () =>
        Response.json({ detail: 'This is not an Anki package (.apkg).' }, { status: 400 }),
    });
    const input = await screen.findByLabelText('File to import');
    await userEvent.upload(input, new File(['x'], 'photo.heic'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Choose an Anki package/);
    expect(calls.some((c) => c.key.startsWith('POST'))).toBe(false);
    await userEvent.upload(input, new File(['x'], 'deck.apkg'));
    expect(await screen.findByText(/This is not an Anki package/)).toBeInTheDocument();
  });

  it('blocks the import until a changed mapping is applied', async () => {
    const calls = setup(open, {
      'GET /api/imports/j1': () => job(),
      'PUT /api/imports/j1/mapping': () => job({ status: 'pending' }),
    });
    const importButton = await screen.findByRole('button', { name: 'Import 1 note' });
    expect(importButton).toBeEnabled();
    await userEvent.selectOptions(screen.getByLabelText('Plural'), 'Mehrzahl');
    expect(importButton).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Update preview' }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === 'PUT /api/imports/j1/mapping')?.body).toEqual({
        mapping: { german: 0, english: 1, plural: 2, hasHeader: true },
        source: { delimiter: ',', encoding: 'utf-8' },
      }),
    );
  });

  it('commits into the chosen deck and reports the result', async () => {
    let current = job({ reviews: 7 });
    const calls = setup(open, {
      'GET /api/imports/j1': () => current,
      'POST /api/imports/j1/commit': () => {
        current = job({
          status: 'committed',
          result: {
            imported: 2,
            duplicates: 0,
            errors: 1,
            images: 0,
            reviews: 7,
            reviewsSkipped: 0,
          },
        });
        return job({ status: 'running' });
      },
    });
    await userEvent.click(await screen.findByLabelText('Skip words I already have'));
    await userEvent.click(screen.getByLabelText(/review history \(7 reviews\)/));
    await userEvent.click(screen.getByRole('button', { name: 'Import 2 notes' }));
    expect(await screen.findByLabelText('Import progress')).toBeInTheDocument();
    expect(await screen.findByText('2 notes imported.', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(calls.find((c) => c.key.endsWith('/commit'))?.body).toEqual({
      deckId: 'd1',
      skipDuplicates: false,
      importHistory: true,
    });
  });

  it('creates a new deck once, even when the import has to be started again', async () => {
    let attempts = 0;
    const calls = setup(open, {
      'GET /api/imports/j1': () => job(),
      'POST /api/decks': () => ({ id: 'd2', name: 'words' }),
      'GET /api/decks': () => [],
      'POST /api/imports/j1/commit': () =>
        ++attempts === 1
          ? Response.json({ detail: 'Busy' }, { status: 503 })
          : job({ status: 'running' }),
    });
    const button = await screen.findByRole('button', { name: 'Import 1 note' });
    expect(screen.getByLabelText('Name of the new deck')).toHaveValue('words');
    await userEvent.click(button);
    expect(await screen.findByText('Busy')).toBeInTheDocument();
    await userEvent.click(button);
    await waitFor(() => expect(attempts).toBe(2));
    expect(calls.filter((c) => c.key === 'POST /api/decks')).toHaveLength(1);
  });

  it('says that recordings are not imported, and shows failures', async () => {
    setup(open, { 'GET /api/imports/j1': () => job({ recordings: 4 }) });
    expect(await screen.findByText(/could be computer-generated/)).toBeInTheDocument();
    cleanup();
    setup(open, {
      'GET /api/imports/j1': () =>
        job({ status: 'failed', counts: null, error: 'The file is damaged.' }),
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('The file is damaged.');
    expect(screen.queryByRole('button', { name: /^Import/ })).not.toBeInTheDocument();
  });

  it('builds the export links for the chosen deck', async () => {
    setup('/settings/data', {});
    const select = await screen.findByLabelText('What to export');
    await within(select).findByRole('option', { name: 'German A1' });
    await userEvent.selectOptions(select, 'German A1');
    expect(screen.getByRole('link', { name: 'CSV for spreadsheets' })).toHaveAttribute(
      'href',
      '/api/exports/csv?deckId=d1',
    );
    expect(screen.getByRole('link', { name: 'Download backup' })).toHaveAttribute(
      'href',
      '/api/exports/backup',
    );
  });
});
