# Architecture Decision Records

Each ADR records its context, the decision, the alternatives and the consequences. Evidence and source links are in [`RESEARCH.md`](RESEARCH.md). Status values: _Proposed_ (awaiting owner approval), _Accepted_, _Superseded_.

All ADRs below were proposed in Phase 0 and **accepted by the owner on 2026-12-13**.

---

## ADR-001 — PostgreSQL instead of MongoDB

- **Context:** The data is relational (users → decks → notes → cards → review logs), and statistics need aggregate SQL. Deployment may be a Raspberry Pi 4, where official MongoDB 5+ builds don't run.
- **Decision:** PostgreSQL **18.x** (official `postgres:18` image, amd64 + arm64). PostgreSQL 19.0 was released on 2026-11-19; we upgrade once 19.x has matured. JSONB is used only for type-specific grammar details, field confidence/sources and provider-specific metadata.
- **Alternatives:** MongoDB (rejected: relational data, Pi 4 support); SQLite (simple, but weaker concurrency for several users plus background jobs, and no pg-boss).
- **Consequences:**
  - Use the `postgres:18` data path `/var/lib/postgresql`, not `/var/lib/postgresql/data`.
  - Use real foreign keys, enums and indexes.
  - The job queue lives in the same database.

## ADR-002 — Drizzle ORM instead of Prisma

- **Context:** We need type safety, SQL migrations, strong raw-SQL ergonomics for statistics, JSONB, enums, a small footprint on arm64 and a monorepo that shares Zod schemas.
- **Decision:** **Drizzle ORM + drizzle-kit**, versions pinned exactly. We start on the latest **stable 0.45.x line with drizzle-zod**. We use mainly the SQL-like core query builder, which changes little between versions, so moving to 1.0 when it is stable is a small step. Migrations are generated SQL files committed to git and run on deploy.
- **Alternatives:**
  - Prisma 7: good DX, but `prisma@latest` currently resolves to a breaking 8.0 RC, and its raw SQL is less ergonomic.
  - Drizzle 1.0 RC: newest API, but breaking changes are still landing.
- **Consequences:**
  - No native binaries.
  - Zod insert/select schemas are derived from tables.
  - We write more SQL by hand, which suits statistics.

## ADR-003 — Authentication: Better Auth + Argon2id + custom invites

- **Context:** The app needs:
  - invite-only registration with single-use, expiring codes;
  - admin/member roles;
  - server-side sessions with HTTP-only, SameSite cookies;
  - session rotation, "sign out everywhere" and password change;
  - Google OAuth later, so the design must leave room for it;
  - adherence to OWASP guidance.
- **Decision:** **Better Auth 1.7.x** with:
  - the Drizzle adapter and database sessions;
  - the `admin` plugin for roles;
  - `cookieCache` **disabled**, so revocation takes effect immediately.

  Password hashing is **Argon2id via `@node-rs/argon2`** (prebuilt arm64) with the OWASP minimum parameters m=19456 KiB, t=2, p=1. Better Auth's own example parameters are too heavy for a Pi. Invites are our own `invites` table, which stores only a SHA-256 hash of the code. A `before` hook on sign-up validates the code and consumes it atomically in a transaction. Public sign-up is disabled otherwise. The first admin is created by a CLI seed command.

- **Alternatives:**
  - A hand-rolled session system following the Lucia/Copenhagen Book guidance: full control, but more security-sensitive code to own.
  - Passport and express-session with connect-pg-simple: dated, with no releases since 2023/24.
  - Lucia itself: deprecated.
- **Consequences:**
  - Better Auth owns its tables (`user`, `session`, `account`, `verification`). These map to the spec's `users` and `sessions`. App-specific user settings live in a `user_settings` table.
  - Better Auth is ESM-only, so the API is ESM throughout.
  - Its CSRF/origin checks cover only `/api/auth/*`; our routes get their own (ADR-004).
  - Google OAuth later is a configuration change.

## ADR-004 — Web security baseline

