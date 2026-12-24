import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ImportCommit, ImportJob, Problem } from '@gvs/shared';
import { api, ApiError } from '@/lib/api';

/** Fields an imported column can be mapped to. German and English are required. */
export type FieldKey =
  | 'german'
  | 'english'
  | 'article'
  | 'plural'
  | 'example'
  | 'exampleEnglish'
  | 'image'
  | 'audio'
  | 'tags'
  | 'licence';
export type FieldMap = { german: number; english: number } & Partial<Record<FieldKey, number>>;
export type CsvMapping = FieldMap & { hasHeader: boolean };
export type AnkiMapping = { noteTypes: Record<string, FieldMap | null> };
export interface CsvSource {
  delimiter: string;
  encoding: string;
}

export interface ImportDetail extends ImportJob {
  progress: { done: number; total: number };
  types: { id: string; name: string; fields: string[]; notes: number }[];
  mapping: CsvMapping | AnkiMapping | null;
  source: CsvSource | null;
  counts: {
    total: number;
    ready: number;
    duplicates: number;
    errors: number;
    warnings: number;
  } | null;
  notices: string[];
  recordings: number;
  reviews: number;
  result: {
    imported: number;
    duplicates: number;
    errors: number;
    images: number;
    reviews: number;
    reviewsSkipped: number;
  } | null;
}

export interface PreviewRow {
  rowNumber: number;
  german: string;
  english: string;
  article: string | null;
  plural: string | null;
  example: string | null;
  hasImage: boolean;
  status: 'ready' | 'duplicate' | 'error';
  problems: string[];
}
export type RowFilter = 'all' | 'ready' | 'duplicate' | 'error' | 'warning';

const listKey = ['imports'] as const;
const jobKey = (id: string) => ['imports', 'job', id] as const;
const rowsKey = (id: string) => ['imports', 'rows', id] as const;

export const isBusy = (job: Pick<ImportJob, 'status'>) =>
  job.status === 'pending' || job.status === 'running';

const MB = 1024 * 1024;

/** The import type by file name, or a message for the user. */
export function checkFile(
  file: Pick<File, 'name' | 'size'>,
): ImportJob['type'] | { error: string } {
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
  const type = ['apkg', 'colpkg'].includes(ext)
    ? 'apkg'
    : ['csv', 'tsv', 'txt'].includes(ext)
      ? 'csv'
      : null;
  if (!type) return { error: 'Choose an Anki package (.apkg) or a CSV file (.csv, .tsv, .txt).' };
  if (file.size === 0) return { error: 'This file is empty.' };
  const limit = type === 'apkg' ? 100 : 10;
  if (file.size > limit * MB) return { error: `This file is larger than ${limit} MB.` };
  return type;
}

/** The one upload that is not JSON: the file itself is the request body. */
async function uploadFile(file: File, type: ImportJob['type']): Promise<ImportDetail> {
  const query = new URLSearchParams({ type, filename: file.name });
  const res = await fetch(`/api/imports?${query}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/octet-stream', Accept: 'application/json' },
    body: file,
  });
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data as Partial<Problem>);
  return data as ImportDetail;
}

export function useUpload() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ file, type }: { file: File; type: ImportJob['type'] }) => uploadFile(file, type),
    onSuccess: (job) => {
      qc.setQueryData(jobKey(job.id), job);
      return qc.invalidateQueries({ queryKey: listKey, exact: true });
    },
  });
}

export const useImportList = () =>
  useQuery({ queryKey: listKey, queryFn: () => api<ImportJob[]>('GET', '/api/imports') });

export const useImport = (id: string) =>
  useQuery({
    queryKey: jobKey(id),
    queryFn: () => api<ImportDetail>('GET', `/api/imports/${id}`),
    refetchInterval: (q) => (q.state.data && isBusy(q.state.data) ? 800 : false),
  });

export const useImportRows = (id: string, filter: RowFilter, page: number, enabled: boolean) =>
  useQuery({
    queryKey: [...rowsKey(id), filter, page],
    queryFn: () =>
      api<{ items: PreviewRow[]; total: number; pageSize: number }>(
        'GET',
        `/api/imports/${id}/rows?filter=${filter}&page=${page}&pageSize=20`,
      ),
    placeholderData: keepPreviousData,
    enabled,
  });

export function useImportActions(id: string) {
  const qc = useQueryClient();
  const refresh = (job: ImportDetail) => {
    qc.setQueryData(jobKey(id), job);
    // Shown again only after the server has staged the rows anew.
    qc.removeQueries({ queryKey: rowsKey(id) });
  };
  return {
    remap: useMutation({
      mutationFn: (body: { mapping: CsvMapping | AnkiMapping; source?: CsvSource }) =>
        api<ImportDetail>('PUT', `/api/imports/${id}/mapping`, body),
      onSuccess: refresh,
    }),
    commit: useMutation({
      mutationFn: (body: ImportCommit & { importHistory: boolean }) =>
        api<ImportDetail>('POST', `/api/imports/${id}/commit`, body),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: () => api('DELETE', `/api/imports/${id}`),
      onSuccess: () => qc.invalidateQueries({ queryKey: listKey, exact: true }),
    }),
  };
}
