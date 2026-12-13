# Architecture — German Vocabulary Studio

Status: **Proposed (Phase 0, 2026-12-13)**. Decisions are justified in [`DECISIONS.md`](DECISIONS.md); evidence is in [`RESEARCH.md`](RESEARCH.md).

## 1. System overview

```mermaid
flowchart LR
  subgraph Client["iPad / desktop / phone — PWA"]
    UI["React 19 SPA<br/>(React Router 8, TanStack Query, Zustand)"]
    SW["Service worker<br/>(app-shell precache)"]
    IDB[("IndexedDB (Dexie)<br/>decks · cards · review queue")]
    CS[("Cache Storage<br/>licence-permitted media")]
    UI <--> IDB
    UI <--> CS
    SW --- UI
  end

  subgraph Server["Docker Compose (Pi 5 or cloud VM)"]
    Caddy["Caddy 2<br/>HTTPS · static SPA · /api proxy"]
    API["API — Node 26 + Express 5<br/>routes → services → adapters"]
    Jobs["pg-boss workers<br/>(same process, separate queues)"]
    PG[("PostgreSQL 18")]
    Media[("media volume<br/>cached audio/images")]
    Backup["pg backup container<br/>daily rotation"]
    Caddy --> API
    API --> PG
    Jobs --> PG
    API --> Media
    Backup --> PG
  end

  subgraph External["External providers (allowlisted)"]
    AI["Gemini · Claude · OpenAI · Ollama"]
    WM["Wikimedia Commons API"]
    TT["Tatoeba (exports + API)"]
    OV["Openverse"]
    US["Unsplash (hotlink only)"]
  end

  UI -- "HTTPS, same origin, cookie session" --> Caddy
  Jobs --> AI
  API --> AI
  API --> WM
  API --> OV
  API --> US
  Jobs --> TT
  Jobs --> WM
```

There is a single API process, which also runs the pg-boss workers. That is enough for a handful of users, and the API can be split into an API process and a worker process later through an env flag (`RUN_WORKERS`). There are no microservices.

## 2. Repository layout

```
/
├─ apps/
│  ├─ web/                 React PWA (Vite 8)
│  │  ├─ src/app/          router, providers, layout shell
│  │  ├─ src/features/     dashboard, decks, study, add, recommendations, stats, settings, import, boosters
│  │  ├─ src/components/   design-system components (shadcn/Base UI wrappers)
│  │  ├─ src/offline/      Dexie db, sync engine, media cache
│  │  ├─ src/lib/          api client, audio player, gestures (useSwipe)
│  │  └─ src/sw.ts         service worker (injectManifest)
│  └─ api/                 Express 5 API
│     ├─ src/routes/       thin HTTP layer (Zod-validated)
│     ├─ src/services/     business logic (decks, notes, study, generation, sync, stats, recommendations, import)
│     ├─ src/adapters/     ai/{gemini,anthropic,openai,ollama}, audio/{wikimedia,tatoeba}, images/{commons,openverse,unsplash,ai}
│     ├─ src/db/           Drizzle schema, migrations, query helpers
│     ├─ src/jobs/         pg-boss queues and handlers
│     ├─ src/auth/         Better Auth config, invite hook, guards
│     ├─ src/security/     CSRF, rate limits, SSRF-safe fetch, crypto (AES-GCM)
│     └─ scripts/          lexicon / Tatoeba / frequency importers, seed-admin, backup/restore
├─ packages/
│  ├─ shared/              Zod schemas + types (API contracts), FSRS wrapper, German text utils (normalise, umlaut folding, answer check)
│  └─ config/              tsconfig bases, ESLint flat-config presets
├─ e2e/                    Playwright tests (Chromium + WebKit iPad)
├─ fixtures/               recorded provider responses, golden German set, sample apkg/csv
├─ deploy/                 Caddyfile, compose overrides, backup/restore scripts
├─ .devcontainer/
└─ docs/
```

## 3. Backend layering