- **Decision:**
  - **Same-origin deployment:** Caddy serves the SPA and proxies `/api`, so no CORS is needed. Strict CORS (no origins allowed) stays as defence-in-depth.
  - **CSRF:** Fetch Metadata (`Sec-Fetch-Site` must be `same-origin` for state-changing requests), with an `Origin` check as fallback, plus a required `application/json` content type and `SameSite=Lax` cookies. This follows the current OWASP CSRF cheat sheet. `csurf` is deprecated; `csrf-csrf` is available should tokens ever be needed.
  - **Security headers:** helmet 9 (CSP without `unsafe-inline` scripts, HSTS in production).
  - **Rate limiting:** express-rate-limit 8 on login, invites, generation and media search.
  - **Validation:** Zod on every request.
  - **SSRF:** an outbound fetch helper with a domain allowlist, a timeout, a size cap and content-type checks.
  - **Provider API keys:** AES-256-GCM with a random 12-byte IV and a key ID (`v1:`) for rotation; never returned to the browser.
- **Alternatives:** a synchroniser-token CSRF (unnecessary for a same-origin JSON API).

## ADR-005 — Monorepo, package manager and tooling

- **Decision:**
  - **Layout:** a pnpm 12 workspace containing `apps/web`, `apps/api`, `packages/shared` (Zod schemas, types, German text utilities, FSRS wrapper) and `packages/config` (tsconfig and ESLint presets).
  - **pnpm** is pinned via `packageManager` and installed with `pnpm/setup` in CI and a standalone install in Docker. Corepack is gone from Node ≥25.
  - **Node 26 LTS** with **TypeScript 6.0.x pinned**. TS 7 breaks typescript-eslint today.
  - **Linting and formatting:** ESLint 10 (flat config) with typescript-eslint 8, and Prettier with the Tailwind plugin.
- **Alternatives:**
  - npm workspaces: slower, weaker isolation.
  - Turborepo/Nx: unnecessary at this size.
  - Biome: good, but its Tailwind class sorting is less mature.

## ADR-006 — API stack

- **Decision:**
  - **Server:** Express 5.3 (async errors are forwarded automatically).
  - **Validation:** Zod 4.6 schemas from `packages/shared`, used by both the web client and the API.
  - **API docs:** an OpenAPI 3.1 document generated with **zod-openapi** and served at `/api/docs`.
  - **Logging:** pino 10 with pino-http, redacting secrets, cookies and authorization headers.
  - **Errors:** central error middleware maps to RFC 9457 problem+json.
  - **Code layout:** routes → services → adapters (external providers). Route handlers never call providers directly.
  - **Background jobs:** **pg-boss 12** for imports, lexicon/Tatoeba import, generation, the FSRS optimiser and backups-to-disk checks.
- **Alternatives:**
  - graphile-worker: also good; pg-boss has richer retry/cron/dead-letter support.
  - BullMQ: needs Redis, which means extra infrastructure.

## ADR-007 — Frontend stack

- **Decision:**
  - **Core:** React 19.3, Vite 8, Tailwind CSS 4.3 (CSS-first `@theme` tokens) and shadcn/ui on **Base UI**, the current default primitives.
  - **Routing:** React Router 8 in **data mode**. Framework mode is unnecessary for an offline SPA.
  - **State and forms:** TanStack Query 5 for server state, Zustand 5 for light UI state, and React Hook Form with `@hookform/resolvers` and Zod.
  - **Offline storage:** Dexie 4 with dexie-react-hooks.
  - **Charts:** visx primitives (the heatmap and small charts), lazy-loaded on the Statistics route.
  - **Animation:** Motion only where it adds value, via LazyMotion.
- **Alternatives:** TanStack Router (also good, but the spec names React Router); Recharts (heavier, around 178 kB gzip).

## ADR-008 — PWA and offline tooling

- **Decision:** **vite-plugin-pwa 2 in `injectManifest` mode** (Workbox 7.4) with our own service worker.
  - **Precache:** only the app shell is precached.
  - **Media caching:** media is **never** cached by blanket runtime rules. The app explicitly downloads deck media into Cache Storage, indexed in Dexie, **only when the asset's `caching_allowed` flag is true**. Unsplash images are never cached.
  - **Persistent storage:** `navigator.storage.persist()` is requested.
  - **Sync:** runs in the foreground because iOS has no Background Sync: on app start, on `online`, on `visibilitychange` → visible, and at the end of a session.
