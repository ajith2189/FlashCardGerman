import { NavLink, Navigate, Route, Routes } from 'react-router';
import { PageHeader } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { Overview } from './overview';
import { Recommendations } from './recommendations';

const TABS = [
  { to: '/stats', label: 'Statistics', end: true },
  { to: '/stats/ideas', label: 'Word ideas' },
];

/** Mounted at /stats/*: statistics from the review log, and recommended words under /stats/ideas. */
export function StatsPage() {
  return (
    <div>
      <PageHeader title="Your progress" />
      <nav aria-label="Progress" className="mb-6 flex gap-2 border-b border-border">
        {TABS.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) =>
              cn(
                '-mb-px flex min-h-11 items-center border-b-2 px-3 font-medium',
                isActive ? 'border-accent' : 'border-transparent text-muted hover:text-text',
              )
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<Overview />} />
        <Route path="ideas" element={<Recommendations />} />
        <Route path="*" element={<Navigate to="/stats" replace />} />
      </Routes>
    </div>
  );
}