| Layer                       | Responsibility                                                                                  | Rule                                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **Routes**                  | Parse and validate with Zod, check auth and ownership via middleware, call a service, serialise | No business logic, no provider calls                                                         |
| **Services**                | Domain logic and transactions, always scoped by `userId`                                        | Receive `userId` explicitly; never trust IDs from the client without an ownership check      |
| **Repositories** (in `db/`) | Drizzle queries                                                                                 | Every user-owned query takes `userId` and filters by it                                      |
| **Adapters**                | External providers behind interfaces (`AiProvider`, `AudioProvider`, `ImageProvider`)           | All outbound HTTP goes through `safeFetch` (domain allowlist, timeout, size cap, MIME check) |
| **Jobs**                    | Long-running work through pg-boss                                                               | Idempotent handlers, with progress written to the `*_jobs` tables                            |

**Data isolation** is enforced in two places:

1. Every repository function requires a `userId`.
2. A test suite creates two users and asserts that every route returns 404 (never 403, to avoid leaking existence) for the other user's resources.

## 4. Data model

Postgres enums are `input_type`, `word_type`, `card_direction`, `card_state`, `rating`, `job_status`, `media_type`, `role`, `recommendation_status` and `example_source`.

```mermaid
erDiagram
  user ||--o{ session : has
  user ||--|| user_settings : has
  user ||--o{ deck : owns
  user ||--o{ invite : creates
  deck ||--o{ deck_share : "shared via"
  deck ||--o{ note : contains
  note ||--o{ note_example : has
  note ||--o{ card : generates
  card ||--o{ review_log : "reviewed in"
  note }o--o| media_asset : "image"
  note_example }o--o| media_asset : "audio"
  note }o--o| media_asset : "word audio"
  dictionary_entry ||--o{ dictionary_form : "inflected as"
  user ||--o{ recommendation : receives
  user ||--o{ generation_job : runs
  user ||--o{ import_job : runs
```