- **Alternatives:** Serwist 9 (a maintained fallback with the same model); hand-written Workbox.

## ADR-009 — Gestures

- **Decision:** a **hand-rolled `useSwipe` hook on Pointer Events**:
  - `touch-action: pan-y` before the gesture starts and `none` while dragging, with `setPointerCapture`;
  - distance and velocity thresholds;
  - a drag transform with a label showing which rating will apply;
  - mouse and touch through one code path;
  - no animation under reduced motion;
  - a per-card "rating committed" latch in the study state machine, so a swipe and a button can never both fire for one card.

  The mapping (default left = Hard, right = Easy) comes from user settings.

- **Alternatives:** `@use-gesture/react` (unmaintained since 2024-03); Motion drag (heavier, and harder to guarantee single-fire).
- **Consequences:** Swipes are tested with synthetic pointer/touch events in Playwright (WebKit, iPad Pro 11 descriptor). Real-iPad QA is still needed in Phase 10.

## ADR-010 — FSRS scheduling

- **Decision:** **ts-fsrs 6.0.x**, wrapped in `packages/shared/fsrs`.
  - **Algorithm:** FSRS-7, the library default.
  - **Parameters:** `request_retention` is per user (default 0.90), with fuzz enabled. Fuzz is deterministic because it is seeded by card ID and review count.
  - **Interval labels:** `preview()` returns all four outcomes to label the buttons.
  - **Reviews:** `review()` applies a rating.
  - **Undo:** a compensating "undo" log; the previous card state is restored from the snapshot stored in the log.
  - **Rebuilding state:** `Reschedule.replay()` rebuilds card state from `review_logs`, and is used for sync, Anki history import and parameter changes.
  - **Day boundary:** the user's time zone plus day-start hour (default 04:00) defines "today".
  - **Optimiser:** `@open-spaced-repetition/binding` 0.6.x runs as a pg-boss job. It is offered once a user has ≥ 64 eligible cards with history (the fsrs-rs minimum), and a before/after comparison is shown.
- **Consequences:**
  - The FSRS version and the parameters are stored per user. A future FSRS version change requires an explicit migration job that rebuilds card states by replaying the logs.
  - The optimiser is marked "beta" in the UI.

## ADR-011 — Offline sync and conflict policy

- **Context:** iPad reviews happen offline, so sync must be idempotent and safe across devices.
- **Decision:**
  1. **Reviews are an append-only event log.** Each review carries a client-generated UUIDv7 (`client_review_id`, UNIQUE per user). The client also sends the card's state as it was when the review was made.
  2. **Upload and replay.** The client uploads queued events in order. The server inserts them with `ON CONFLICT DO NOTHING`, so a duplicate upload is a no-op. It then **recomputes each affected card's FSRS state by replaying all of the card's non-undone logs in `reviewed_at` order**. The server is the source of truth for scheduling.
  3. **Undo is an event** (`undo` referencing the `client_review_id`), never a destructive delete. This makes it offline-safe and replayable.
  4. **Note content edits use last-writer-wins per note**, based on `updated_at` plus a `version` counter. A stale edit returns 409 with the current note, and the UI offers to keep mine or keep theirs.
  5. **Deleted or suspended cards:** reviews for a card that was deleted elsewhere are stored in a `sync_rejections` report and shown as "N reviews skipped (card deleted)". They are never silently dropped. Reviews for suspended cards are accepted.
  6. **Download.** After the upload, the client pulls the deltas changed since its last sync cursor (`updated_at > cursor`, including tombstones).
- **Alternatives:** "latest device state wins" for cards, which is fragile because two devices reviewing the same card offline would lose reviews.

## ADR-012 — Data sources and licences

