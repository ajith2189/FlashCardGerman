import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { NoteList } from '@gvs/shared';
import { GermanNoun } from '@/components/ui/article';
import { Card } from '@/components/ui/card';
import { useRecommendationPreview } from '@/features/stats/api';
import { api } from '@/lib/api';

type Word = { id: string; german: string; english: string; article: 'der' | 'die' | 'das' | null };

/** Both lists are extras: while they load, or when they cannot be loaded, the dashboard simply does without them. */
export function RecentWords({ colored }: { colored: boolean }) {
  const recent = useQuery({
    // Starts like the word lists of the decks, so every change of a word refreshes it.
    queryKey: ['notes', 'dashboard'],
    queryFn: () => api<NoteList>('GET', '/api/notes?sort=recent&pageSize=4'),
    retry: false,
  });
  if (!recent.data || recent.data.items.length === 0) return null;
  return (
    <WordCard
      title="Recently added or changed"
      words={recent.data.items}
      colored={colored}
      to={(w) => `/notes/${w.id}`}
      more={{ to: '/decks', label: 'All decks' }}
    />
  );
}

export function WordIdeas({ colored }: { colored: boolean }) {
  const ideas = useRecommendationPreview(true);
  if (!ideas.data || ideas.data.items.length === 0) return null;
  return (
    <WordCard
      title="Ideas for new words"
      words={ideas.data.items}
      colored={colored}
      to={() => '/stats/ideas'}
      more={{ to: '/stats/ideas', label: 'See all ideas' }}
    />
  );
}

function WordCard({
  title,
  words,
  colored,
  to,
  more,
}: {
  title: string;
  words: Word[];
  colored: boolean;
  to: (w: Word) => string;
  more: { to: string; label: string };
}) {
  return (
    <Card role="region" aria-label={title} className="min-w-0 space-y-2 md:only:col-span-2">
      <h2 className="text-sm text-muted">{title}</h2>
      <ul className="divide-y divide-border">
        {words.map((w) => (
          <li key={w.id}>
            <Link to={to(w)} className="block min-h-14 rounded-lg px-1 py-2 hover:bg-surface-muted">
              <span className="block truncate">
                {w.article ? (
                  <GermanNoun article={w.article} word={w.german} colored={colored} />
                ) : (
                  <span lang="de" className="font-semibold">
                    {w.german}
                  </span>
                )}
              </span>
              <span className="block truncate text-sm text-muted">{w.english}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Link to={more.to} className="inline-flex min-h-11 items-center font-medium underline">
        {more.label}
      </Link>
    </Card>
  );
}