| Table                                               | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `user`, `session`, `account`, `verification`        | Owned by Better Auth (`user.role` comes from the admin plugin). The session row holds device info and expiry.                                                                                                                                                                                                                                                                                                                                                                              |
| `user_settings`                                     | 1:1 with the user. Holds time zone, day-start hour, desired retention, FSRS parameters and version, daily limits, swipe mapping, front layout, article colours, audio speed, and booster toggles.                                                                                                                                                                                                                                                                                          |
| `invite`                                            | `code_hash` (SHA-256), `created_by`, `expires_at`, `used_by`, `used_at`, `role`.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `deck`                                              | `owner_id`, name, description, `tags text[]`, `is_shared`, `reverse_enabled`, `version`, timestamps, `deleted_at`.                                                                                                                                                                                                                                                                                                                                                                         |
| `deck_share`                                        | `deck_id`, `shared_with_user_id` or `link_token_hash`, `permission` ('read').                                                                                                                                                                                                                                                                                                                                                                                                              |
| `note`                                              | `owner_id`, `deck_id`, `input_type`, `original_input`, `german`, `english`, `article`, `plural`, `infinitive`, `word_type`, `grammar jsonb` (type-specific), `cefr_level` + `cefr_estimated`, `tags[]`, `field_meta jsonb` (per-field `{source, confidence, warnings[]}`), `sources jsonb`, `image_asset_id`, `audio_asset_id`, `lemma_normalised`, `version`, timestamps, `deleted_at`. **CHECK:** when `input_type = 'sentence'`, `article`, `plural` and `infinitive` must all be NULL. |
| `note_example`                                      | `note_id`, `german`, `english`, `source` (tatoeba/ai/user), `source_id`, `author`, `licence`, `audio_asset_id`, `position`.                                                                                                                                                                                                                                                                                                                                                                |
| `card`                                              | `note_id`, `owner_id` (denormalised for fast due queries), `direction`, FSRS fields (`due`, `stability`, `difficulty`, `elapsed_days`, `scheduled_days`, `learning_steps`, `reps`, `lapses`, `state`, `last_review`), `suspended`, `is_leech`, `version`, `deleted_at`.                                                                                                                                                                                                                    |
| `review_log`                                        | `user_id`, `card_id`, `client_review_id uuid` (UNIQUE per user), `kind` (review/undo/manual_reset/import), `undoes_review_id`, `rating`, `reviewed_at`, `duration_ms`, `state_before jsonb`, `state_after jsonb`, `device`, `received_at`.                                                                                                                                                                                                                                                 |
| `media_asset`                                       | `type`, `provider`, `provider_ref`, `original_url`, `stored_path`, `mime`, `licence`, `licence_url`, `attribution`, `author`, `exact_text` (audio), `language`, `retrieved_at`, `caching_allowed`, `ai_generated`, `nc_licence`.                                                                                                                                                                                                                                                           |
| `dictionary_entry`                                  | `lemma`, `pos`, `gender`, `plurals[]`, `forms jsonb`, `ipa[]`, `audio_files[]`, `senses jsonb`, `separable`, `auxiliary`, `source` (en/de wiktionary), `source_revision`.                                                                                                                                                                                                                                                                                                                  |
| `dictionary_form`                                   | `form`, `form_normalised`, `lemma_entry_id`, `tags[]`. Used for lemmatisation (`ging` → `gehen`).                                                                                                                                                                                                                                                                                                                                                                                          |
| `tatoeba_sentence`, `tatoeba_link`, `tatoeba_audio` | Local index: text, author, `has_audio`, the English translations, and per-recording licence/author. **Unlicensed recordings are never imported.**                                                                                                                                                                                                                                                                                                                                          |
| `word_frequency`                                    | `lemma`, `rank`, `count`, `band`, `source`.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `recommendation`                                    | `user_id`, `lemma`, `reason`, `category`, `cefr_level`, `score`, `status`, `created_at`.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `generation_job`, `generation_cache`                | Status, input, result, provider and model, tokens, `cost_estimate`, errors. The cache is keyed by `(lemma_normalised, input_type, prompt_version)`.                                                                                                                                                                                                                                                                                                                                        |
| `provider_config`                                   | `provider`, `model`, `api_key_enc` (AES-GCM with key ID), `base_url`, `enabled`, `priority`, `daily_limit`.                                                                                                                                                                                                                                                                                                                                                                                |
| `import_job`, `import_staging`                      | Type, status, mapping, progress, and a results/error report.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `sync_rejection`                                    | Reviews that were refused (for example, because the card was deleted) and are reported to the user.                                                                                                                                                                                                                                                                                                                                                                                        |
| `booster_result`                                    | Article-trainer and listening-drill results ("gender mastery" stats).                                                                                                                                                                                                                                                                                                                                                                                                                      |

**Key indexes:**

- `card(owner_id, suspended, due)` where `deleted_at IS NULL`
- `review_log(user_id, reviewed_at)`
- `review_log(card_id, reviewed_at)`
- `note(owner_id, lemma_normalised)` for duplicate detection
- `dictionary_form(form_normalised)`
- `tatoeba_sentence` with a trigram/GIN index on text for lemma search

## 5. Key data flows

### 5.1 Add vocabulary (dictionary-first)

```mermaid
sequenceDiagram
  participant U as User (Add screen)
  participant API
  participant Lex as Lexicon (Postgres)
  participant Tat as Tatoeba index
  participant AI as AI provider layer
  participant Med as Media adapters
  U->>API: POST /api/generate {input, typeOverride?}
  API->>API: normalise, detect type, check duplicates, check cache
  API->>Lex: lemmatise (dictionary_form) + grammar facts
  API->>Tat: 2–3 short A1/A2 sentences with lemma, prefer licensed audio
  API->>AI: fill gaps only (translation nuance, usage, register, extra examples) — Zod-validated JSON
  API->>API: cross-check AI vs dictionary → dictionary wins, warnings + per-field source/confidence
  API->>Med: word audio (Commons, exact lemma), sentence audio (exact Tatoeba sentence ID), image candidates
  API-->>U: Preview DTO (fields, warnings, sources, image candidates, audio)
  U->>API: POST /api/notes (edited + approved preview)
  API->>API: re-validate, store note + examples + media provenance, create cards
```

