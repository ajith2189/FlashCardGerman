import { useEffect, useRef } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { StudyReminder } from '@/features/offline/study-reminder';
import { OfflineStatus } from '@/features/offline/sync-status';
import { useMe, useSettings } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/cn';
import { APP_NAME } from '@/lib/config';

const nav = [
  { to: '/', label: 'Home', icon: '⌂', end: true },
  { to: '/decks', label: 'Decks', icon: '▤' },
  { to: '/study', label: 'Study', icon: '◉' },
  { to: '/practice', label: 'Practice', icon: '✎' },
  { to: '/add', label: 'Add', icon: '+' },
  { to: '/stats', label: 'Stats', icon: '▥' },
  { to: '/settings', label: 'Settings', icon: '⚙' },
];

/**
 * App shell. iPad landscape / desktop: a calm left sidebar. Portrait / phone: a bottom tab bar
 * that respects the safe-area inset (home indicator).
 */
export function AppLayout() {
  const me = useMe();
  const { pathname } = useLocation();
  const studying = pathname.startsWith('/study');
  const main = useRef<HTMLElement>(null);
  const shownPath = useRef(pathname);
  // A link inside the page disappears with it. Without this the focus would start again at the top of the document.
  useEffect(() => {
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    if (document.activeElement === document.body) main.current?.focus({ preventScroll: true });
  }, [pathname]);
  const settings = useSettings(Boolean(me.data));
  useTheme(settings.data?.theme);

  return (
    <div className="min-h-dvh pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] lg:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded-lg focus:bg-surface focus:p-2"
      >
        Skip to content
      </a>
      <aside
        className="hidden w-64 shrink-0 border-r border-border px-4 py-6 lg:block"
        style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
      >
        <p className="mb-8 px-3 text-lg font-semibold tracking-tight">{APP_NAME}</p>
        <nav aria-label="Main" className="space-y-1">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex min-h-11 items-center gap-3 rounded-xl px-3 font-medium transition-colors',
                  isActive
                    ? 'bg-accent-soft text-text'
                    : 'text-muted hover:bg-surface-muted hover:text-text',
                )
              }
            >
              <span aria-hidden className="w-5 text-center">
                {item.icon}
              </span>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <main
        id="main"
        ref={main}
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl px-4 pb-28 focus:outline-none sm:px-6 lg:pb-10"
        style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
      >
        <OfflineStatus />
        {!studying && <StudyReminder />}
        <Outlet />
      </main>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-7 border-t border-border bg-surface/95 backdrop-blur lg:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {nav.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'flex min-h-14 flex-col items-center justify-center gap-0.5 text-[0.6875rem] font-medium sm:text-xs',
                isActive ? 'text-accent' : 'text-muted',
              )
            }
          >
            <span aria-hidden className="text-lg leading-none">
              {item.icon}
            </span>
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
