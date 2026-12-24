# Worklog: stats (Wave 3, Phase 7)

Branch `feat/stats`. Folders touched: `apps/api/src/modules/stats`, `apps/api/test/stats`, `apps/web/src/features/stats`,
`e2e/stats`, this file. No shared file was edited and no dependency was added.

## What was built

### API

| Endpoint                                        | Purpose                                                                                                              |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `GET /api/stats/summary`                        | Exactly `statsSummarySchema`                                                                                         |
| `GET /api/stats/details` (new)                  | The summary plus 365 days, 53 weeks, study time, growth, hardest / most forgotten words, leeches, and the thresholds |
| `GET /api/stats/recommendations`                | `?category&limit`; list of `recommendationSchema` items plus `wordType`, `plural`, `source`                          |
| `POST /api/stats/recommendations/refine` (new)  | Same list, ordered by the AI provider (uses one daily AI request), falls back to the rules with a notice             |
| `POST /api/stats/recommendations/:id/add` (new) | `{ deckId }`; 201 when a note was created, 200 when the word was already there                                       |
| `POST /api/stats/recommendations/:id/dismiss`   | Permanent, repeatable                                                                                                |

- `history.ts` reduces `review_log` to the answers that count; `compute.ts` derives every figure from them. Both are pure.
- Nothing is stored or cached: each request recomputes from the log. Measured once on this machine: about 0.4 s for
  30,000 answers. The worst case, 60,000 answers that all need a replay, took 2 to 6 s.

### Web

`/stats` (statistics) and `/stats/ideas` (word ideas). Charts are SVG with the existing accent token; the calendar uses
four accent shades checked for even steps and contrast in light and dark. Each chart is one focusable control (arrow keys, Home, End;
the value is announced), follows pointer and touch, and has the same data as a table.

## Definitions

- **Counts**: rows of kind `review` or `import` with a rating that no `undo` row of the same user names. Answers dated after
  today (device clock ahead) appear when their day comes.
- **Study day**: time zone and `dayStartHour` from the settings. Changing either regroups past days (stated in the UI).
- **Retention**: share of answers other than Again on cards in the `review` state. Learning steps are excluded.
  Shown from 20 answers (30 days), 10 (week), 5 (day); otherwise "not enough data".
- **Lapse / most forgotten**: Again on a card in the `review` state. **Hardest**: share of Again, at least 5 answers.
- **Mature**: review card with an interval of 21 days or more.
- **Study time**: `durationMs`, at most 60 s per answer; answers without a time are reported, not estimated.
- **Growth**: words answered at least once. Deleted words stay in past figures but not in current ones or in the lists.
- **Forecast**: cards already scheduled; no new cards and no repeats are simulated (stated in the UI).
- `byState` keys are `new`, `learning` (includes relearning), `young`, `mature`; they add up to `totalCards`.
- `byLevel` uses `unknown` for words without a level.

## Decisions

1. **Late and undone answers are replayed.** `stateBefore` is the state when the server received the event. For a card with an
   undone, out-of-order or inconsistent log, the states are rebuilt chronologically with the `@gvs/study` scheduler, so
   "new" and "retention" land on the right day.
2. **Recommendation facts come from the dictionary only.** Skipped: words without an English meaning, nouns without an article, and nouns
   whose entries disagree on the article (der/die See). If the entry changed between display and Add, the answer is 409.
3. `topics.ts` is a hand-written list of lemmas per category. It contains no article, plural or meaning. It exists because
   neither the dictionary nor the frequency list has topics. It is a judgement call and worth a review by the owner.
4. **Ranking**: level fit x (0.3 + frequency) x (1 + topic interest), plus a bonus for survival words while the user has fewer than 5,
   and for verbs when they are answered Again clearly more often (90 days, at least 10 answers in each group).
5. **AI only reorders** the rule-based candidates. It gets the candidate words, level and topic names, only when the
   user taps "Sort with AI". Unknown words in its answer are ignored; reasons and facts are never taken from it.