Nothing is persisted as a note until the user approves the preview. Nouns with uncertain gender block saving until the user confirms the gender.

### 5.2 Study and review

1. The client fetches the queue (`GET /api/study/queue?deck=`). Ordering: overdue learning/relearning → due reviews (by due date, then card ID) → new cards up to the daily limit. The order is deterministic.
2. `preview()` from `packages/shared/fsrs` labels the four buttons locally, so it also works offline.
3. A rating writes a review event to the Dexie queue (UUIDv7) **first**, applies the new state locally, and the sync engine then flushes it to `POST /api/sync/reviews`.
4. Undo appends an `undo` event and restores `state_before` locally. Previous navigates the session history (a button, never a swipe).

### 5.3 Sync (see ADR-011)

`POST /api/sync/reviews` (batch, idempotent) → the server replays affected cards from their logs → `GET /api/sync/changes?cursor=` returns deltas and tombstones.

### 5.4 Media

Audio and image adapters return candidates with full provenance. When a user saves a note:

- assets with `caching_allowed = true` are downloaded server-side through `safeFetch` into the media volume and served from `/api/media/:id`;
- Unsplash assets are stored as hotlink URLs only, and the API triggers a `download_location` ping when one is picked.

The client offline download only fetches assets where `caching_allowed` is true.

## 6. Frontend structure

- **Routing:** `/` (dashboard), `/decks`, `/decks/:id`, `/study/:deckId?`, `/add`, `/recommendations`, `/stats`, `/settings/*`, `/import`, `/attributions`, `/login`, `/invite/:code`.
- **State:** TanStack Query handles server data, with persisted query keys for offline; Dexie holds offline decks and the review queue; Zustand holds the study session machine and UI preferences.
- **Study state machine:** states `front` → `revealed` → `committing` → `next`. The `committing` state latches each card, so a swipe and a button tap can never both fire.
- **Audio player:** a singleton `AudioController`. It plays only on tap, stops the previous clip, shows a playing indicator, retries on error and sets `playbackRate` from settings. No speech-synthesis API is referenced anywhere (an ESLint `no-restricted-globals` rule enforces this).
- **Design tokens:** colours, type scale, spacing, radii and shadows are defined in Tailwind `@theme`, with light and dark themes. Colours:
  - a warm neutral background and a single restrained green accent;
  - article colours: der = blue-ish, die = rose-ish, das = amber-ish, all muted, AA-contrast checked, and always paired with the written article.

## 7. Security summary

Argon2id with database sessions, HTTP-only `Secure` `SameSite=Lax` cookies, and rotation on login and password change. Same-origin deployment, Fetch-Metadata CSRF and helmet CSP/HSTS. Zod on every input and rate limits on sensitive routes. SSRF-safe fetching, and AES-GCM-encrypted provider keys that are never sent to the browser. Size, entry and ratio limits on uploads, which are processed in a job. `pnpm audit` and Dependabot run in CI. See ADR-003 and ADR-004.

## 8. Testing strategy

| Level       | Tooling                                            | Scope                                                                                                                                            |
| ----------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit        | Vitest 5                                           | FSRS wrapper, normalisation/lemmatisation, Zod validators, typing-mode answer check, sync merge/replay, licence filtering, swipe threshold maths |
| Integration | Vitest + real Postgres (devcontainer / CI service) | Every route, including the cross-user authorisation suite; providers mocked with recorded fixtures                                               |
| Golden set  | Vitest                                             | 50+ German entries (genders, plurals, strong and separable verbs, phrases, sentences) run against the pipeline with fixtures                     |
| E2E         | Playwright 1.66 (Chromium + WebKit "iPad Pro 11")  | Invite login, add → preview → edit → save, study with buttons and synthetic touch swipes, Undo/Previous, offline review → sync, CSV import       |

CI makes no live API calls and holds no keys.
