# Roadmap — German Vocabulary Studio

Each phase ends with: CI green (typecheck, lint, tests, build), the app running in the devcontainer, a `PROGRESS.md` entry, and a commit + push. After Phase 0 approval, phases run back-to-back. The work only pauses for paid services, destructive actions, changes to approved architecture decisions, or real blockers.

| Phase | Scope | Exit criteria |
|---|---|---|
| **0 — Plan** ✅ (awaiting approval) | Research, Architecture, ADRs and Roadmap | Owner approves the key decisions |
| **1 — Foundation** | pnpm monorepo, TS 6 / ESLint 10 / Prettier, Docker Compose (Caddy, api, postgres, backup), Drizzle + first migrations, Better Auth (Argon2id, invite-only sign-up, roles, sessions, sign out everywhere, password change), admin seed CLI, security middleware, pino, OpenAPI skeleton, CI workflow, `.devcontainer`, design tokens (light/dark), app shell with navigation | Invite → register → login works end-to-end; cross-user test harness in place; CI green |
| **2 — Decks & notes** | Deck CRUD, manual note creation with type-specific fields (enforced by a DB CHECK), card generation per direction, tags, search/filters, move/bulk actions, duplicate detection, deck sharing (read-only) + copy, starter-deck framework | Isolation tests cover all new routes |
| **3 — Study** | ts-fsrs wrapper, queue ordering, four buttons with intervals, swipe hook (left = Hard, right = Easy, configurable), Previous, Undo (event-based), reverse cards, daily limits, day-start hour/time zone, leech flag, keyboard shortcuts, focus mode, card flip with reduced motion | E2E: study with buttons and swipes on the WebKit iPad profile |
| **4 — Generation** | Lexicon importer (kaikki EN + DE extracts → `dictionary_entry`/`dictionary_form`), Tatoeba importer (licence filter), frequency import (Leipzig), the dictionary-first pipeline, AI provider layer (Gemini adapter first, then Claude/OpenAI/Ollama), admin settings UI with Test connection, preview/edit UI with warnings, generation cache, limits, golden test set (≥50) | Golden set passes with no article/plural/verb-form regressions |
| **5 — Media** | Commons audio (MP3 transcodes) + Tatoeba audio with provenance, AudioController UI, image providers (Commons, Openverse, Unsplash hotlink), AI image fallback (labelled, approval required), media cache volume, attributions page | No-TTS lint rule; sentence audio only matched by exact sentence ID |
| **6 — Offline** | PWA (manifest, icons, injectManifest SW), Dexie store, deck download with licence-aware media cache, offline review queue, idempotent sync + replay, conflict handling, status indicator, reminders (in-app; web push only for installed PWAs if reliable) | E2E: offline review → reconnect → synced, with no duplicates |
| **7 — Insights** | Statistics from `review_log` (retention, heatmap, growth, forecast, time), recommendations (rule-based + AI-assisted), FSRS optimiser job (beta) | Every stat is reproducible from the logs (tested) |
| **8 — Import/Export** | `.apkg` (anki21b + legacy) with field mapping, media, optional revlog replay; CSV import with dry run; CSV/JSON export; full personal backup; admin dump/restore scripts | Zip-bomb and invalid-file tests; failed import leaves the data untouched |
| **9 — Learning boosters** | In this order: article trainer, typing mode, cloze, text reader/sentence mining, leech rescue, shadowing, word families/compounds, separable-verb highlighting, confusable pairs, listening drill, weekly insight, gentle streaks | Each booster has a settings toggle and tests |
| **10 — Hardening** | Full E2E suite, security review, iPad performance, accessibility pass, deployment docs tested (Pi + cloud), `USER_GUIDE.md`, polish | Release candidate |

## Known risks

| Risk | Mitigation |
|---|---|
| Drizzle 1.0 / Prisma churn | Pin exact versions; use the core query builder |
| ts-fsrs FSRS-7 vs a future FSRS-8 | Store the FSRS version per user; migrate by replaying logs |
| Wiktionary data quality varies | Dictionary values are shown with source and confidence; the user confirms uncertain gender |
| Lexicon import size (EN dump 2.9 GB gz) | Pre-filter in Codespaces/CI and ship a compact German artifact to the Pi |
| Half of Tatoeba German audio is unlicensed | Fewer sentences have audio; prefer Commons word audio; never fall back to TTS |
| Real iPad behaviour differs from Playwright WebKit | Manual iPad checklist in Phase 10 |
| Gemini free-tier data use, model retirements | Settings notice; models configurable |
