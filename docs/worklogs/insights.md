# Worklog: insights (Wave 4)

Branch `feat/insights`: dashboard with real numbers, booster 11 (weekly report), booster 12 (gentle streaks).
No shared file was edited and no dependency was added.

## What was built

| Endpoint                                        | Purpose                                                                                  |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /api/boosters/weekly-report?week=2026-W51` | Report of one ISO week; default is the last complete one, the running one is allowed too |
| `GET /api/stats/details` (extended)             | Also returns `streak` (setting, rest days) and `learnedWords`                            |

- **Dashboard:** due and new today (from the study queue, so the same as on the study page), streak with the running week,
  reviews today, words learned, weekly report, latest words, word ideas. States: loading, new user, done for today, daily limit
  reached, failed, no connection (counts from downloaded decks).
- The "Article colours preview" was replaced by "Recently added or changed", which shows the user's nouns in article colours.
- **Weekly report:** on the dashboard, and for every week under `/stats/week`.
- **Rest days:** on the dashboard, in the streak tile and in the review calendar.

## Definitions

- **Weeks** are ISO weeks of study days (time zone and day start hour of the user). A future week, a week that the year does not have
  and any other text give 400. A valid week before the first review is an empty report.
- **Words learned:** a card of the word reached the review state for the first time. Each word counts once. Words that were already
  in the review state before their first logged answer (imports) are not counted. Deleted words stay in past weeks.
- **Retention:** as in the statistics, from 10 answers. **Categories:** the same figure, from 10 answers each. A weakest one is named only if
  two or more qualify and there is no tie for last place. Answers on words without a category are counted and reported.
- **Week before:** shown when both weeks are over and have at least 10 answers.
- **Articles:** from 20 answers in the week (`MIN_OVERALL` of the article trainer); left out while the trainer is off.
- **Next 7 days:** from today, equal to the forecast of the statistics page, whatever week is shown.
- **`learnedWords`** (dashboard): words in the decks with a card in the review or relearning state now. It can differ
  from the sum of the weekly figures after deletions, resets and imports.

### Suggestion: the first rule that applies

1. `first-words`: no cards.
2. `restart`: no reviews in the week and something to study today (`new-words` if there is nothing).
3. `heavy-week`: at least 50 due in 7 days and more than twice the better of the last two weeks.
4. `articles`: article trainer on, enough answers, below 80%.
5. `leeches`: leech rescue on, leeches that are not suspended.
6. `weak-category`: more than 10 points below the target retention.
7. `low-retention`: the same for the whole week.
8. `more-days`: a complete week with 1 to 3 active days.
9. `new-words`: no new cards left.
10. `keep-going`.

`heavy-week` and `low-retention` are skipped when the limit for new cards is 0. The thresholds are judgement calls.

### Rest days

- Each ISO week has one rest day. The first day missed while a streak is running uses it; the day is not counted. The next missed
  day of that week ends the streak, and the next answer starts at 1, in the same week without another rest day.
- Today without an answer is open: it neither breaks the streak nor uses the rest day.
- Days missed while no streak is running use nothing, so somebody who starts on a Wednesday still has a rest day.
- Sunday and Monday are in different weeks, so both can be missed in a row.
- Nothing is stored; changing the setting or the day start recomputes the history.

## Decisions

1. `computeHistory`, `computeCards`, `loadAnswers` and the new `loadCards` are shared by the statistics and the report. A week is
   computed as the history that ends on its Sunday.
2. The API sends the kind of suggestion; the words are in `features/boosters/insights/suggestion.ts`. All numbers in them are in the report.
3. The dashboard hides the report per user, on this device (`localStorage`, `gvs.weekly-report-hidden.<userId>` = Monday).
4. The report is not shown on the dashboard if the user had not started by the end of that week. If it cannot be loaded, the
   dashboard leaves it out; `/stats/week` shows the error.
5. The statistics request now fails at once without a connection instead of loading for ever.

## Tests

- API: 69 in `test/boosters/insights`. Streaks are compared with a day-by-day reference for all 32,768 patterns of 15 days from two
  weekdays; with the setting off they equal the old rule, copied into the test. Report and statistics page are compared for
  eight weeks of a random history, with the number of answers also counted in SQL.
- The 59 statistics tests pass. Some of their assertions were adapted to the added fields, none to other figures.
- Web: 25 for dashboard and report, 1 more for the statistics page; all 165 web tests pass.
- e2e: 2 scenarios with layout checks (phone, iPad portrait and landscape). Together with `e2e/stats` they pass on `chromium` and
  `ipad-webkit` in one run. The auth, study, offline and practice specs pass on `chromium` only; they were not run on WebKit.
- 14 deliberate breakages: 13 were caught at once; a test was added for the last one (progress still loading) and now catches it.
- The practice test "stays fast with 5,000 words" exceeded its 5 s limit once (5.6 s) on the busy machine and passed twice when
  repeated alone. This stream did not change that code.

## Open issues

- `weak-category` links to the hardest words of the statistics page, which are not filtered by category: the filter
  of the deck page cannot be set by a link.
- The dashboard loads the statistics and the report separately; each reads the whole review log. The statistics worklog
  measured about 0.4 s for 30,000 answers. The report itself was not measured.
- Not checked: a real iPad, a screen reader, real dictionary data for the ideas card.
- The production PWA was not tested with a downloaded deck on the dashboard; the counts come from the tested `loadStudyQueue`.

## Changes needed in shared files (not applied)

1. **`apps/api/test/contracts.test.ts`** (required, fails otherwise): remove `['get', '/api/boosters/weekly-report'],`.
2. **`apps/web/src/lib/offline/index.ts`**, `forgetLocalUser` (optional): after an account deletion also
   `localStorage.removeItem('gvs.weekly-report-hidden.' + current.userId)`. The value is only a date.
