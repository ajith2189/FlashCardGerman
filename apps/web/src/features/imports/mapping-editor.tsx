import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { SelectField } from '@/components/ui/field';
import type {
  AnkiMapping,
  CsvMapping,
  CsvSource,
  FieldKey,
  FieldMap,
  ImportDetail,
} from './imports-api';

const LABELS: Record<FieldKey, string> = {
  german: 'German',
  english: 'English',
  article: 'Article (der, die, das)',
  plural: 'Plural',
  example: 'Example sentence (German)',
  exampleEnglish: 'Example translation',
  image: 'Picture',
  audio: 'Recording',
  tags: 'Tags',
  licence: 'Licence or source',
};
const SHARED: FieldKey[] = [
  'german',
  'english',
  'article',
  'plural',
  'example',
  'exampleEnglish',
  'licence',
];
const FIELDS: Record<'csv' | 'apkg', FieldKey[]> = {
  csv: [...SHARED, 'tags'],
  apkg: [...SHARED, 'image', 'audio'],
};

/** Changes one field. German and English swap when one takes the other's column, so they never collide. */
export function assignField<M extends FieldMap>(
  map: M,
  key: FieldKey,
  value: number | undefined,
): M {
  const next: M = { ...map };
  if (value === undefined) delete next[key];
  else {
    (next as FieldMap)[key] = value;
    if (key === 'german' && value === map.english) next.english = map.german;
    if (key === 'english' && value === map.german) next.german = map.english;
  }
  return next;
}

function Fields<M extends FieldMap>({
  type,
  columns,
  map,
  onChange,
}: {
  type: 'csv' | 'apkg';
  columns: string[];
  map: M;
  onChange: (map: M) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {FIELDS[type].map((key) => {
        const required = key === 'german' || key === 'english';
        return (
          <SelectField
            key={key}
            label={LABELS[key]}
            value={map[key] ?? ''}
            onChange={(e) =>
              onChange(
                assignField(map, key, e.target.value === '' ? undefined : Number(e.target.value)),
              )
            }
          >
            {!required && <option value="">Not in the file</option>}
            {columns.map((name, i) => (
              <option key={i} value={i}>
                {name}
              </option>
            ))}
          </SelectField>
        );
      })}
    </div>
  );
}

export function MappingEditor({
  job,
  saving,
  error,
  onDirtyChange,
  onApply,
}: {
  job: ImportDetail;
  saving: boolean;
  error: string | undefined;
  onDirtyChange: (dirty: boolean) => void;
  onApply: (body: { mapping: CsvMapping | AnkiMapping; source?: CsvSource }) => void;
}) {
  const [mapping, setMapping] = useState(job.mapping!);
  const [source, setSource] = useState(job.source);
  const [dirty, setDirty] = useState(false);

  const touch = () => {
    setDirty(true);
    onDirtyChange(true);
  };
  const change = (next: CsvMapping | AnkiMapping) => {
    setMapping(next);
    touch();
  };
  const changeSource = (patch: Partial<CsvSource>) => {
    setSource((s) => (s ? { ...s, ...patch } : s));
    touch();
  };

  return (
    <section aria-labelledby="mapping-title" className="space-y-4">
      <h3 id="mapping-title" className="font-semibold">
        Which field holds what?
      </h3>
      {'noteTypes' in mapping ? (
        job.types.map((t) => {
          const map = mapping.noteTypes[t.id] ?? null;
          const setMap = (next: FieldMap | null) =>
            change({ noteTypes: { ...mapping.noteTypes, [t.id]: next } });
          return (
            <fieldset key={t.id} className="space-y-3 rounded-xl border border-border p-4">
              <legend className="px-1 text-sm font-medium">
                Note type “{t.name}” ({t.notes})
              </legend>
              <label className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={map !== null}
                  disabled={t.fields.length < 2}
                  onChange={(e) => setMap(e.target.checked ? { german: 0, english: 1 } : null)}
                />
                Import these notes
              </label>
              {map && <Fields type="apkg" columns={t.fields} map={map} onChange={setMap} />}
            </fieldset>
          );
        })
      ) : (
        <>
          <Fields type="csv" columns={job.types[0]?.fields ?? []} map={mapping} onChange={change} />
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5"
              checked={mapping.hasHeader}
              onChange={(e) => change({ ...mapping, hasHeader: e.target.checked })}
            />
            The first row holds column names
          </label>
          {source && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <SelectField
                label="Columns are separated by"
                value={source.delimiter}
                onChange={(e) => changeSource({ delimiter: e.target.value })}
              >
                <option value=",">Comma ( , )</option>
                <option value=";">Semicolon ( ; )</option>
                <option value={'\t'}>Tab</option>
                <option value="|">Bar ( | )</option>
              </SelectField>
              <SelectField
                label="Text encoding"
                value={source.encoding}
                onChange={(e) => changeSource({ encoding: e.target.value })}
              >
                <option value="utf-8">UTF-8</option>
                <option value="windows-1252">Windows (Western Europe)</option>
                <option value="utf-16le">UTF-16 LE</option>
                <option value="utf-16be">UTF-16 BE</option>
              </SelectField>
            </div>
          )}
        </>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          disabled={!dirty}
          loading={saving}
          onClick={() => onApply({ mapping, ...(source && { source }) })}
        >
          Update preview
        </Button>
        {dirty && <p className="text-sm text-muted">The preview still shows the old choice.</p>}
      </div>
    </section>
  );
}
