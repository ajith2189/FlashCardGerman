# Worklog: study (Stream A, Phase 3)

Branch `feat/study`. Folders touched: `packages/study/src`, `apps/api/src/modules/study`, `apps/api/test/study`,
`apps/web/src/features/study`, `apps/web/src/lib/study`, `e2e/study`, this file.

## What was built

- **`@gvs/study`** (pure, no clock): `getScheduler({ desiredRetention })` over ts-fsrs 6.0.1 with `preview`, `previewDue`,
  `review`, `replay` (event log to card memory, sorted by `reviewedAt`, `manual_reset` supported); DB column <-> ts-fsrs
  card mapping; `studyDayStart/End` (user time zone + `dayStartHour`, DST-safe, invalid zone falls back to UTC);
  `remainingAllowance`; `isLeech`, `isStudyable`, `spreadSiblings`. 17 unit tests.
- **API** (`/api/study/*`, paths unchanged): queue (due learning, then due reviews, then new within the remaining daily
  allowance; optional `deckId`, a foreign deck is 404; skips suspended cards and soft-deleted notes/decks; siblings spread;
  `counts` and `remaining`), idempotent `POST /reviews`, `POST /reviews/undo`, `GET /cards/:id/preview`. 24 integration
  tests, including cross-user isolation (404), idempotency, 6 concurrent identical `clientReviewId`s, undo, daily limits,
  suspended and deleted cards, leech, and late (out-of-order) events.
- **Web** `StudyPage` at `/study/*`: `/study` deck chooser, `/study/all`, `/study/<deckId>`. Flip card (English prompt for
  `en_to_de`, German for `de_to_en`), back with article, plural, infinitive, CEFR chip, usage notes, examples with licence,
  audio button only with `audioAssetId` (HTMLAudioElement on `/api/media/<id>/file`, never speech synthesis), four rating
  buttons with predicted intervals, Pointer Events swipe using the user's mapping, keyboard (Space/Enter, 1-4, Z, arrows),
  Undo, Previous card, progress, summary, empty and error states, reduced motion respected, 44 px targets.
  `ReviewSender` (in `lib/study/review-sender.ts`) sends each review at once with a UUIDv7, keeps unconfirmed events in
  memory, retries with backoff and on `online`; the `ReviewTransport` interface is the seam for the Wave 3 offline queue.
  Web unit tests (22) and a Playwright scenario (`e2e/study/study.spec.ts`, chromium + ipad-webkit).

## Decisions

1. **FSRS-6, not FSRS-7.** ts-fsrs defaults to FSRS-7, whose memory state also needs `stabilityFast` and fractional
   `scheduledDays`. The `card` table has neither, so the state cannot be stored without loss. The scheduler therefore pins
   `version: 'FSRS-6'` (one constant, `SCHEDULER_MODEL`). Config: desired retention from settings (default 0.9),
   learning steps 1m/10m, relearning 10m, short-term on, fuzz off (replays are deterministic), max interval 36500 d.
2. **Study day**: starts at `dayStartHour` (default 04:00) in `settings.timeZone`. Review cards due before the next day
   start are "due today"; learning/relearning cards are due when `due <= now`.
3. **Daily limits** count non-undone `review` log rows of the study day by `stateBefore.state` (`new` -> new cards,
   `review` -> reviews). Undoing an answer gives the allowance back. Limits are global per user, not per deck.
4. **Review events**: `stateBefore`/`stateAfter` hold the card memory plus `isLeech`. A review at or after
   `card.lastReview` is applied incrementally; an older (late, offline) one rebuilds the card by replaying its whole log.
   Reviews dated more than 24 h in the future are refused (400). Same `clientReviewId` for another card of the same user
   is 409; another user's card is always 404.
5. **Undo** is a `kind = 'undo'` row. If the undone review is the card's latest it restores `stateBefore` exactly;
   otherwise the remaining log is replayed. A repeated undo (same or new `clientReviewId`) returns `duplicate: true`.
6. **Leech**: `lapses >= settings.leechThreshold` sets `card.isLeech` (never cleared automatically).
7. **Bury** is not implemented as a stored state (no column or setting exists). Siblings are only spread in the queue
   (`spreadSiblings`), which satisfies "not back to back when avoidable".
8. The web screen does not import `@gvs/study` (no scheduler in the browser); interval labels come from the server's
   `preview` due dates.
9. Swipe is active only after the answer is shown (a rating needs a seen answer); one rating per card is enforced in the
   reducer and with a ref, so swipe and button can never both fire.

## Open issues / limitations

- Learning cards that come due again during a session appear only after "Check for more cards" (the queue is fetched once
  per run; no local scheduler). Cards answered Again therefore reappear on the next fetch, not inside the same pass.
- Card images use `/api/media/<imageAssetId>/file`; hotlink-only images (Unsplash) would need the remote URL, which
  `StudyCard` does not carry (see shared change 3). The image is hidden when it fails to load.
- No focus mode, no personalised FSRS parameters (later phases).
- `GET /api/study/cards/:id/preview` returns a full `StudyCard` (with `preview`), not just the intervals.
- e2e: the e2e database must exist before Playwright starts (its web server connects before `globalSetup` recreates it);
  create `app_e2e_study` once.

## Changes needed in shared files (not applied)

1. `apps/api/test/contracts.test.ts`: the study endpoints are no longer 501 stubs. Remove these two rows from the stub
   list (`['get', '/api/study/queue']`, `['post', '/api/study/reviews']`), otherwise that test fails for study.
2. FSRS-7 (optional, later): add `stability_fast double precision not null default 0` to `card` and change
   `scheduled_days` to `double precision` (and `cardMemorySchema.scheduledDays` to `z.number()`, add `stabilityFast`);
   then switch `SCHEDULER_MODEL` to `'FSRS-7'` in `packages/study/src/scheduler.ts` and map the field in
   `packages/study/src/scheduler.ts` (`toCard`/`fromCard`) and `apps/api/src/modules/study/service.ts`.
3. Optional: add `imageUrl: z.string().nullable()` to `studyCardSchema.note` if hotlinked images should render.
4. Optional: settings key for learning steps / bury siblings if wanted (none exists today).