- **Decision:**
  - **Lexicon:**
    - **Main source: the kaikki.org raw English-Wiktionary extract**, stream-filtered to `lang_code=="de"` because it has English glosses.
    - **Additional source: the German-Wiktionary (dewiktionary) extract**, which supplies gender, separability (`trennbar`) and full conjugation/declension tables.
    - A small importer CLI streams the gzip files. Filtering runs on the dev machine or in a GitHub Action, which produces a compact German-only artifact for the Pi.
    - We build `dictionary_entries` plus a `dictionary_forms (form → lemma)` table from `form_of` and `forms[]`.
    - Licence: CC BY-SA 4.0. Wiktionary is credited on the attributions page, and exported decks containing Wiktionary content are marked CC BY-SA 4.0.
  - **Sentences:**
    - **Tatoeba weekly per-language exports:** `deu_sentences_detailed`, `deu-eng_links`, the English sentences, and `deu_sentences_with_audio`.
    - Sentences are CC BY 2.0 FR, with a username credit and a link to each sentence.
    - Audio: **recordings with an empty licence are dropped at import**. CC BY and CC BY-NC are kept, each with its licence stored, and NC is flagged so it can be purged if the app is ever monetised.
    - The weekly refresh job is optional.
  - **Audio files:**
    - Wikimedia Commons files, with licence, author and attribution fetched via `imageinfo&iiprop=extmetadata` in batches of 50. HTML in the `Artist` field is stripped.
    - Tatoeba audio comes from `tatoeba.org/audio/download/{id}` and is MP3.
    - **We serve MP3**: Commons `mp3_url` transcodes or Tatoeba MP3. Ogg is not used because it fails on iPadOS < 18.4.
    - Audio is cached on our server and offline where the licence allows (CC BY, BY-SA and BY-NC all permit copying with attribution).
    - **No TTS anywhere.** No speech-synthesis code path exists, and a lint rule bans `speechSynthesis`.
  - **Images:**
    - **Wikimedia Commons and Openverse** are the main providers: they are cacheable, with per-file licences.
    - **Unsplash is an optional, hotlink-only provider.** It needs a free API key, a `download_location` ping when an image is picked, and UTM credit links. Its images are flagged `caching_allowed=false` and show a placeholder offline.
    - The AI image fallback runs through the provider layer and is flagged `ai_generated`.
  - **Frequency:** a Leipzig Corpora Collection German word list (CC BY 4.0), lemmatised through our form table.
  - **CEFR:** no openly licensed German CEFR list exists, and the Goethe lists are copyrighted. The CEFR level is therefore **estimated** from frequency bands, optionally refined by an AI estimate. It is always labelled "estimated" and editable.
  - **Wikimedia etiquette:** a descriptive User-Agent with contact details taken from the environment, serial requests, ≤2 parallel media downloads, and standard thumbnail widths only.
  - **Forvo:** not used in v1 (paid, and it forbids caching). The audio provider interface keeps room for it.
- **Consequences:** Every media asset and example stores its provenance: provider, source URL, author, licence, licence URL, attribution text, retrieval date, `caching_allowed` and `ai_generated`.

## ADR-013 — AI provider layer

- **Decision:**
  - **Interface:** `AiProvider { id; generateStructured<T>(zodSchema, messages, opts) → {data, usage, model, latencyMs}; generateImage?(prompt, opts); testConnection() }`. There is one adapter file per provider, registered in a registry.
  - **Order:** Gemini first (`@google/genai`, with a configurable default model), then Anthropic (`@anthropic-ai/sdk`), OpenAI (`openai`, Responses API) and Ollama (plain `fetch`, base URL).
  - **SDK loading:** each SDK is imported lazily.
  - **Structured output:** `z.toJSONSchema()` produces the schema passed to the provider's native structured-output feature. The response is **always re-validated with Zod**, with one repair retry.
  - **Reliability:** a timeout of 30 s, exponential backoff with jitter, and fallback to the next enabled provider by priority.
  - **Cost tracking:** a configurable price table per model, used to estimate cost from usage.
  - **Prompt-injection hygiene:** user text goes only inside delimited data fields, never as instructions.
  - **Caching:** results are cached by (normalised lemma, input type, prompt version).
  - **Limits:** a daily per-user generation limit.
- **Consequences:**
  - **Gemini's free tier lets Google use the data**, so the settings page shows this notice. The owner decides whether to use a paid key.
  - Google is retiring some model IDs and changing prices in early 2027, so model names are never hard-coded beyond the defaults, which can be changed in Settings.

## ADR-014 — Anki and CSV import

