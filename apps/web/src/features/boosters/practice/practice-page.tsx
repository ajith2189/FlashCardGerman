import { Link, Navigate, Route, Routes } from 'react-router';
import type { BoosterSetting } from '@gvs/shared';
import { Alert, PageHeader } from '@/components/ui/card';
import { useSettings } from '@/lib/auth';
import { useResults } from './api';
import { ArticleTrainer } from './article-trainer';
import { ConfusablePairs } from './confusable-pairs';
import { ConfusableQuiz } from './confusable-quiz';
import { GenderMastery } from './gender-mastery';
import { ListeningDrill } from './listening-drill';
import { BoosterGate, LoadError, textLink } from './parts';

const tiles: { setting: BoosterSetting; to: string; title: string; text: string }[] = [
  {
    setting: 'articleTrainer',
    to: '/practice/articles',
    title: 'Article trainer',
    text: 'der, die or das? Quick rounds with your own nouns.',
  },
  {
    setting: 'listeningDrill',
    to: '/practice/listening',
    title: 'Listening drill',
    text: 'Hear a sentence spoken by a person and type it.',
  },
  {
    setting: 'confusablePairs',
    to: '/practice/confusables',
    title: 'Confusable words',
    text: 'Words you mix up, side by side.',
  },
  {
    setting: 'leechRescue',
    to: '/leeches',
    title: 'Difficult words',
    text: 'Help with words you keep forgetting.',
  },
  {
    setting: 'textReader',
    to: '/reader',
    title: 'Text reader',
    text: 'Paste a German text and find new words in it.',
  },
];

function PracticeHub() {
  const settings = useSettings();
  const { pending } = useResults();
  if (settings.isPending) return <p className="text-muted">Loading…</p>;
  if (settings.isError) return <LoadError error={settings.error} onRetry={settings.refetch} />;
  const offered = tiles.filter((t) => settings.data[t.setting]);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Practice"
        description="Extra exercises with your own words. They never change when your cards are due."
      />
      {pending > 0 && (
        <Alert>
          {pending === 1 ? '1 answer is' : `${pending} answers are`} still waiting to be sent.
        </Alert>
      )}
      {offered.length === 0 ? (
        <Alert>All exercises are switched off.</Alert>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {offered.map((t) => (
            <li key={t.to}>
              <Link
                to={t.to}
                className="block h-full min-h-24 rounded-card bg-surface p-5 shadow-card transition-colors hover:bg-surface-muted"
              >
                <span className="block text-lg font-semibold">{t.title}</span>
                <span className="block text-muted">{t.text}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {settings.data.articleTrainer && <GenderMastery colored={settings.data.articleColors} />}
      <Link to="/settings/boosters" className={textLink}>
        Choose which exercises are offered
      </Link>
    </div>
  );
}

/** /practice and everything below it. */
export function PracticePage() {
  return (
    <Routes>
      <Route index element={<PracticeHub />} />
      <Route
        path="articles"
        element={
          <BoosterGate setting="articleTrainer" title="Article trainer">
            {(settings) => <ArticleTrainer settings={settings} />}
          </BoosterGate>
        }
      />
      <Route
        path="listening"
        element={
          <BoosterGate setting="listeningDrill" title="Listening drill">
            {(settings) => <ListeningDrill settings={settings} />}
          </BoosterGate>
        }
      />
      <Route
        path="confusables"
        element={
          <BoosterGate setting="confusablePairs" title="Confusable words">
            {(settings) => <ConfusablePairs settings={settings} />}
          </BoosterGate>
        }
      />
      <Route
        path="confusables/quiz"
        element={
          <BoosterGate setting="confusablePairs" title="Which one fits?">
            {(settings) => <ConfusableQuiz settings={settings} />}
          </BoosterGate>
        }
      />
      <Route path="*" element={<Navigate to="/practice" replace />} />
    </Routes>
  );
}
