import { Link } from 'react-router';
import { Card } from '@/components/ui/card';
import { GermanNoun } from '@/components/ui/article';
import { useMe, useSettings } from '@/lib/auth';

function greeting(date = new Date()) {
  const h = date.getHours();
  return h < 11 ? 'Guten Morgen' : h < 18 ? 'Guten Tag' : 'Guten Abend';
}

/** Minimal, calm dashboard. Real numbers arrive with study (Phase 3) and statistics (Phase 7). */
export function DashboardPage() {
  const me = useMe();
  const settings = useSettings();
  const firstName = me.data?.name.split(' ')[0] ?? '';

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <p className="text-muted" lang="de">
          {greeting()}, {firstName}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Ready for today’s German?</h1>
      </header>

      <Card className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="text-sm text-muted">Today</p>
          <p className="text-lg">No cards yet. Add your first words to start studying.</p>
        </div>
        <Link
          to="/add"
          className="inline-flex min-h-14 items-center justify-center rounded-xl bg-accent px-6 font-medium text-accent-contrast hover:bg-accent-hover"
        >
          Add vocabulary
        </Link>
      </Card>

      <Card>
        <p className="mb-3 text-sm text-muted">Article colours preview</p>
        <p className="space-x-4 text-xl">
          <GermanNoun article="der" word="Tisch" colored={settings.data?.articleColors ?? true} />
          <GermanNoun article="die" word="Lampe" colored={settings.data?.articleColors ?? true} />
          <GermanNoun article="das" word="Brot" colored={settings.data?.articleColors ?? true} />
        </p>
      </Card>
    </div>
  );
}
