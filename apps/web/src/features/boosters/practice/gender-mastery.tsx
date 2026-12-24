import { Link } from 'react-router';
import { GermanNoun } from '@/components/ui/article';
import { Card } from '@/components/ui/card';
import { useGenderMastery, useResults } from './api';
import { LoadError } from './parts';

const percent = (v: number) => `${Math.round(v * 100)}%`;

function Share({
  accuracy,
  answers,
  minimum,
}: {
  accuracy: number | null;
  answers: number;
  minimum: number;
}) {
  return (
    <>
      <span className="block text-2xl font-semibold tabular-nums">
        {accuracy === null ? '–' : percent(accuracy)}
      </span>
      <span className="block text-xs text-muted">
        {accuracy === null
          ? `Not enough data: ${answers} of ${minimum} answers`
          : `${answers} answers`}
      </span>
    </>
  );
}

/** How safely the user knows der, die and das. Only answers of the article trainer count, never card reviews. */
export function GenderMastery({ colored }: { colored: boolean }) {
  const { sent } = useResults();
  const mastery = useGenderMastery(sent);
  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Article mastery</h2>
        <p className="text-sm text-muted">
          Right answers in the article trainer, first tries only. Separate from your review
          statistics.
        </p>
      </div>
      {mastery.isPending ? (
        <p className="text-muted">Loading…</p>
      ) : mastery.isError ? (
        <LoadError error={mastery.error} onRetry={mastery.refetch} />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl bg-surface-muted p-3">
              <dt className="text-sm font-medium">All</dt>
              <dd>
                <Share {...mastery.data.overall} minimum={mastery.data.minimum.overall} />
              </dd>
            </div>
            {mastery.data.articles.map((a) => (
              <div key={a.article} className="rounded-xl bg-surface-muted p-3">
                <dt lang="de" className="text-sm font-medium">
                  {a.article}
                </dt>
                <dd>
                  <Share {...a} minimum={mastery.data.minimum.perArticle} />
                </dd>
              </div>
            ))}
          </dl>
          {mastery.data.oftenWrong.length > 0 && (
            <section aria-label="Most often wrong">
              <h3 className="text-sm font-medium text-muted">Most often wrong</h3>
              <ul>
                {mastery.data.oftenWrong.map((w) => (
                  <li key={w.noteId}>
                    <Link
                      to={`/notes/${w.noteId}`}
                      className="flex min-h-11 flex-wrap items-center gap-x-2"
                    >
                      <GermanNoun article={w.article} word={w.german} colored={colored} />
                      <span className="text-muted">{w.english}</span>
                      <span className="ml-auto text-sm text-muted">
                        wrong {w.wrong} of {w.answers}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Card>
  );
}
