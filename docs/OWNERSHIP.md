# OWNERSHIP: who may change what (parallel build)

This file is the contract for the parallel build described in MASTER_PROMPT §25 and ADR-016.
**Read-only for workers.** The main agent appends to it (dated entries only).

Written at the end of Wave 1 (2026-12-13). Wave 1 delivered Phase 2 and every contract below.

## 1. Shared files (workers NEVER edit these)

If a worker needs a change here, it stops that part of the work and reports the exact change in its worklog.

| Area                     | Files                                                                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database                 | `apps/api/src/db/schema.ts` and `apps/api/src/db/schema/*`, `apps/api/drizzle/*` (all 28 tables already exist, see §4)                                                                                        |
| Shared types and schemas | everything in `packages/shared/`                                                                                                                                                                              |
| Wiring                   | `apps/api/src/app.ts`, `apps/api/src/context.ts`, `apps/api/src/server.ts`, `apps/api/src/modules/index.ts`, `apps/api/src/modules/types.ts`, `apps/web/src/app/router.tsx`, `apps/web/src/app/layout.tsx`    |
| Platform services        | `apps/api/src/security/*` (including `safe-fetch.ts`), `apps/api/src/jobs/queue.ts`, `apps/api/src/lib/*`, `apps/api/src/auth/*`, `apps/api/src/config.ts`                                                    |
| Phase 1 and 2 code       | `apps/api/src/services/*`, `apps/api/src/routes/*`, `apps/web/src/features/{auth,dashboard,settings,admin,decks,placeholder}`, `apps/web/src/components/ui/*`, `apps/web/src/lib/*`                           |
| Config and infra         | every `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig*`, ESLint/Prettier config, `playwright.config.ts`, `Dockerfile`, `compose.yaml`, `deploy/`, `.github/`, `.devcontainer/`, `.claude/` |
| Protected docs           | `docs/RESEARCH.md`, `DECISIONS.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `MASTER_PROMPT.md`, `PROGRESS.md`, `OWNERSHIP.md`, `DEPLOYMENT.md`, `README.md`, and any downloaded or research data                     |

A worker may **read** all of the above, **use** `ctx.*` (AppContext), `safeFetch`, `ctx.jobs`, and every export of `@gvs/shared`.

## 2. Streams and their folders

A worker edits **only** the paths of its stream. A new file inside an owned folder needs no approval.

### Stream A: study screen and FSRS (Phase 3). Branch `feat/study`, worker name `study`

| Owns                    | Path                                                          |
| ----------------------- | ------------------------------------------------------------- |
| Scheduling logic (pure) | `packages/study/src/**` (+ its tests)                         |
| API module              | `apps/api/src/modules/study/**`                               |
| API tests               | `apps/api/test/study/**`                                      |
| Web                     | `apps/web/src/features/study/**`, `apps/web/src/lib/study/**` |
| e2e                     | `e2e/study/**`                                                |
| Worklog                 | `docs/worklogs/study.md`                                      |

Builds against: `schemas/study.ts` (DTOs), tables `card`, `review_log`, `sync_rejection`, `note`, `note_example`, `media_asset`, endpoints `GET /api/study/queue`, `POST /api/study/reviews`, `POST /api/study/reviews/undo`, `GET /api/study/cards/:id/preview`.
Must deliver: ts-fsrs 6.0.1 scheduler in `packages/study` (FSRS-7, new/learning/review/relearning, desired retention and daily limits from user settings, leech threshold 8, suspend/bury), idempotent review events keyed by `clientReviewId`, undo as an event, replay (`Reschedule.replay`), the flip-card study screen (tap/keyboard/swipe with the user's swipe mapping, 44 px targets, iPad portrait + landscape, undo, progress, session summary), audio play button when `audioAssetId` is set (human audio only), reduced motion.

### Stream B: lexicon, Tatoeba, AI provider layer (Phase 4 backend). Branch `feat/lexicon-ai`, worker name `lexicon-ai`

| Owns                       | Path                                                                |
| -------------------------- | ------------------------------------------------------------------- |
| Lexicon module             | `apps/api/src/modules/lexicon/**`                                   |
| AI module                  | `apps/api/src/modules/ai/**`                                        |
| API tests and fixtures     | `apps/api/test/lexicon/**`, `apps/api/test/ai/**`                   |
| Import CLIs                | `apps/api/src/cli/import-*.ts` (new files only)                     |
| Fixtures (small, recorded) | `apps/api/test/fixtures/lexicon/**`, `apps/api/test/fixtures/ai/**` |
| Worklog                    | `docs/worklogs/lexicon-ai.md`                                       |

Builds against: tables `dictionary_entry`, `dictionary_form`, `tatoeba_sentence`, `tatoeba_translation`, `tatoeba_audio`, `word_frequency`, `provider_config`, `generation_cache`, `generation_job`; `AiProvider` interface and `schemas/ai.ts`; endpoints under `/api/lexicon/*`, `/api/admin/lexicon/*`, `/api/ai/*`.
Must deliver: kaikki.org (Wiktionary EN + DE editions) JSONL importer (streaming, resumable, batch inserts, idempotent), Tatoeba importer (sentences, links, audio with licence; **drop audio with an empty licence**; keep CC BY-NC tagged `ncLicence`), word-frequency import with CEFR estimates labelled "estimated", dictionary lookup (exact, inflected form, fuzzy; article/plural/infinitive/principal parts exactly as in the data, **never guessed**), example search (Tatoeba, exact lemma, ranked), AI providers (Gemini first via `@google/genai`; then Anthropic, OpenAI, Ollama), keys encrypted with the AES-256-GCM helper and never returned or logged, test-connection, per-user daily limit and usage, structured output always re-validated with Zod, retry/timeout through `safeFetch` where the SDK allows a custom fetch (otherwise document the exception). Large downloads are done by CLI scripts, not at runtime. Tests use small recorded fixtures only (no live API, no keys).

### Stream C: audio and image providers (Phase 5 backend). Branch `feat/media`, worker name `media`

| Owns                   | Path                                                        |
| ---------------------- | ----------------------------------------------------------- |
| Media module           | `apps/api/src/modules/media/**`                             |
| API tests and fixtures | `apps/api/test/media/**`, `apps/api/test/fixtures/media/**` |
| Worklog                | `docs/worklogs/media.md`                                    |

Builds against: tables `media_asset`, `tatoeba_audio`, `note`, `note_example`; `AudioProvider`/`ImageProvider` interfaces and `schemas/media.ts`; endpoints under `/api/media/*`.
Must deliver: audio adapters for Wikimedia Commons (pronunciation files by exact word), Tatoeba (only for exactly that sentence, from `tatoeba_audio`), Forvo only if a key is configured (optional); image adapters for Wikimedia Commons/Openverse and Unsplash (optional key; **hotlink only, never cache**, trigger the download-tracking endpoint on attach). Licence, author, attribution and `exactText` stored for every asset; unknown licence means the asset is not offered. Audio is served by the API as `audio/mpeg` (MP3) or converted at fetch time if the source is Ogg and `ffmpeg` is available (otherwise the candidate is flagged). **No text-to-speech, ever.** Attaching sets `note.audioAssetId` / `note_example.audioAssetId` / `note.imageAssetId` for notes the caller owns (404 otherwise).

### Main agent (integration steps, never in parallel with workers)

`apps/api/src/modules/generation/**`, `apps/web/src/features/{add,media,ai-settings}/**`, plus all shared files in §1.

### Later waves (folders reserved now)

| Wave | Stream                       | Owns                                                                                                                                         |
| ---- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 3    | offline / PWA (Phase 6)      | `apps/web/src/features/offline/**`, `apps/web/src/lib/offline/**`, `apps/api/src/modules/sync/**`, `apps/api/test/sync/**`, `e2e/offline/**` |
| 3    | statistics (Phase 7)         | `apps/api/src/modules/stats/**`, `apps/web/src/features/stats/**`, `apps/api/test/stats/**`                                                  |
| 3    | import / export (Phase 8)    | `apps/api/src/modules/imports/**`, `apps/web/src/features/imports/**`, `apps/api/test/imports/**`                                            |
| 4    | boosters (Phase 9), by group | `apps/api/src/modules/boosters/**`, `apps/web/src/features/boosters/<group>/**`                                                              |

## 3. Names, ports, databases

| Worker       | Branch            | Worktree                       | Test DB (`TEST_DATABASE_URL`)                      | e2e API / web port | e2e DB (`E2E_DATABASE_URL`) |
| ------------ | ----------------- | ------------------------------ | -------------------------------------------------- | ------------------ | --------------------------- |
| `study`      | `feat/study`      | `.claude/worktrees/study`      | `postgres://gvs:gvs@localhost:5432/app_test_study` | 3201 / 5281        | `.../app_e2e_study`         |
| `lexicon-ai` | `feat/lexicon-ai` | `.claude/worktrees/lexicon-ai` | `.../app_test_lexicon_ai`                          | 3202 / 5282        | `.../app_e2e_lexicon_ai`    |
| `media`      | `feat/media`      | `.claude/worktrees/media`      | `.../app_test_media`                               | 3203 / 5283        | `.../app_e2e_media`         |

- The test global setup drops and recreates the database named in `TEST_DATABASE_URL`, so workers MUST set it; **never** use `gvs`, `gvs_test` or `gvs_e2e`.
- Set e2e ports with `E2E_API_PORT` and `E2E_WEB_PORT`, and the e2e database with `E2E_DATABASE_URL`.
- Machine: 2 cores, 7.8 GB RAM. At most 2 workers at a time. One full test suite at a time: while iterating, run only your own files (`pnpm --filter @gvs/api exec vitest run test/<stream>`).
- Workers install nothing. Dependencies for Wave 2 are already installed: `ts-fsrs` (in `@gvs/study`), `@google/genai`, `@anthropic-ai/sdk`, `openai`, `pg-boss` (API). If something else is missing, report it.

## 4. Contracts delivered in Wave 1

- **Database** (migration `0001_phase2_content_and_contract_tables.sql`, 28 tables): auth tables; `deck`, `deck_share`, `deck_share_link`, `note`, `note_example`, `card`; `media_asset`; `review_log`, `sync_rejection`; `dictionary_entry`, `dictionary_form`, `tatoeba_sentence`, `tatoeba_translation`, `tatoeba_audio`, `word_frequency`; `provider_config`, `generation_job`, `generation_cache`; `recommendation`, `booster_result`; `import_job`, `import_staging`.
- **Shared schemas** (`@gvs/shared`): `study`, `generation`, `media`, `ai`, `sync`, `stats`, `imports`, `boosters`; provider interfaces `AiProvider`, `AudioProvider`, `ImageProvider` (`providers.ts`).
- **API modules** (`apps/api/src/modules/<name>/index.ts`): `study`, `lexicon`, `ai`, `media`, `generation`, `sync`, `stats`, `imports`, `boosters`. Every endpoint path is registered with a 501 stub behind the correct guard (auth, or admin). A worker replaces the stub bodies; paths do not change.
- **Platform**: `AppContext` (`ctx.db`, `ctx.config`, `ctx.logger`, `ctx.requireAuth`, `ctx.requireAdmin`, `ctx.safeFetch`, `ctx.jobs`, `ctx.services`), `safeFetch` (host allowlist, https only, SSRF guard, redirect revalidation, timeout, size cap, content-type allowlist, identifying User-Agent), job queue (`JobDefinition` returned by a module is registered with pg-boss; `createMemoryQueue()` in tests).
- **Web**: the `/study/*` route renders `features/study/study-page.tsx` (stub); everything else for Wave 2 is backend only.

## 5. Ground rules that cannot be bent

1. Per-user isolation on every query that touches user data, with a test. Foreign ids answer 404.
2. No synthetic speech. No sentence audio unless it belongs to exactly that sentence.
3. Never guess an article, plural or verb form. Missing data stays missing and is flagged.
4. Secrets never in code, logs, tests or git. External services are mocked with small recorded fixtures.
5. Every external HTTP call goes through `ctx.safeFetch`.
6. Typecheck, lint and tests green before a commit.

## 6. Wave 3 additions (2026-12-14, main agent)

Contracts added before Wave 3 so the streams need no shared-file changes:

- **Dependencies installed:** web `dexie`, `vite-plugin-pwa`, `workbox-*` (precaching, routing, strategies, core, window); API `fflate` (zip read and write), `csv-parse`, `csv-stringify`. Anki `.apkg` files are zips holding an SQLite database: read it with Node's built-in `node:sqlite` (Node 24) and decompress zstd with `node:zlib`. No other dependency is available; ask via the worklog.
- **PWA scaffolding (shared, done):** `vite.config.ts` uses `vite-plugin-pwa` in `injectManifest` mode with `src/sw.ts` and `manifest: false`; `main.tsx` calls `initOffline()` from `apps/web/src/lib/offline/index.ts`. The offline stream owns `src/sw.ts`, `src/lib/offline/**`, `apps/web/public/**` (manifest, icons, apple-touch icons) and `features/offline/**`. The manifest is `public/manifest.webmanifest`; the `<link rel="manifest">` and iOS meta tags in `index.html` are a shared-file change to report.
- **Sync contract:** `syncPullResultSchema` (decks, notes, cards as tombstone-capable rows, referenced media, cursor, `hasMore`) next to the existing push schema in `packages/shared/src/schemas/sync.ts`. Endpoints: `POST /api/sync/push`, `GET /api/sync/pull?cursor&limit`.
- **Import upload contract:** `POST /api/imports?type=apkg|csv&filename=...` takes a raw body (`application/octet-stream`, `application/zip`, `text/csv` or `text/plain`, up to 100 MB, already parsed into `req.body` as a Buffer). It is the only non-JSON write endpoint; CSRF protection still applies. Everything else about imports follows `schemas/imports.ts`.
- **Wave 3 workers:** `offline` (branch `feat/offline`, test DB `app_test_offline`, e2e ports 3204/5284), `stats` (`feat/stats`, `app_test_stats`, 3205/5285), `imports` (`feat/imports`, `app_test_imports`, 3206/5286). e2e databases are `app_e2e_<name>`.
- **Settings keys** workers may need (e.g. a statistics timezone) are NOT available; report them.
- **Web routes pre-registered (stubs, replace the file contents):** `/settings/offline` renders `features/offline/offline-settings.tsx` (`OfflineSettings`), `/settings/data` renders `features/imports/data-page.tsx` (`DataSettings`), `/stats/*` renders `features/stats/stats-page.tsx` (`StatsPage`). Nobody edits `router.tsx` or `settings-page.tsx`.
- **Exceptions granted for Wave 3:** the offline stream may edit `apps/web/index.html` (manifest link and iOS meta tags only) and, because Stream A is finished, `apps/web/src/features/study/**`, `apps/web/src/lib/study/**` and `packages/study/**` to make studying work offline.

## 7. Endpoints added during Wave 3 (2026-12-24, main agent)

- **stats:** `GET /api/stats/details`, `POST /api/stats/recommendations/refine`, `POST /api/stats/recommendations/:id/add`.
- **sync:** `GET /api/sync/media/:id`.
- **imports:** `GET /api/imports`, `GET /api/imports/:id/rows`, `GET /api/imports/:id/report`, `PUT /api/imports/:id/mapping`, `DELETE /api/imports/:id`, `GET /api/imports/media/:assetId`, `GET /api/exports/json`, `GET /api/exports/backup`.

Corrections for later waves: Postgres answers at host `postgres` (not `localhost`) in the dev container, and every worker keeps its temporary files in its own subfolder of the scratchpad.

## 8. Wave 4: learning boosters (2026-12-24, main agent)

Four streams, two at a time: `practice` and `cards` first, then `reader` and `insights`. §1 (shared files) and §5 (ground rules) apply unchanged, except where a row below grants a folder.

| Stream / worker | Boosters (MASTER_PROMPT §15)                                                                          | Owns                                                                                                                                                                                                                                                                                                                                                               |
| --------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `practice`      | 1 article trainer, 9 confusable pairs, 10 listening drill                                             | `apps/api/src/modules/boosters/practice/**`, `apps/web/src/features/boosters/practice/**`, `packages/shared/src/schemas/boosters/practice.ts`, `apps/web/src/features/media/**` (recordings for example sentences), `apps/api/test/boosters/practice/**`, `e2e/boosters/practice/**`                                                                               |
| `cards`         | 2 typing mode, 3 cloze cards, 5 leech rescue, 6 shadowing, 8 separable-verb highlighting, conjugation | `apps/api/src/modules/boosters/cards/**`, `apps/web/src/features/boosters/cards/**`, `packages/shared/src/schemas/boosters/cards.ts`, `apps/web/src/features/study/**`, `apps/web/src/lib/study/**`, `apps/api/test/boosters/cards/**`, `e2e/boosters/cards/**`                                                                                                    |
| `reader`        | 4 text reader, 7 word families and compounds                                                          | `apps/api/src/modules/boosters/reader/**`, `apps/web/src/features/boosters/reader/**`, `packages/shared/src/schemas/boosters/reader.ts`, `apps/api/test/boosters/reader/**`, `e2e/boosters/reader/**`                                                                                                                                                              |
| `insights`      | 11 weekly report, 12 gentle streaks, real numbers on the dashboard                                    | `apps/api/src/modules/boosters/insights/**`, `apps/web/src/features/boosters/insights/**`, `packages/shared/src/schemas/boosters/insights.ts`, `apps/web/src/features/dashboard/**`, `apps/api/src/modules/stats/**`, `apps/web/src/features/stats/**`, `apps/api/test/boosters/insights/**`, `apps/api/test/stats/**`, `e2e/boosters/insights/**`, `e2e/stats/**` |

Each worker also owns `docs/worklogs/<worker>.md`. Its own `packages/shared/src/schemas/boosters/<stream>.ts` is already exported from `@gvs/shared`: request and response schemas go there, never into the API module or the web app a second time.

| Worker     | Branch          | Test DB             | e2e API / web port | e2e DB             |
| ---------- | --------------- | ------------------- | ------------------ | ------------------ |
| `practice` | `feat/practice` | `app_test_practice` | 3207 / 5287        | `app_e2e_practice` |
| `cards`    | `feat/cards`    | `app_test_cards`    | 3208 / 5288        | `app_e2e_cards`    |
| `reader`   | `feat/reader`   | `app_test_reader`   | 3209 / 5289        | `app_e2e_reader`   |
| `insights` | `feat/insights` | `app_test_insights` | 3210 / 5290        | `app_e2e_insights` |

### Contracts that are ready

- **Settings:** one switch per booster in `userSettingsSchema` (`articleTrainer`, `typingMode`, `typingAcceptAscii`, `clozeCards`, `textReader`, `leechRescue`, `shadowing`, `wordFamilies`, `separableHighlight`, `confusablePairs`, `listeningDrill`, `weeklyReport`, `streakRestDay`), changed on `/settings/boosters` (done). A booster that is off is not offered anywhere in the UI; its data stays.
- **Results:** `POST /api/boosters/results` (done) stores answers in `booster_result`, once per `clientResultId`, with the chosen or typed `answer` in `payload`. Boosters never write to `review_log` or change a card's schedule.
- **Cloze:** a card with `direction: 'cloze'` carries its sentence snapshot in `card.cloze` (`clozeSchema`: text, English, gap offsets, source and licence). `variant` counts up per note. It is part of the study queue, the note DTO, the offline sync and deck copies.
- **Memory hook:** `note.memory_hook` + `memory_hook_source` ('ai' or 'user'), in the DTOs as `memoryHook`. Personal: never shown to people a deck is shared with, not copied.
- **Study card:** now also has `isLeech`, `cloze`, `note.memoryHook` and `note.grammar` (dictionary facts: `principalParts`, `separable`, `auxiliary`, ...). Everything a study-screen booster needs must come from there, so that it works offline.
- **Table `confusable_pair`:** only the user's decision (contrast note, dismissed). Smaller note id first.
- **Routes with 501 stubs:** see `apps/api/src/modules/boosters/<stream>/index.ts`. Paths are fixed; more routes under `/boosters/` may be added.
- **Web:** `/practice/*`, `/leeches`, `/reader` render the stubs in `features/boosters/<stream>/`. `/notes/:id` is the word page; `CardNoteTools` and `ReaderNoteTools` are its slots. The practice hub links to `/leeches` and `/reader` (when their setting is on).
