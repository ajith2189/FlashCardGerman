import { useEffect, useRef } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { PageHeader } from '@/components/ui/card';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';

export function SettingsPage() {
  const me = useMe();
  const tabs = [
    { to: '/settings', label: 'Study & display', end: true },
    { to: '/settings/boosters', label: 'Learning tools' },
    { to: '/settings/account', label: 'Account & security' },
    { to: '/settings/offline', label: 'Offline' },
    { to: '/settings/data', label: 'Import & export' },
    { to: '/sources', label: 'Sources & licences' },
    ...(me.data?.role === 'admin'
      ? [
          { to: '/settings/ai', label: 'AI providers' },
          { to: '/settings/invites', label: 'Invites' },
        ]
      : []),
  ];
  // On a phone the row scrolls: bring the open section into view, without moving the page itself.
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    const row = nav.current;
    const open = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !open) return;
    const [r, o] = [row.getBoundingClientRect(), open.getBoundingClientRect()];
    row.scrollLeft += o.left - r.left - (r.width - o.width) / 2;
  }, [pathname, tabs.length]);
  return (
    <div>
      <PageHeader title="Settings" />
      <nav
        ref={nav}
        aria-label="Settings sections"
        className="-mx-1 mb-6 flex gap-2 overflow-x-auto p-1 sm:flex-wrap"
      >
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) =>
              cn(
                'inline-flex min-h-11 shrink-0 items-center rounded-xl px-4 text-sm font-medium',
                isActive ? 'bg-accent-soft text-text' : 'text-muted hover:bg-surface-muted',
              )
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