6. **Add is atomic**: one transaction locks the recommendation, checks for the word, creates the note with the note service and marks it
   as added. 15 parallel requests create one note (tested).
7. The picture is the first hit of the existing image search, for nouns only and only if "show images" is on. It is
   labelled as a preview, shows author and licence, and is not saved with the word.
8. Add saves no example sentences, because the card does not show any (nothing is saved unseen).

## FSRS optimiser: not built

It is not feasible with the installed packages and the existing schema, so there is no button that pretends otherwise. `ts-fsrs` 6.0.1 schedules
with given weights but is not used here to fit them, and the optimiser named in ADR-010 (`@open-spaced-repetition/binding`)
is not installed. It needs:

1. **Dependency** in `apps/api/package.json`: `@open-spaced-repetition/binding` (ADR-010 names 0.6.x). Check first that it has
   `linux/arm64` and `linux/amd64` builds and that its output fits FSRS-6, because ADR-017 pins the scheduler to FSRS-6.
2. **Schema**: a per-user place for `fsrs_version`, `weights double precision[]`, the review count, the before/after loss and `optimised_at`.
3. **`packages/study`**: `SchedulerOptions.weights`, passed to `DefaultScheduler` and added to the cache key; `study` and
   `sync` must load the user's weights everywhere they call `getScheduler`.
4. A pg-boss job, an endpoint to start and accept it, and a replay of all cards when the user accepts.

`loadAnswers` in `apps/api/src/modules/stats/service.ts` already yields the clean, ordered history such a job needs.

## Tests

- API (`apps/api/test/stats`, 59 tests): day keys against the `@gvs/study` windows in six zones over both clock changes, late and
  undone answers, a hand-counted fixture, a pseudo-random history recomputed independently in SQL and from the raw rows, isolation,
  recommendation rules, parallel Add, AI fallback.
- Web (20 tests) and one Playwright scenario on chromium and ipad-webkit, including layout checks for phone and iPad.

## Open issues

- **Bug in `packages/study/src/day.ts`** (not edited): when the day-start hour falls in the hour skipped by DST west of UTC, the
  day border is an hour early. Example: `America/New_York`, `dayStartHour` 2, instant `2026-03-08T06:30:00Z`:
  `studyDayEnd` returns `06:00Z`, which is before the instant. The default (Berlin, 04:00) is not affected, and the statistics
  do not depend on that border.
- `imports`: rows of kind `import` count as real answers. An import without `reviewedAt` or rating adds nothing. Many imported
  rows without `stateBefore` make the statistics slower because they are replayed.
- A dismissed word cannot be brought back in the UI.
- Categories of frequent words without a topic are derived from the part of speech ("Everyday German" for nouns).
- Not checked: real dictionary and frequency data, a live AI provider, a real iPad, and a screen reader.
- The database host in this dev container is `postgres`, not `localhost` as in OWNERSHIP §3.

## Changes needed in shared files (not applied)

1. **`apps/api/test/contracts.test.ts`** (required, the test fails otherwise): remove the row
   `['get', '/api/stats/summary'],` from the 501 list.
2. **`packages/shared/src/schemas/stats.ts`** (recommended): move the schemas of `apps/api/src/modules/stats/schemas.ts` there
   (`statsWordSchema`, `statsDetailsSchema`, `recommendationItemSchema`, `recommendationListSchema`,
   `recommendationQuerySchema`, `addRecommendationSchema`, `addRecommendationResultSchema`), import them in the API module, and
   replace the matching interfaces in `apps/web/src/features/stats/api.ts` with the inferred types.
3. **Migration** (optional, speed): `CREATE INDEX review_log_undoes_idx ON review_log (user_id, undoes_review_id) WHERE kind = 'undo';`
   and the same index in `apps/api/src/db/schema/study.ts`.
4. **`apps/web/src/features/dashboard/dashboard-page.tsx`** (optional): the dashboard still says "No cards yet"; it can now use
   `GET /api/stats/summary`.
5. **`packages/study/src/day.ts`**: the DST fix above.
