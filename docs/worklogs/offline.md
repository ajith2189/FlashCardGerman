# Worklog: offline (Wave 3, Phase 6)

Branch `feat/offline`, databases `app_test_offline` and `app_e2e_offline`, ports 3204/5284. No shared file was edited; the changes needed are in the last section. Postgres answers at host `postgres` in this container, not at `localhost`.

## What was built

- **Sync API** (`apps/api/src/modules/sync`): `POST /api/sync/push`, `GET /api/sync/pull?cursor&limit`, and one extra route, `GET /api/sync/media/:id` (the file of an asset, only if its licence allows storing it; otherwise 403 `urn:gvs:media:caching-forbidden`).
- **PWA**: manifest, icons (192, 512, maskable 512, apple-touch 180), a service worker with an offline app shell.
- **Local store** (`apps/web/src/lib/offline`): one Dexie database and one media cache per user, a sync engine, and an offline study queue built with the same scheduler as the server.
- **UI**: `/settings/offline` (connection, pending answers, storage, download/remove per deck, limits), a status line and refused answers on the study page, licence messages for missing audio and pictures, offline deck chooser, in-app reminder.
- **packages/study**: `replay(events, createdAt, base?)` accepts a starting state; study-day boundaries around clock changes are fixed (separate commit).

## Decisions

- **Pull cursor uses transaction ids, not `updated_at`.** With timestamps, a slow transaction can commit rows older than a cursor that was already handed out, and they are missed for ever. A page may repeat a row, never skip one. After a database restore the cursor is refused (410) and the device downloads everything again.
- **Downloading any deck stores the text of all own decks.** The pull has no deck filter, and a note moved between decks would otherwise lose its cards. The per-deck choice decides what can be studied offline and which media are stored.
- **No API response is put in a cache.** The worker keeps only the current user's identity and settings (IndexedDB) and permitted media (cache per user). Another user signing in deletes the data of everybody else.
- **Signing out** deletes local content also without a connection; the sign-out itself is delivered later, before the old session can be used. Unsent answers (ids, ratings, times) stay until the same user returns, and are deleted when another user signs in.
- **Media**: Unsplash, Forvo and assets without a licence are never requested for storing; the server decides for the rest (`caching_allowed`). When an asset changes, permission is asked again and a file that lost it is deleted.
- **Reminders are in-app only.** Web Push needs VAPID keys, a subscription table, a push library and a scheduler, none of which exist; on iPad it also works only for installed apps. A notification scheduled in the page does not fire once the app is closed. So the reminder appears when the app is open, once per study day.

## Proposed ADR text

> ### Offline sync and conflicts
>
> **Status:** proposed. **Context:** cards are reviewed on several devices, some of them offline for days. **Decision:** reviews and undos are events with a client-made UUID. A device keeps them in a persistent queue and sends them in order; the server applies each event once and answers "duplicate" for ids it knows, so a device can always send again. The server is the authority: a card's schedule is recomputed from its full review log in order of review time, so the result does not depend on which device synced first. Imported cards are replayed from their imported state. Content is edited online only, so the server version always wins on a device. Suspending a card does not reject answers given before the device knew. Answers for a deleted or unknown card, for an undo without its review, with a clock too far ahead, or with an id used for something else are refused, recorded in `sync_rejection` and shown to the user; they never block the rest of the queue. **Consequences:** a schedule shown offline is a prediction and may change after a sync. The daily limits offline are the last known allowance minus what was studied on this device, so two offline devices together can exceed them. Rows must be deleted softly; a hard delete would never reach a device.

## Tests

- API (`apps/api/test/sync`, 28): duplicates, concurrent pushes, order, other users' cards, rejections, deleted/suspended/edited cards, cursor gaps with overlapping transactions, paging, restore, media permissions.
- Web unit tests with an in-memory store, because jsdom has no IndexedDB and `fake-indexeddb` is not installed. The Dexie store is covered by the browser tests only.
- Browser (`e2e/offline`, 5 scenarios on `chromium` and `ipad-webkit`, none skipped). They run against a production build served by a small server in the test, because the dev server has no service worker. Offline is mostly the server really being stopped; one scenario uses Playwright's `context.setOffline`. Both work with service workers in Playwright 1.66's WebKit. This is not Safari on a real iPad: installing to the home screen, storage eviction and background behaviour still need the device test in Phase 10.

## Open issues

Found in the study API module (not mine; the sync path compensates, the online routes do not):

1. `undo` restores the stored `stateBefore` even if an older, late review arrived after the target, and loses that review. Use the snapshot only if no log of the card was received after the target with an earlier `reviewedAt`.
2. The late-review path in `submit` and in `undo` (`service.ts`, both `scheduler.replay(events, row.createdAt)`) starts from a new card and ignores an imported schedule. Pass the imported state as the new third argument.
3. An undo whose `clientReviewId` was already used by a review ends in a raw unique violation (500) instead of a 409.

Limits: dashboard, editing and adding words need a connection; `sync_rejection.acknowledged_at` is not used (dismissing is per device).

## Changes needed in shared files

1. `apps/api/test/contracts.test.ts`: delete the line `['post', '/api/sync/push'],`. The route is implemented and answers 400 for `{}`. **Until then the full test run has this one failure.**
2. `apps/web/src/lib/auth.ts`, `useLogout` (import `forgetLocalUser` from `./offline`). The service worker already does this when it controls the page; this covers the first visit and browsers without one:

   ```ts
   mutationFn: async () => {
     await forgetLocalUser();
     return api('POST', '/api/auth/sign-out', {});
   },
   ```

   `apps/web/src/features/settings/account.tsx`: call `void forgetLocalUser();` first in the `onSuccess` of `revokeAll`, and `void forgetLocalUser({ accountDeleted: true });` first in that of `del`.

3. `apps/web/src/app/layout.tsx`: put `<StudyReminder />` (`@/features/offline/study-reminder`) and `<OfflineStatus />` (`@/features/offline/sync-status`) before `<Outlet />`. **Until then the reminder is not shown anywhere.** The study and offline settings pages already render `OfflineStatus`; remove it there or leave it out of the layout.
4. `deploy/Caddyfile`: `@html path / /index.html /sw.js /manifest.webmanifest`, so that updates of the app are found.
5. Optional: `cachingAllowed: z.boolean().optional()` in `mediaAssetSchema` and `toAssetDto`, which saves one refused request per forbidden file; `fake-indexeddb` as a web dev dependency for unit tests of the Dexie store.