- **Decision:**
  - **`.apkg` reading:** `yauzl` reads the zip, with limits on entry count, per-entry size and total uncompressed size; the same limits apply to the zstd output. **`collection.anki21b`** is decompressed with `node:zlib` zstd, and `collection.anki21`/`.anki2` is used as the legacy fallback. The database is read with `node:sqlite`, or `better-sqlite3` if `node:sqlite` proves unstable.
  - **Media and mapping:** we decode the protobuf/zstd media map. Queries never sort by `COLLATE unicase` columns.
  - **Imported content:** notes are imported through a field-mapping preview. History is optional: revlog is replayed into FSRS.
  - **CSV:** `csv-parse` 7 (streaming), with a dry run, validation and an error report.
  - **Jobs:** imports run as pg-boss jobs inside one transaction per batch, with a staging table, so a failed import never touches existing data.

## ADR-015 — Deployment and hosting

- **Decision:**
  - **Docker Compose stack:** `caddy` (v2.11, automatic HTTPS, serves the built SPA, proxies `/api`), `api` (`node:26-trixie-slim`, runs migrations on start), `postgres:18` and `backup` (`prodrigestivill/postgres-backup-local:18`, daily/weekly/monthly rotation). Every image is multi-arch.
  - **Recommended home setup:** Raspberry Pi 5 (8 GB) + NVMe SSD + 64-bit Raspberry Pi OS (Trixie). **Tailscale** provides access for the owner and friends: free for ≤6 users, with real Let's Encrypt certificates for the `*.ts.net` name, which iOS PWA install needs. Rename the machine before issuing certificates (certificate transparency logs are public).
  - **No-install alternative for friends:** Cloudflare Tunnel + Access, which needs the owner's own domain. Cloudflare's terms about audio-heavy traffic are noted.
  - **Cloud option:** an Oracle Cloud Always Free Ampere VM (now 2 OCPU / 12 GB) running the same Compose stack. The managed alternative is Koyeb free (Frankfurt) + Neon free Postgres.
  - **CI:** GitHub Actions running checkout v7, setup-node v7 and pnpm/setup. Postgres runs as a service container. Multi-arch images are built on **native `ubuntu-24.04-arm` runners** where available, otherwise with QEMU, and pushed to GHCR.
  - **Dev:** a Codespaces devcontainer with Compose and Postgres, with Playwright limited to Chromium + WebKit.

---

## ADR-016 — Parallel build with worktree-isolated subagents

_Added 2026-12-13, after Phase 1. Accepted by the owner._

- **Context:** Phases 2–10 contain streams that are largely independent (study/FSRS, lexicon and AI backend, media adapters, offline, statistics, import/export, boosters). Building them one after another is slow. Parallel work needs a way to avoid edit conflicts, and the research and planning documents must not be damaged by concurrent writers. The development machine is small (2 cores), so test-suite load matters too.
- **Decision:** Work in waves (section 25 of `MASTER_PROMPT.md`). The main agent builds Phase 2 and then defines **contracts** for later waves (all database tables and migrations, shared Zod schemas and types, route stubs, provider interfaces) and writes `docs/OWNERSHIP.md`. Worker subagents (`.claude/agents/feature-worker.md`, `isolation: worktree`) then build one stream each in a separate git worktree and branch, inside folders they own, and never touch shared files. They use their own test database and ports and report needed shared-file changes instead of making them. The main agent merges branches one at a time, running the full tests after each merge, and builds the cross-stream integration. At most 2 workers run at once. The research and planning docs are read-only for workers; only the main agent appends to them.
- **Alternatives:**
  - **A single agent for everything:** simplest and conflict-free, but slower, because independent streams are built serially.
  - **Agent teams:** rejected. They are experimental, they do not isolate files in worktrees, and teammates are not restored when a session is resumed.
- **Consequences:** More upfront design work in Wave 1 (contracts), and some duplicated context per worker. In return, streams run in parallel without file conflicts, each branch is reviewable and revertible, and merges are sequential and tested.

## ADR-017: FSRS-6 for now, FSRS-7 later (2026-12-13)

