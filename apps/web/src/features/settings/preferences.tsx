import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RATINGS, userSettingsSchema } from '@gvs/shared';
import type { UserSettings } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { SelectField, TextField } from '@/components/ui/field';
import { api } from '@/lib/api';
import { settingsKey, useSettings } from '@/lib/auth';
import { PersonalSchedule } from './personal-schedule';

const ratingLabel: Record<(typeof RATINGS)[number], string> = {
  again: 'Again',
  hard: 'Hard',
  good: 'Good',
  easy: 'Easy',
};

export function PreferencesSettings() {
  const settings = useSettings();
  const qc = useQueryClient();
  const form = useForm({ resolver: zodResolver(userSettingsSchema) });
  const { errors } = form.formState;

  useEffect(() => {
    // Edits that are not saved yet stay when another card on this page changes the settings.
    if (settings.data) form.reset(settings.data, { keepDirtyValues: true });
  }, [settings.data, form]);

  const save = useMutation({
    mutationFn: (values: UserSettings) => api<UserSettings>('PATCH', '/api/me/settings', values),
    onSuccess: (data) => {
      qc.setQueryData(settingsKey, data);
      form.reset(data);
    },
  });

  if (settings.isPending) return <p className="text-muted">Loading…</p>;
  if (settings.error) return <Alert tone="danger">{settings.error.message}</Alert>;

  const num = { valueAsNumber: true } as const;

  return (
    <div className="space-y-6">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-6" noValidate>
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">Study</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="New cards per day"
              type="number"
              inputMode="numeric"
              min={0}
              max={500}
              error={errors.newCardsPerDay?.message}
              {...form.register('newCardsPerDay', num)}
            />
            <TextField
              label="Reviews per day"
              type="number"
              inputMode="numeric"
              min={0}
              max={5000}
              error={errors.reviewsPerDay?.message}
              {...form.register('reviewsPerDay', num)}
            />
            <TextField
              label="Desired retention"
              type="number"
              step={0.01}
              min={0.7}
              max={0.99}
              inputMode="decimal"
              hint="FSRS target recall probability. 0.90 is a good default."
              error={errors.desiredRetention?.message}
              {...form.register('desiredRetention', num)}
            />
            <TextField
              label="New day starts at (hour)"
              type="number"
              min={0}
              max={23}
              inputMode="numeric"
              hint="Default 4 (04:00 in your time zone)."
              error={errors.dayStartHour?.message}
              {...form.register('dayStartHour', num)}
            />
            <TextField
              label="Time zone"
              autoCapitalize="none"
              error={errors.timeZone?.message}
              {...form.register('timeZone')}
            />
            <TextField
              label="Leech threshold (lapses)"
              type="number"
              min={3}
              max={30}
              inputMode="numeric"
              error={errors.leechThreshold?.message}
              {...form.register('leechThreshold', num)}
            />
          </div>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">Swipe gestures</h2>
          <p className="text-sm text-muted">“Previous card” is always a button, never a swipe.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Swipe left" {...form.register('swipeLeft')}>
              {RATINGS.map((r) => (
                <option key={r} value={r}>
                  {ratingLabel[r]}
                </option>
              ))}
            </SelectField>
            <SelectField label="Swipe right" {...form.register('swipeRight')}>
              {RATINGS.map((r) => (
                <option key={r} value={r}>
                  {ratingLabel[r]}
                </option>
              ))}
            </SelectField>
          </div>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">Cards & display</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Card front" {...form.register('frontLayout')}>
              <option value="image_english">Image + English</option>
              <option value="english_only">English only</option>
              <option value="image_only">Image only</option>
            </SelectField>
            <SelectField label="Theme" {...form.register('theme')}>
              <option value="system">Match device</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </SelectField>
            <TextField
              label="Audio speed"
              type="number"
              step={0.05}
              min={0.5}
              max={1.5}
              inputMode="decimal"
              error={errors.audioRate?.message}
              {...form.register('audioRate', num)}
            />
          </div>
          <div className="space-y-3">
            {(
              [
                ['articleColors', 'Article colours (der / die / das)'],
                ['showImages', 'Show images on cards'],
                ['reverseCardsByDefault', 'Create reverse cards (German → English) by default'],
                ['reminders', 'Study reminders'],
                ['keyboardShortcuts', 'Keyboard shortcuts for ratings and answers (1 to 4, Z)'],
                ['practiceAutoNext', 'Practice goes on by itself after a right answer'],
              ] as const
            ).map(([name, label]) => (
              <label key={name} className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5 accent-[var(--accent)]"
                  {...form.register(name)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </Card>

        {save.error && <Alert tone="danger">{save.error.message}</Alert>}
        {save.isSuccess && !form.formState.isDirty && <Alert tone="success">Settings saved.</Alert>}
        <Button type="submit" size="lg" loading={save.isPending} disabled={!form.formState.isDirty}>
          Save settings
        </Button>
      </form>
      <PersonalSchedule settings={settings.data} />
    </div>
  );
}
