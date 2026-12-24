import type { Rating, StudyCard } from '@gvs/shared';
import { formatInterval } from '@/lib/study/format';
import { cn } from '@/lib/cn';

const RATINGS: Array<{ rating: Rating; label: string; key: string; tone: string }> = [
  { rating: 'again', label: 'Again', key: '1', tone: 'border-danger text-danger bg-danger-soft' },
  { rating: 'hard', label: 'Hard', key: '2', tone: 'border-border bg-surface' },
  { rating: 'good', label: 'Good', key: '3', tone: 'border-accent bg-accent-soft' },
  { rating: 'easy', label: 'Easy', key: '4', tone: 'border-border bg-surface' },
];

/** The four rating buttons, each with its predicted next interval. Again stays large and always visible. */
export function RatingBar({
  card,
  now,
  suggested = null,
  onRate,
}: {
  card: StudyCard;
  now: Date;
  /** Marked after a typed answer. Only a hint: nothing is sent until the user chooses. */
  suggested?: Rating | null;
  onRate: (rating: Rating) => void;
}) {
  return (
    <div role="group" aria-label="Rate your answer" className="grid grid-cols-4 gap-2 sm:gap-3">
      {RATINGS.map(({ rating, label, key, tone }) => {
        const interval = formatInterval(card.preview[rating], now);
        return (
          <button
            key={rating}
            type="button"
            onClick={() => onRate(rating)}
            aria-label={`${label}, next review in ${interval}${rating === suggested ? ', suggested' : ''}`}
            aria-keyshortcuts={key}
            className={cn(
              'flex min-h-16 flex-col items-center justify-center rounded-xl border px-1 py-2 font-medium transition-colors select-none hover:brightness-95',
              rating === 'again' && 'min-h-20 text-lg',
              tone,
              rating === suggested && 'ring-2 ring-accent ring-offset-2 ring-offset-bg',
            )}
          >
            <span>{label}</span>
            <span className="text-xs font-normal text-muted" aria-hidden>
              {interval}
            </span>
            {rating === suggested && (
              <span className="text-xs font-semibold" aria-hidden>
                Suggested
              </span>
            )}
            <span className="sr-only">shortcut {key}</span>
          </button>
        );
      })}
    </div>
  );
}
