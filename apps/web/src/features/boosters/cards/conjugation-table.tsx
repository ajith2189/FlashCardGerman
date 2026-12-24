import { useQuery } from '@tanstack/react-query';
import { CONJUGATION_PERSONS } from '@gvs/shared';
import type { Conjugation, Note } from '@gvs/shared';
import { Alert } from '@/components/ui/card';
import { api } from '@/lib/api';

function Form({ value }: { value: string | null }) {
  return value ? <span lang="de">{value}</span> : <span className="text-muted">not listed</span>;
}

/** Forms of a verb as the dictionary has them. A form it does not list is shown as missing, never worked out. */
export function ConjugationTable({ note }: { note: Note }) {
  const query = useQuery({
    queryKey: ['note', note.id, 'conjugation', note.version],
    queryFn: () => api<Conjugation>('GET', `/api/boosters/conjugation/${note.id}`),
  });
  if (query.isPending) return <p className="text-sm text-muted">Loading…</p>;
  if (query.error) return <Alert tone="danger">{query.error.message}</Alert>;
  const { table } = query.data;
  if (!table)
    return <p className="text-sm text-muted">The dictionary has no entry for this verb.</p>;

  const incomplete = [...table.present, ...table.preterite].includes(null);
  const key: [string, string | null][] = [
    ['Past tense', table.past],
    ['Participle', table.participle],
    ['Perfect with', table.auxiliary],
    ['With “zu”', table.infinitiveZu],
  ];
  return (
    <div className="space-y-3 text-sm">
      <div className="overflow-x-auto">
        <table className="w-full max-w-lg text-left">
          <thead>
            <tr className="border-b border-border text-muted">
              <th scope="col" className="py-2 pr-3 font-medium">
                Person
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Present
              </th>
              <th scope="col" className="py-2 font-medium">
                Past (preterite)
              </th>
            </tr>
          </thead>
          <tbody>
            {CONJUGATION_PERSONS.map((person, i) => (
              <tr key={person} className="border-b border-border">
                <th scope="row" lang="de" className="py-2 pr-3 font-normal text-muted">
                  {person}
                </th>
                <td className="py-2 pr-3">
                  <Form value={table.present[i]!} />
                </td>
                <td className="py-2">
                  <Form value={table.preterite[i]!} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {key.map(([name, value]) => (
          <div key={name}>
            <dt className="text-muted">{name}</dt>
            <dd>
              <Form value={value} />
            </dd>
          </div>
        ))}
      </dl>
      {incomplete && (
        <p className="text-muted">
          “Not listed” means that the dictionary data does not state the form clearly. Nothing is
          filled in by guessing.
        </p>
      )}
      <p className="text-xs text-muted">
        Source:{' '}
        <a className="underline" href={table.source.url} target="_blank" rel="noreferrer">
          {table.source.name}
        </a>
        , {table.source.licence}. {table.source.attribution}
      </p>
    </div>
  );
}
