import { createBrowserRouter } from 'react-router';
import { AppLayout } from './layout';
import { RedirectIfAuthed, RequireAdmin, RequireAuth } from './guards';
import { LoginPage } from '@/features/auth/login-page';
import { InvitePage } from '@/features/auth/invite-page';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { SettingsPage } from '@/features/settings/settings-page';
import { PreferencesSettings } from '@/features/settings/preferences';
import { AccountSettings } from '@/features/settings/account';
import { InvitesPage } from '@/features/admin/invites-page';
import { DecksPage } from '@/features/decks/decks-page';
import { DeckPage } from '@/features/decks/deck-page';
import { AcceptShareLinkPage, SharedDeckPage } from '@/features/decks/shared-pages';
import { StudyPage } from '@/features/study/study-page';
import { AddPage } from '@/features/add/add-page';
import { AiSettings } from '@/features/ai-settings/ai-settings';
import { AttributionsPage } from '@/features/attributions/attributions-page';
import { OfflineSettings } from '@/features/offline/offline-settings';
import { StatsPage } from '@/features/stats/stats-page';
import { DataSettings } from '@/features/imports/data-page';
import { NotePage } from '@/features/decks/note-page';
import { BoosterSettings } from '@/features/settings/boosters';
import { PracticePage } from '@/features/boosters/practice/practice-page';
import { LeechesPage } from '@/features/boosters/cards/leeches-page';
import { ReaderPage } from '@/features/boosters/reader/reader-page';
import { ComingSoon } from '@/features/placeholder/coming-soon';

export const router = createBrowserRouter([
  {
    path: '/login',
    element: (
      <RedirectIfAuthed>
        <LoginPage />
      </RedirectIfAuthed>
    ),
  },
  {
    path: '/invite/:code?',
    element: (
      <RedirectIfAuthed>
        <InvitePage />
      </RedirectIfAuthed>
    ),
  },
  {
    element: (
      <RequireAuth>
        <AppLayout />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'decks', element: <DecksPage /> },
      { path: 'decks/:id', element: <DeckPage /> },
      { path: 'notes/:id', element: <NotePage /> },
      { path: 'practice/*', element: <PracticePage /> },
      { path: 'leeches', element: <LeechesPage /> },
      { path: 'reader', element: <ReaderPage /> },
      { path: 'shared/:id', element: <SharedDeckPage /> },
      { path: 'share/:token', element: <AcceptShareLinkPage /> },
      { path: 'study/*', element: <StudyPage /> },
      { path: 'add', element: <AddPage /> },
      { path: 'sources', element: <AttributionsPage /> },
      { path: 'stats/*', element: <StatsPage /> },
      {
        path: 'settings',
        element: <SettingsPage />,
        children: [
          { index: true, element: <PreferencesSettings /> },
          { path: 'boosters', element: <BoosterSettings /> },
          { path: 'account', element: <AccountSettings /> },
          { path: 'offline', element: <OfflineSettings /> },
          { path: 'data', element: <DataSettings /> },
          {
            path: 'ai',
            element: (
              <RequireAdmin>
                <AiSettings />
              </RequireAdmin>
            ),
          },
          {
            path: 'invites',
            element: (
              <RequireAdmin>
                <InvitesPage />
              </RequireAdmin>
            ),
          },
        ],
      },
      { path: '*', element: <ComingSoon title="Not found" phase="this page does not exist" /> },
    ],
  },
]);
