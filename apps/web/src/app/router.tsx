import { Fragment, type ComponentType, type ReactNode } from 'react';
import { createBrowserRouter, Outlet, ScrollRestoration } from 'react-router';
import { Announcer } from '@/lib/announce';
import { ErrorPage, NotFoundPage } from './error-page';
import { AppLayout } from './layout';
import { RedirectIfAuthed, RequireAdmin, RequireAuth } from './guards';
import { LoginPage } from '@/features/auth/login-page';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { DecksPage } from '@/features/decks/decks-page';
import { DeckPage } from '@/features/decks/deck-page';
import { StudyPage } from '@/features/study/study-page';

/**
 * Pages that are not needed at the start are separate files, loaded on the first visit. The service worker stores all of
 * them when it is installed, so they open without a connection as well.
 */
const page =
  <K extends string>(
    load: () => Promise<Record<K, ComponentType>>,
    name: K,
    Guard: ComponentType<{ children: ReactNode }> = Fragment,
  ) =>
  async () => {
    const Page: ComponentType = (await load())[name];
    return {
      element: (
        <Guard>
          <Page />
        </Guard>
      ),
    };
  };

export const router = createBrowserRouter([
  {
    element: (
      <>
        <ScrollRestoration />
        <Announcer />
        <Outlet />
      </>
    ),
    errorElement: <ErrorPage />,
    hydrateFallbackElement: <p className="p-6 text-muted">Loading…</p>,
    children: [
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
        lazy: page(() => import('@/features/auth/invite-page'), 'InvitePage', RedirectIfAuthed),
      },
      {
        element: (
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        ),
        children: [
          {
            errorElement: <ErrorPage />,
            children: [
              { index: true, element: <DashboardPage /> },
              { path: 'decks', element: <DecksPage /> },
              { path: 'decks/:id', element: <DeckPage /> },
              {
                path: 'notes/:id',
                lazy: page(() => import('@/features/decks/note-page'), 'NotePage'),
              },
              {
                path: 'practice/*',
                lazy: page(
                  () => import('@/features/boosters/practice/practice-page'),
                  'PracticePage',
                ),
              },
              {
                path: 'leeches',
                lazy: page(() => import('@/features/boosters/cards/leeches-page'), 'LeechesPage'),
              },
              {
                path: 'reader',
                lazy: page(() => import('@/features/boosters/reader/reader-page'), 'ReaderPage'),
              },
              {
                path: 'shared/:id',
                lazy: page(() => import('@/features/decks/shared-pages'), 'SharedDeckPage'),
              },
              {
                path: 'share/:token',
                lazy: page(() => import('@/features/decks/shared-pages'), 'AcceptShareLinkPage'),
              },
              { path: 'study/*', element: <StudyPage /> },
              { path: 'add', lazy: page(() => import('@/features/add/add-page'), 'AddPage') },
              {
                path: 'sources',
                lazy: page(
                  () => import('@/features/attributions/attributions-page'),
                  'AttributionsPage',
                ),
              },
              {
                path: 'stats/*',
                lazy: page(() => import('@/features/stats/stats-page'), 'StatsPage'),
              },
              {
                path: 'settings',
                lazy: page(() => import('@/features/settings/settings-page'), 'SettingsPage'),
                children: [
                  {
                    index: true,
                    lazy: page(
                      () => import('@/features/settings/preferences'),
                      'PreferencesSettings',
                    ),
                  },
                  {
                    path: 'boosters',
                    lazy: page(() => import('@/features/settings/boosters'), 'BoosterSettings'),
                  },
                  {
                    path: 'account',
                    lazy: page(() => import('@/features/settings/account'), 'AccountSettings'),
                  },
                  {
                    path: 'offline',
                    lazy: page(
                      () => import('@/features/offline/offline-settings'),
                      'OfflineSettings',
                    ),
                  },
                  {
                    path: 'data',
                    lazy: page(() => import('@/features/imports/data-page'), 'DataSettings'),
                  },
                  {
                    path: 'ai',
                    lazy: page(
                      () => import('@/features/ai-settings/ai-settings'),
                      'AiSettings',
                      RequireAdmin,
                    ),
                  },
                  {
                    path: 'invites',
                    lazy: page(
                      () => import('@/features/admin/invites-page'),
                      'InvitesPage',
                      RequireAdmin,
                    ),
                  },
                ],
              },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
]);