**Status:** accepted (main agent, after Stream A's report). ts-fsrs 6 supports FSRS-7, but FSRS-7 needs a `stabilityFast` value and fractional `scheduledDays`, and the `card` table has neither. The scheduler is pinned to FSRS-6 through a single constant (`SCHEDULER_MODEL` in `packages/study`). Switching later means one migration (`stability_fast double precision not null default 0`, `scheduled_days` to `double precision`), the matching `cardMemorySchema` change and a replay of the review log, which is why reviews are stored as an event log (ADR-011).

## ADR-018: Hotlinked images and the page CSP (2026-12-13)

**Status:** accepted. Unsplash photos must be hotlinked, and Openverse and Wikimedia images are referenced by URL, not stored. The web CSP therefore allows images from exactly three hosts besides `'self'`: `upload.wikimedia.org`, `images.unsplash.com` and `api.openverse.org` (Openverse's thumbnail proxy is stored instead of arbitrary original hosts). Audio is always stored as MP3 on our side. Study cards carry `imageUrl` for the hotlink.

## ADR-019: AI fills gaps only (2026-12-13)

**Status:** accepted. The generation pipeline asks the dictionary first (article, plural, infinitive, principal parts, translations), then Tatoeba for examples, then a frequency list for an estimated level. AI is called only to fill what is still missing (translation, usage note, category, an example) and its output is re-validated with Zod. Any article, plural or infinitive that only the AI supplied is marked "AI" and must be confirmed by the user before saving. If no provider is configured or the daily limit is reached, the draft is dictionary-only and says so. User text is passed to the model as a JSON data field, never inside the instructions. AI results for single words are cached per lemma and prompt version.

## ADR-020: Offline sync and conflicts (2026-12-24)

**Status:** accepted (main agent, from the offline stream's proposal).

- **Context:** cards are reviewed on several devices, some of them offline for days.
- **Decision:**
  - Reviews and undos are events with a client-made UUID. A device keeps them in a persistent queue and sends them in order. The server applies each event once and answers "duplicate" for ids it knows, so a device can always send again.
  - The server is the authority. A card's schedule is recomputed from its full review log in order of review time, so it does not depend on which device synced first. Imported cards are replayed from their imported state.
  - Content is edited online only, so the server version always wins on a device.
  - Answers for a suspended card are accepted. Answers for a deleted or unknown card, an undo without its review, a clock too far ahead, or a reused id are refused, recorded in `sync_rejection` and shown to the user. They never block the rest of the queue.
  - The pull cursor uses Postgres transaction ids, not `updated_at`: a slow transaction could otherwise commit rows behind a cursor that was already handed out. A page may repeat a row but never skips one. After a database restore the cursor is refused (410) and the device downloads again.
  - Study reminders are in-app only. Web Push would need keys, a subscription table, a push library and a scheduler.
- **Consequences:** a schedule shown offline is a prediction and may change after a sync. Two offline devices together can exceed the daily limits. Rows must be deleted softly, because a hard delete never reaches a device. Downloading one deck stores the text of all the user's own decks.

## ADR-021: Import and export details (2026-12-24)

**Status:** accepted (main agent, from the imports stream's report). Refines ADR-014.

- **One transaction per commit** instead of one per batch: a failed import writes nothing and can be repeated.
- **Own zip directory reader with fflate** instead of `yauzl`. Limits on entries, ratio and bytes are enforced on the data actually produced, for the zip and the zstd layer. SQLite files are read in a separate thread without environment variables, with a heap limit and a deadline.
- **Recordings from Anki packages are never imported**, because their speaker and licence are unknown and they could be computer-generated. They are counted and flagged.
- **Imported pictures** are private to the owner, are not shown to people a deck is shared with, and are not stored offline.
- **Articles and plurals** are copied only when the file states them. Gaps stay empty and flagged.
- **`GET /api/exports/anki`** returns a text file for Anki's "Import File", not an `.apkg`.

## ADR-022: Learning boosters (2026-12-24)

- **Practice never changes a schedule.** Trainers, drills and typed answers write to `booster_result`; only a rating of a study card writes to `review_log`. A typed answer suggests a rating, and the user gives it.
- **Gap cards are cards of their own** with a snapshot of the sentence, so a later edit of the note does not change what was learned. A gap needs a form that the note or the dictionary confirms.
- **Difficult words recover.** The leech flag goes once stability reaches 21 days and comes back when the card is forgotten again (`leechAfter` in `packages/study`).
- **The text reader never decides an ambiguous word.** Every reading is offered. Relations based only on spelling are called "possibly related", and compounds are split only if every part is a dictionary word and the article fits.
- **Pasted texts and own voice recordings stay on the device** and are removed at sign-out. A sentence goes to the AI provider only when the user asks for its translation.
- **Rest days are derived, not stored.** With the setting on, the first missed day of an ISO week does not end a streak and does not count.
- **Weekly report:** same functions as the statistics page, exactly one suggestion by written rules, no AI.
- **Logs contain no user values.** Failed queries are logged with statement, code and stack only.

## ADR-023: Hardening after the reviews (2026-12-24)

**Status:** accepted. Two read-only reviews (security, accessibility) looked at the finished Wave 4.

1. **AI limits count what costs money.** Requests in flight are reserved before the count, and an answer that the app cannot use counts too. An outage or a wrong key does not. A provider that was never set up starts with 100 answers per person and day; an administrator can change that or remove the limit. The reservation lives in the memory of the one API process.
2. **Every pattern that runs over user text must be linear.** One regular expression in the reader could stop the server for everybody. `test/boosters/reader/text.test.ts` measures 20,000 characters of the worst inputs.
3. **Uploads are limited before the body is read:** 20 per person in 15 minutes, two at a time for the whole server, no compressed request bodies, five analysed files waiting per person.
4. **Failed sign-ins are also counted per account** (40 in 15 minutes). Somebody could lock a friend out for that time on purpose. For a private app this is the smaller evil.
5. **An ended session removes the words from the device.** Only answers that were not sent yet stay. A sign-out that the server refuses is delivered before the session can be used again.
6. **No password reset by e-mail.** The app sends no e-mail. `cli/reset-password.ts` sets a random password and ends all sessions; it needs access to the server.
7. **Success messages are read out from one permanent region** (`lib/announce.tsx`), because screen readers often skip a region that appears together with its text.
8. **Single-key shortcuts and automatic advance can be switched off** (WCAG 2.1.4 and 2.2.1).

## ADR-024: What counts as a form, and words with the same spelling (2026-12-24)

**Status:** accepted. The complete German and English Wiktionary data showed what the small test files did not.

1. **A form needs a grammatical tag** (case, number, person, tense, comparison). Abbreviations, diminutives and male or female counterparts ("Bruder" for "Schwester") are other words. Forms are stored bare: "ich rufe an" becomes "rufe an" with its person.
2. **Personal pronouns get no form table.** Their pages list each other's forms.
3. **What was typed decides the reading:** first the article, then the capitals, then ordinary words before surnames.
4. **The same spelling with another article or plural is another word.** Unless the article was typed, the user has to confirm it, and the app names the other word. The same applies to the plural ("Bank": Bänke, Banken). Sentences for such words are marked and not selected.
5. **A separate form page belongs to the homonym whose table has that form.** Only if none has it, it is linked to all of them.

## ADR-025: Personal schedule, the FSRS optimiser (2026-12-24)

**Status:** accepted. Refines the optimiser part of ADR-010.

1. **Package:** `@open-spaced-repetition/binding` 0.6.3 (pinned, public beta) with the FSRS-6 model that the scheduler uses. It runs natively on a background thread. 90,000 simulated answers took half a second, so it runs inside the request and not as a job, one calculation at a time.
2. **At least 400 answers** given on a later day than the one before (ADR-010 said 64, the technical minimum).
3. **Proof before a proposal:** the weights are fitted to the older 80 % of the answers and compared with the current schedule on the newest 20 %. Only a gain of at least 1 % (log loss) together with a smaller calibration error is offered; a simulated average learner reached 0.8 % by chance. The accepted weights are then fitted to all answers.
4. **Nothing changes without a click,** and "Back to the standard schedule" is always there. Planned dates stay; every card changes with its next answer. Undoing an answer, or an offline answer that arrives late, can recalculate a card with the new weights.
5. **Clients cannot set weights.** They live in the settings (`personalSchedule`), so offline study uses them too, but `PATCH /me/settings` ignores them. A proposal is kept in memory for one hour.
