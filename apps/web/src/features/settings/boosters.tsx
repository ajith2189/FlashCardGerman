import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { BoosterSetting, UserSettings } from '@gvs/shared';
import { Alert, Card } from '@/components/ui/card';
import { api } from '@/lib/api';
import { settingsKey, useSettings } from '@/lib/auth';

const groups: { title: string; items: [BoosterSetting, string, string][] }[] = [
  {
    title: 'While studying',
    items: [
      ['typingMode', 'Typing mode', 'Type the German answer instead of only revealing it.'],
      [
        'typingAcceptAscii',
        'Accept ae, oe, ue and ss',
        'When typing, count them as ä, ö, ü and ß.',
      ],
      ['clozeCards', 'Gap cards', 'Make fill-the-gap cards from example sentences.'],
      [
        'separableHighlight',
        'Highlight separable verbs',
        'Mark both parts in example sentences: Ich rufe dich an.',
      ],
      [
        'shadowing',
        'Shadowing',
        'Record yourself next to a native recording. Recordings stay on this device.',
      ],
      ['leechRescue', 'Help with difficult words', 'Extra tools for words you keep forgetting.'],
    ],
  },
  {
    title: 'Practice',
    items: [
      ['articleTrainer', 'Article trainer', 'Quick der, die, das rounds with your own nouns.'],
      ['listeningDrill', 'Listening drill', 'Type what you hear. Human recordings only.'],
      ['confusablePairs', 'Confusable words', 'Compare words you mix up side by side.'],
      ['textReader', 'Text reader', 'Paste a German text and turn unknown words into cards.'],
      ['wordFamilies', 'Word families', 'Show related words and the parts of compound nouns.'],
    ],
  },
  {
    title: 'Progress',
    items: [
      ['weeklyReport', 'Weekly report', 'A short summary of your week on the home page.'],
      ['streakRestDay', 'One rest day per week', 'A day off does not break your streak.'],
    ],
  },
];

export function BoosterSettings() {
  const settings = useSettings();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (patch: Partial<UserSettings>) =>
      api<UserSettings>('PATCH', '/api/me/settings', patch),
    // One after the other, so that the answer of an earlier change cannot replace a later one.
    scope: { id: 'booster-settings' },
    onSuccess: (data) => qc.setQueryData(settingsKey, data),
  });
  if (settings.isPending) return <p className="text-muted">Loading…</p>;
  if (settings.error) return <Alert tone="danger">{settings.error.message}</Alert>;

  return (
    <div className="space-y-6">
      <p className="text-muted">Every tool is optional. Changes are saved at once.</p>
      {save.error && <Alert tone="danger">{save.error.message}</Alert>}
      {groups.map((g) => (
        <Card key={g.title} className="space-y-3">
          <h2 className="text-lg font-semibold">{g.title}</h2>
          {g.items.map(([name, label, hint]) => (
            <label key={name} className="flex min-h-11 items-start gap-3">
              <input
                type="checkbox"
                className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
                checked={
                  save.isPending && save.variables[name] !== undefined
                    ? Boolean(save.variables[name])
                    : settings.data[name]
                }
                onChange={(e) => save.mutate({ [name]: e.target.checked })}
              />
              <span>
                {label}
                <span className="block text-sm text-muted">{hint}</span>
              </span>
            </label>
          ))}
        </Card>
      ))}
    </div>
  );
}
