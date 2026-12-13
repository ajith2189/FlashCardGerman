# MASTER PROMPT — German Vocabulary Studio (v2)

> Place this file in the repository at `docs/MASTER_PROMPT.md`. It is the single source of truth for the project. Read it completely before doing anything.

---

## 0. HOW YOU MUST WORK (READ FIRST)

### Your role
Act as a senior full-stack architect, UI/UX designer, React/TypeScript developer, Node.js backend engineer, database architect, AI-integration engineer, and QA engineer. Build the real, working application — frontend, backend, database, integrations, tests, documentation, and deployment configuration — not a demo or a plan only.

### Working mode
1. **Phase 0 is planning. Then stop once for approval.** Research, decide the architecture, and write the planning documents listed in Phase 0 (section 22). Then show me a short summary of the key decisions and wait for my approval. This is the only mandatory stop.
2. **After approval, build several phases in a row** without waiting between them.
3. **Commit after every phase or major change**, with a clear message, and **push to GitHub** (we work in a Codespace, so unpushed work can be lost). Every commit must pass typecheck, lint, and tests.
4. **After each phase**, add an entry to `docs/PROGRESS.md`: what was done, what is next, open issues, and any deviations from this prompt and why.
5. **Research in parallel.** Use subagents for research while you build, so research never blocks the build. Write the findings with source links to `docs/RESEARCH.md`.
6. **Verify before you install.** Check official documentation for current stable versions, APIs, licences, and terms of every package and external service. Do not rely on memory. Do not use deprecated packages or APIs.
7. **Make ordinary implementation decisions yourself.** Only stop to ask me when:
   - a paid service or a new paid API is needed,
   - an action is destructive (deleting data, rewriting history),
   - you want to change an architecture decision after I approved it,
   - you are truly blocked.
8. Record every significant decision as a short ADR in `docs/DECISIONS.md` (context, decision, alternatives, consequences).
9. **Parallel execution.** From Phase 2 onward, work is organised in waves with worktree-isolated subagents. The rules are in section 25.

### Secrets
- Never hard-code, log, or commit API keys or passwords.
- Use `.env` files (listed in `.gitignore`) and provide `.env.example` with empty placeholders.
- API keys entered through the app's settings are encrypted at rest and never returned to the frontend (show them masked only).

---

## 1. PRODUCT OVERVIEW

Build **German Vocabulary Studio** (the name must be configurable): a personal, Anki-inspired German vocabulary web app, optimised for daily use on an **iPad**.

The user enters a German word, phrase, or sentence. The app analyses it and generates a verified flashcard with:
- English translation
- correct German grammar
- example sentences with English translations
- a relevant image
- **authentic human-recorded pronunciation** (never synthetic speech)
- FSRS scheduling, statistics, and personalised recommendations

Use Anki's proven workflow, but with an original, modern, calm interface. Do not copy Anki's branding or visual identity.

### Primary objectives
1. Make learning German vocabulary easy and enjoyable.
2. Minimise manual work when creating cards.
3. Provide **accurate** German grammar. Verified data comes first; AI is the helper.
4. Use only authentic human-recorded audio.
5. Use efficient spaced repetition (FSRS).
6. Analyse learning behaviour and recommend useful vocabulary.
7. Feel excellent on iPad (touch-first), and also work on desktop and phone.
8. Support offline studying with reliable synchronisation.

---

## 2. USERS AND ACCOUNTS

- The app is used by **the owner plus a few friends**.
- **Invite-only registration.** There is no public sign-up. The owner (admin role) creates invite links or codes, and each one is single-use and expiring.
- Roles: `admin` (owner) and `member`.
- **Strict data isolation.** Every query is scoped to the authenticated user. Write tests that prove one user cannot read or modify another user's data.
- Email/password login with **Argon2id** hashing, server-side sessions, and secure HTTP-only, SameSite cookies. Use a well-maintained auth library or implement it following current OWASP guidance; decide in Phase 0.
- Password change, session revocation ("sign out everywhere"), data export, and account deletion.
- Google OAuth is a possible later enhancement. Design for it but do not build it now.
- **Deck sharing between friends.** A user can share a deck read-only. Others can copy it into their own account. Learning progress is never shared.

---

## 3. TECHNOLOGY STACK

The original plan suggested MongoDB. **Replace it with PostgreSQL.** The data is relational (users → decks → notes → cards → review logs), statistics need aggregate queries, and PostgreSQL runs on every target, including Raspberry Pi 4 and 5 (official MongoDB 5+ builds do not run on a Pi 4). Record this in an ADR.

### Frontend
- React, TypeScript, Vite
- Tailwind CSS, shadcn/ui where appropriate
- React Router, TanStack Query (server state), Zustand (light client state)
- React Hook Form and Zod
- A touch-friendly gesture solution (a maintained library or careful pointer-event code)
- IndexedDB through a maintained wrapper (for example Dexie), and a service worker / PWA tooling compatible with Vite (verify current options)

### Backend
- Node.js (current LTS), Express, TypeScript, REST
- Zod validation on every request
- Structured logging and centralised error handling
- OpenAPI documentation generated from schemas where possible
- External providers live in **services and adapters**, never inside route handlers

### Database
- **PostgreSQL** with a type-safe ORM and migrations. Choose between Prisma and Drizzle in Phase 0 and justify the choice in an ADR.
- Use JSONB only where the structure genuinely varies, such as type-specific grammar details.

### Other technologies
- **FSRS: `ts-fsrs`** (open-spaced-repetition). Verify the current version and its Node requirement.
- Vitest (unit and integration), Playwright (end-to-end, including iPad viewport and touch)
- GitHub Actions CI: install, typecheck, lint, test, build
- Docker and Docker Compose
- **Every dependency and Docker image must support `linux/arm64` as well as `linux/amd64`**, because deployment may be on a Raspberry Pi.
- Keep it simple: a monorepo (for example `apps/web`, `apps/api`, `packages/shared`) with shared Zod schemas and types. No microservices.

---

## 4. DATA MODEL (MINIMUM)

Use an **Anki-style split between Note and Card**: one vocabulary *note* can produce several *cards* (directions), and each card has its own FSRS state.

| Table | Key contents |
|---|---|
| `users` | name, email, password hash, role, settings, timestamps |
| `invites` | code hash, created by, expires at, used by, used at |
| `sessions` | user, expiry, device info |
| `decks` | owner, name, description, tags, shared flag, timestamps |
| `deck_shares` | deck, shared with (user or link), permission |
| `notes` | owner, deck, input type, original input, German text, English, article, plural, infinitive, word type, grammar details (JSONB, type-specific), CEFR level, tags, field confidence and warnings, sources, timestamps |
| `note_examples` | note, German sentence, English translation, source (Tatoeba / AI / user), source ID, audio reference, order |
| `cards` | note, direction (`en_to_de` default, `de_to_en`, `cloze`, …), FSRS state (due, stability, difficulty, reps, lapses, state, last review), suspended, leech flag |
| `review_logs` | user, card, client-generated review ID (for idempotent sync), rating, reviewed at, duration, state before, scheduling after, device |
| `media_assets` | type (image/audio), provider, original URL, stored location (only where permitted), licence, attribution, author, exact associated text (audio), language, retrieved at, caching allowed, AI-generated flag |
| `dictionary_entries` | local verified lexicon imported from Wiktionary data: lemma, part of speech, gender, plural, forms, IPA, audio file references, senses |
| `tatoeba_sentences` | local index of German sentences with English translations and audio availability plus per-recording licence |
| `recommendations` | user, lemma, reason, category, CEFR level, status (new/accepted/dismissed), created at |
| `generation_jobs` | user, input, status, result, provider used, tokens/cost, errors |
| `provider_configs` | provider, model, encrypted API key, enabled, priority, limits |
| `import_jobs` | user, type (apkg/csv), status, mapping, results |

Rules:
- Fields irrelevant to an input type are null or absent. A sentence note must never require an article, a plural, or an infinitive.
- Add indexes for all common queries (due cards per user, reviews by date, and so on).
- Use foreign keys, constraints, and enum types where appropriate.

---

## 5. APPLICATION SECTIONS

### A. Dashboard (minimal and calm)
- welcome message, today's progress, cards due, new cards available, total learned
- weekly activity, streak, a short recommendations preview, recently added words
- a prominent **Continue studying** button

### B. Decks
- create, rename, and delete decks (delete needs confirmation)
- search and filter by tag, category, difficulty, and CEFR level
- counts of new, learning, and due cards
- move cards between decks, bulk actions, tags
- share a deck with friends, or copy a shared deck
- starter decks: German A1, German A2, Nouns, Verbs, Adjectives, Everyday German, University, Shopping, Restaurant, Transportation

### C. Study (the most important screen)
- a large central card with controls arranged intuitively around it
- reveal interaction, audio controls, progress indicator
- **Previous** button, **Undo**, the four rating buttons, and swipe gestures (see section 7)
- minimal distractions; an optional focus mode hides everything except the card

### D. Add vocabulary
- one input box that accepts a word, verb, noun, adjective, phrase, or full sentence
- automatic input-type detection with a manual override
- generate → **preview** with field confidence and warnings → edit anything → save
- **never save incorrect or incomplete content silently**
- duplicate detection: warn if the lemma already exists in the user's decks

### E. Recommendations
- see section 13

### F. Statistics
- see section 14

### G. Settings
- account and security, interface language, translation preferences
- daily new-card and review limits, **desired retention (FSRS)**, day-start hour
- card front layout, card directions (reverse cards on/off), **swipe mapping**
- image display, audio playback and speed, article colours, notifications
- **AI providers** (admin only, see section 9)
- offline sync, data export, full backup, account deletion

---

## 6. FLASHCARD DESIGN

### Front side (default direction: English → German)
- Default front: **image + English meaning** + a subtle "tap to reveal" hint. The German answer stays hidden.
- Configurable alternatives: English only, or image only.

### Back side
- the **same image** (one image reference per note, never separate front and back images)
- German word or expression, prominent; article; English translation
- plural (nouns), infinitive and key forms (verbs), comparative and superlative (adjectives)
- relevant grammar notes
- 2–3 example sentences with English translations
- an audio button next to every German element that has a verified recording

Example: `das Brot` · bread · plural `die Brote` · "Ich kaufe ein Brot." – "I am buying a loaf of bread."

### Reverse cards (German → English), optional per deck
The front shows the German word with its audio button. The back shows the meaning, the image, and the examples.

### Visual rules
- a tasteful card flip; respect `prefers-reduced-motion`
- German text visually primary, English secondary
- **optional article colours** (setting, on by default): a subtle colour per gender for `der`, `die`, and `das` on nouns. Colour must never be the only cue (the article is always written), and it must stay accessible in both light and dark modes.

---

## 7. REVIEW CONTROLS AND GESTURES

- Four rating buttons: **Again, Hard, Good, Easy**, each showing its next interval from `ts-fsrs` before the user taps it.
- Each rating updates FSRS, writes a review log, and advances to the next card.
- **Swipe mapping (owner's explicit choice):**
  - **Swipe left = Hard**
  - **Swipe right = Easy**
  - Make the mapping configurable in Settings, with this as the default.
- **Previous card**: a clearly visible button, never a swipe. Going back shows the previous card and offers Undo for its rating.
- **Undo**: a visible action that reverts the last rating, restoring the exact previous FSRS state and removing or reversing the review log (offline-safe).
- The **Again** button stays large and always visible.
- Swipe requirements:
  - responsive on iPad, with a reasonable distance and velocity threshold
  - a smooth drag animation with a visual hint (a label showing which rating will apply)
  - page scrolling is prevented during an active gesture
  - works with mouse and touch; respects reduced motion
  - a swipe and a button can never both fire for one card
- Keyboard shortcuts on desktop: Space reveals; 1–4 rate; Z undoes; ← goes to the previous card.

---

## 8. CONTENT GENERATION PIPELINE (DICTIONARY FIRST)

This is the core feature. **Verified data beats AI output.** The AI fills gaps; it is never the authority on articles, plurals, or conjugations.

### Data sources to set up in Phase 4
1. **Local German lexicon from Wiktionary.** Import machine-readable Wiktionary data (kaikki.org / wiktextract JSONL for German; verify the current files, size, and licence) into `dictionary_entries`. It provides gender, plural, inflected forms, IPA, senses, and often links to pronunciation audio on Wikimedia Commons. Import only the fields you need and keep it updatable.
2. **Local Tatoeba index.** Use Tatoeba's downloadable exports or its public read-only API (verify the current endpoints and export files) to index German sentences, their English translations, and which sentences have audio, **with the licence of each recording**.

### Pipeline steps
1. **Normalise and classify** the input: noun, verb, adjective, other word, phrase, or sentence. Use dictionary lookup first and the LLM for ambiguous cases. Keep the original input. If it is a conjugated or inflected form, find the lemma (for example `ging` → `gehen`).
2. **Look up grammar facts** in the local lexicon: article and gender, plural, verb forms (irregular, separable, reflexive, past participle, auxiliary `haben`/`sein`), and adjective comparison.
3. **Find example sentences on Tatoeba first.** Choose 2–3 short, natural sentences containing the lemma, suitable for A1/A2, and **prefer ones with human audio**. Use Tatoeba's human English translations.
4. **Fill the gaps with the LLM**: a natural translation, usage notes, register, and extra examples only when Tatoeba has too few. Mark these clearly as AI-written; they have no audio.
5. **Cross-check.** Compare the LLM's claims against the dictionary. On any mismatch, keep the dictionary value and show a warning. Store a **confidence and source for every field**.
6. **Preview**: show warnings, sources, and uncertainty clearly. The user edits and approves before saving.

### Rules by input type
- **Noun:** article (never guessed — if gender is uncertain, show a warning and require the user to confirm), plural, word type, grammar notes, examples, an image query.
- **Verb:** infinitive, translation, regular/irregular, separable/inseparable, reflexive, key conjugation (present 3rd person singular, Präteritum, Perfekt with auxiliary), examples. Keep the original conjugated input.
- **Adjective:** meaning, comparative and superlative where they exist, usage, examples.
- **Phrase:** original, natural translation, usage context, register (formal or informal), variations, examples.
- **Sentence:** natural translation, a grammar explanation, a vocabulary breakdown (each word linkable to "add as card"), and sentence audio only if an exact human recording exists. **A sentence never has an infinitive, article, or plural.**
- Never invent articles, plurals, meanings, conjugations, grammar rules, or translations. When uncertain, warn and allow correction.
- Prefer natural, common German at the user's level (A1/A2 by default).

### Engineering
- LLM output must be **structured JSON validated with Zod**, with a retry on invalid output.
- **Cache generation results**, so the same lemma is not generated twice.
- Timeouts, retries with backoff, clear error states, and a per-user daily generation limit.
- Build a **golden test set** of at least 50 German entries (nouns with tricky genders and plurals, strong and separable verbs, phrases, sentences) and test the pipeline against it.

---

## 9. AI PROVIDER LAYER (MODEL SELECTION AND API KEYS)

The owner will add more AI providers over time, so nothing may be hard-coded to one provider.

- One common interface (structured text generation, optional image generation, error handling) and **one adapter per provider**.
- Providers: **Google Gemini first** (the owner has a Gemini key now), then Anthropic Claude, OpenAI, and Ollama (local; it needs a base URL instead of an API key).
- **Settings → AI providers (admin):** choose a provider, choose or type a model name, enter the API key, set priority and fallback order, enable or disable, and use a **Test connection** button that sends a tiny request and shows success or the exact error.
- Adding a new provider later must mean adding one adapter file and registering it.
- Keys are encrypted at rest with a server secret, never logged, and never sent back to the browser.
- Track tokens and approximate cost per request in `generation_jobs`, and set daily per-user limits.
- If the primary provider fails, try the next enabled provider. If none work, the rest of the app keeps working (manual card creation, studying, rule-based recommendations).

---

## 10. AUTHENTIC HUMAN AUDIO (HIGHEST PRIORITY)

- **No AI-generated speech. No text-to-speech. No browser speech synthesis, ever, including as a fallback.**
- Use a modular audio-provider architecture with:
  1. **Wiktionary / Wikimedia Commons** for word pronunciations (via the lexicon's audio references plus the Commons API for licence, author, and attribution of each file)
  2. **Tatoeba** for sentence recordings
  3. **Forvo is not part of v1** (paid, and its terms forbid caching). Keep the provider interface ready so it could be added later.
- **Word audio:** an exact lemma match; prefer native speakers; keep the original recording.
- **Sentence audio:** only if the recording belongs to **exactly** the displayed sentence (match the sentence ID, not just similar text). Otherwise mark the audio as unavailable. Never attach a recording of a different sentence. A recorded alternative sentence may be offered as a separate suggestion, clearly labelled.
- **Per-recording licence:** Tatoeba recordings have individual licences, and some have no public licence. Skip recordings without a public licence. Store provider, source URL, speaker, licence, attribution, language, exact text, retrieval date, and whether caching is allowed.
- Show a speaker icon beside the main word, the infinitive, every example sentence, and every important expression **that has a verified recording**.
- Playback rules: plays only on tap (never autoplays); shows a playing indicator; prevents duplicate playback; stops the previous audio when new audio starts; offers a retry when loading fails; playback speed setting where supported.
- Download and cache audio for offline use **only where the licence and the provider's terms allow it**.
- Provide an attributions page listing the sources and licences used.

---

## 11. IMAGES

- Use an image-provider abstraction with:
  - **Wikimedia Commons** (with per-file licence)
  - **Unsplash** (follow its current API guidelines for attribution, download tracking, and hotlinking; verify them)
  - an optional **AI image fallback (in v1)**
- Pipeline:
  1. Build an image query from the lemma and its English meaning.
  2. Search the photo providers.
  3. Show 3–6 candidates in the preview.
  4. The user picks one or changes it.
- **AI image fallback:** offered only when no suitable photo is found, or when the user asks. It goes through the AI provider layer, is clearly labelled "AI-generated", needs user approval, and is stored with that flag. It is never a substitute for audio.
- One image per note, used on both sides. Store attribution and licence, write descriptive alt text, and handle missing images gracefully with a clean placeholder.
- Reuse an image across notes with the same meaning where that makes sense. Abstract concepts get a meaningful visual, not a random photo.

---

## 12. SPACED REPETITION (FSRS)

- Use `ts-fsrs` and do not invent intervals. Document its configuration.
- Support:
  - Again / Hard / Good / Easy
  - new cards, learning, relearning, and review states
  - suspended cards, overdue cards, and daily new and review limits
  - **desired retention** (a setting, default around 0.9)
  - a **day-start hour** (default 04:00 in the user's time zone) for "today", due counts, and streaks
- Store every review event in `review_logs`, so statistics and FSRS state can be rebuilt from scratch.
- **Personalised FSRS parameters:** once a user has enough reviews, offer to optimise their FSRS parameters from their own history (verify the current official optimiser package for JavaScript or WASM). Show what changes and why.
- **Leeches:** flag a card after N lapses (default 8, configurable) and offer the "leech rescue" tools (section 15).
- Order due cards sensibly and keep the order deterministic for testing.

---

## 13. RECOMMENDATION ENGINE

- Analyse real activity:
  - forgotten and difficult words, known vocabulary, deck topics, level, recent topics, categories
  - **word frequency** (use a properly licensed German frequency list; verify its licence)
- Categories: Everyday German, Survival in Germany, Shopping and supermarkets, Restaurants and food, University, Transportation, Work, Conversation, Frequent verbs, Grammar-related vocabulary.
- Examples of personalisation: food learner → related food words; struggles with verbs → high-frequency useful verbs; gaps in survival vocabulary → those first.
- Each recommendation shows the German word with its article, the English meaning, an image preview, a short reason ("You learned *Brot* and *Milch* — *der Supermarkt* is a high-frequency word in the same topic"), CEFR level, **Add**, and **Dismiss**.
- Never add words automatically. Never recommend words already in the user's decks, or words they dismissed.
- A **rule-based fallback** (frequency × topic × level × gaps) works when no AI provider is available.

---

## 14. STATISTICS (FROM REAL REVIEW LOGS ONLY)

- total cards; new, learning, and mature counts; cards due today
- **true retention** (share of reviews that were not "Again", per day and per week)
- hardest words, most forgotten words, leeches
- daily and weekly activity, a review heatmap, streaks
- vocabulary growth over time
- **workload forecast**: reviews due in the next 7 and 30 days
- time spent studying
- no misleading numbers; every chart must be reproducible from `review_logs`

---

## 15. LEARNING BOOSTERS (EXTRA FEATURES)

These features make learning German faster. Build them in Phase 9, in this priority order, unless Phase 0 research gives a strong reason to reorder. Each is optional and can be switched on or off in settings.

1. **Article trainer (der/die/das drill).** Quick-fire sessions on the nouns in the user's own decks: show the noun and image, tap `der`/`die`/`das`. Results feed a separate "gender mastery" stat. Grammatical gender is the most common weakness for German learners.
2. **Typing mode.** Type the German answer instead of only revealing it. Tolerant checking (accept `ae`/`oe`/`ue`/`ss` for `ä`/`ö`/`ü`/`ß` if enabled; detect a wrong article versus a wrong word) and show a character diff. Typing builds stronger recall.
3. **Cloze cards from examples.** Optionally generate a fill-the-gap card from an example sentence ("Ich kaufe ein ___." → `Brot`), to learn words in context.
4. **Text reader / sentence mining.** Paste any German text (an article, a message, a lecture slide). The app highlights words that are **not yet in your decks** (lemmatised through the lexicon). Tap a word to create a card, using **that exact sentence as context**. This turns real-life German into cards.
5. **Leech rescue.** For flagged leeches, offer:
   - an AI-generated memory hook (mnemonic), clearly labelled as AI, editable
   - a better image
   - splitting the card into smaller cards
   - adding a cloze card
   - temporarily suspending it
6. **Shadowing with your own voice.** Next to a native recording, record yourself (browser MediaRecorder) and play the two back to back. Recordings stay on the device unless the user chooses to save them. No AI scoring.
7. **Word families and compounds.** Show related words from the lexicon (`fahren` → `die Fahrt`, `der Fahrer`, `abfahren`) and split compound nouns (`das Krankenhaus` = `krank` + `das Haus`; the last part decides the article). Offer to add any of them as cards.
8. **Separable verb highlighting.** In example sentences, highlight both parts of separable verbs (`Ich **rufe** dich morgen **an**.`), plus a mini conjugation table built from verified dictionary data.
9. **Confusable pairs.** Detect cards the user often mixes up (for example `lernen`/`lehren`, `bekommen`/`become`, or similar spellings) and show them side by side with a contrast note.
10. **Listening drill.** Play a human recording of a known sentence; the user types what they hear. Uses only sentences with verified human audio.
11. **Weekly insight report.** A short weekly summary on the dashboard covering words learned, retention, weakest category, the next week's workload, and one concrete suggestion.
12. **Gentle streaks.** Optionally allow one rest day per week without breaking the streak, to avoid burnout and guilt.

---

## 16. IMPORT AND EXPORT

- **Anki import (`.apkg`).**
  - Verify the current format: newer Anki versions use a different, compressed collection file.
  - Import notes and fields with a **field-mapping preview** (Anki field → German / English / example / audio / image).
  - Import media while preserving licence information where available.
  - Detect duplicates. Optionally import the review history.
- **CSV import** with a column-mapping preview, validation, a dry run, and an error report.
- **Export:** CSV and JSON of the user's decks, and a full personal backup (cards, review history, settings).
- **Admin backup:** a database dump script plus restore instructions.
- Imports run as background jobs with progress shown, and import errors never corrupt existing data.

---

## 17. IPAD-FIRST DESIGN

- clean, modern, minimal, and calm, like a carefully designed educational product, not a generic AI-looking dashboard
- **visual direction:**
  - warm neutral background
  - white or softly tinted cards with subtle shadows and rounded corners
  - dark readable text, muted secondary text
  - **one restrained green accent colour**
  - clear distinction between German and English
- **responsive** on iPad portrait and landscape, desktop, and phone
- touch targets of at least **44×44 px**, safe-area insets, adapts to the on-screen keyboard and orientation changes, and readable text without zooming
- **light and dark mode**, both with good contrast
- accessibility: semantic HTML, focus states, screen-reader labels (audio buttons included), and reduced motion respected

---

## 18. PWA AND OFFLINE

- Installable via Safari "Add to Home Screen": a manifest, icons, a service worker, and an offline app shell. (HTTPS is required in production.)
- **Offline studying of downloaded decks:** cards, images where permitted, and audio where the licence allows caching are stored in IndexedDB.
- **Review queue offline:** each review gets a **client-generated UUID**, so syncing is idempotent and duplicate reviews are impossible.
- **Sync on reconnect:**
  - Upload queued reviews in order and recompute FSRS state on the server from the logs.
  - Resolve conflicts (most recent valid state wins; document the policy in an ADR).
  - Handle cards that were edited or deleted on another device.
- Clearly show online/offline status, pending sync count, and offline limits (for example "audio not available offline for this recording due to its licence").
- Notifications (study reminders): verify current iOS support for web push in home-screen apps and implement only what works reliably. Otherwise use in-app reminders.

---

## 19. SECURITY AND PRIVACY

- Argon2id password hashing; secure, HTTP-only, SameSite cookies; session expiry and rotation.
- CSRF protection; strict CORS; security headers (CSP, HSTS in production).
- Zod validation on every input; output sanitisation; no raw HTML from external sources.
- **Rate limiting** on login, invites, generation, and media search.
- **SSRF protection:** the server fetches external media only from an **allowlist of provider domains**, with size limits, timeouts, and content-type checks.
- **Upload safety for imports:** size limits, zip-bomb protection, file-type validation, and isolated processing.
- Encrypted provider API keys; secrets only in the environment.
- Authorisation checks on every resource, plus tests for cross-user access.
- Dependency auditing in CI.
- Privacy: minimal data collection; data export and account deletion that really delete the user's data; no third-party analytics.

---

## 20. TESTING

- **Unit:** FSRS wrapper, German normalisation and lemmatisation, generation validators, answer checking in typing mode, sync merge logic, licence filtering.
- **Integration:** every API route against a real PostgreSQL test database, including authorisation tests.
- **Golden German test set** (section 8): article, plural, and verb-form correctness must not regress.
- **End-to-end (Playwright):**
  - login via invite
  - add a word → preview → edit → save
  - study session with buttons **and touch swipes** in an iPad viewport
  - Undo and Previous
  - offline review followed by sync
  - import of a CSV file
- External providers are **mocked with recorded fixtures** in CI. No live API calls and no keys in CI.
- CI must be green before each phase is considered done.

---

## 21. DEPLOYMENT AND OPERATIONS

The hosting target is **not decided yet**, so keep the app portable.

- **Docker Compose:** `api`, `web` (static build served by the reverse proxy), `postgres`, and a reverse proxy with automatic HTTPS (for example Caddy).
- **Multi-architecture images:** `linux/amd64` and `linux/arm64`.
- Configuration through environment variables only; database migrations run on deploy; health-check endpoints; structured logs.
- **Automated daily database backups** with rotation, plus a tested restore procedure.
- Write `docs/DEPLOYMENT.md` with step-by-step guides for:
  1. **Raspberry Pi 4 or 5 at home**, including secure HTTPS access for the owner's iPad and friends from outside the home network (compare options such as Tailscale and Cloudflare Tunnel)
  2. **one low-cost or free cloud option** (compare current free tiers for an app host and managed PostgreSQL)
  3. local development in GitHub Codespaces (include a `.devcontainer` configuration)
- GitHub Actions: lint, typecheck, test, build, and multi-arch image build.

---

## 22. PHASES AND DEFINITION OF DONE

Every phase ends with: tests green, the app runs, a `PROGRESS.md` entry, and a commit and push.

| Phase | Scope |
|---|---|
| **0 — Plan (then stop for approval)** | Research (parallel subagents) → `docs/RESEARCH.md`, `docs/ARCHITECTURE.md` (diagram, modules, data flow), `docs/DECISIONS.md` (ADRs: DB/ORM, auth approach, PWA tooling, gesture library, sync policy, data sources and licences), `docs/ROADMAP.md`. Confirm the licences and terms of Wiktionary/kaikki, Commons, Tatoeba, and Unsplash. Then **stop and summarise for my approval.** |
| **1 — Foundation** | Monorepo, TypeScript config, lint and format, Docker Compose, PostgreSQL and migrations, invite-only auth, roles, sessions, CI, `.devcontainer`, design-system tokens (colours, type, spacing, light/dark). |
| **2 — Decks and notes** | Deck CRUD, manual note and card creation, tags, search, filters, move, starter decks, deck sharing. |
| **3 — Study** | Study screen, FSRS, four buttons with intervals, swipes (left = Hard, right = Easy, configurable), Previous, Undo, reverse cards, daily limits, day-start hour, keyboard shortcuts. |
| **4 — Generation** | Wiktionary lexicon import, Tatoeba index, the dictionary-first pipeline, AI provider layer and settings UI (Gemini first), preview and edit, warnings, caching, golden test set. |
| **5 — Media** | Human audio providers with licence handling, playback UI, image providers, AI image fallback, attributions page. |
| **6 — Offline** | PWA, IndexedDB, offline studying, review queue, idempotent sync, conflict handling. |
| **7 — Insights** | Statistics, workload forecast, recommendations with rule-based fallback, FSRS parameter optimisation. |
| **8 — Import/Export** | Anki `.apkg` and CSV import with mapping, export, personal backup. |
| **9 — Learning boosters** | Section 15, in priority order. |
| **10 — Hardening** | Full end-to-end suite, security review, performance on iPad, accessibility pass, deployment docs tested, `USER_GUIDE.md`, final polish. |

### Wave mapping (see section 25)

| Wave | Content |
|---|---|
| **Wave 1** | Phase 2 + contracts |
| **Wave 2** | Phase 3, Phase 4 backend, Phase 5 backend |
| **Integration** | generation pipeline, preview UI, media UI |
| **Wave 3** | Phases 6, 7, 8 |
| **Wave 4** | Phase 9 |
| **Wave 5** | Phase 10 |

---

## 23. DOCUMENTATION DELIVERABLES

- `README.md`: what it is, quick start, scripts
- `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/RESEARCH.md`, `docs/ROADMAP.md`, `docs/PROGRESS.md`
- `docs/DEPLOYMENT.md`, `docs/USER_GUIDE.md` (written for a learner, not a developer)
- OpenAPI documentation for the API
- the attributions and licences page in the app

---

## 24. NON-NEGOTIABLES (CHECKLIST)

- [ ] No synthetic speech anywhere, under any condition.
- [ ] No sentence audio unless it belongs to exactly that sentence.
- [ ] Articles, plurals, and conjugations come from verified data or carry a visible warning; they are never silently guessed.
- [ ] A sentence never gets an infinitive, article, or plural.
- [ ] Nothing is saved without the user's preview and approval.
- [ ] The same image is used on the front and the back.
- [ ] Recommendations are never added automatically.
- [ ] Statistics come only from real review logs.
- [ ] Every licence is stored, and caching is done only where permitted.
- [ ] API keys never reach the frontend, logs, or git.
- [ ] Users can never see each other's data (except decks deliberately shared read-only).
- [ ] Swipe left = Hard and swipe right = Easy by default (configurable); Previous is a button and never a swipe.
- [ ] Everything runs on `linux/arm64` and `linux/amd64`.
- [ ] Commit and push after every phase, with tests green.

---

## 25. PARALLEL EXECUTION WITH WORKTREE-ISOLATED SUBAGENTS

From Phase 2 onward the build runs in waves. The main agent owns shared code and integration; worker subagents build independent streams, each in its own git worktree.

### Protected planning and research data
- `docs/RESEARCH.md`, `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/MASTER_PROMPT.md` and all downloaded or research data files are **read-only for workers**.
- Only the main agent may change them, and only by **appending new dated entries**. Existing content is never rewritten or deleted.
- Workers write their notes to `docs/worklogs/<worker-name>.md`. After each wave the main agent copies useful findings into the main docs (append only).

### Tooling
- `.claude/worktrees/` is git-ignored. `.worktreeinclude` lists the gitignored local config (such as `.env`) that every worktree gets a copy of.
- `.claude/settings.json` sets `"worktree": { "baseRef": "head" }`, so worker worktrees start from the latest commit. **Always commit and push before spawning workers.**
- The subagent definition `.claude/agents/feature-worker.md` has `isolation: worktree` and carries the worker rules below.
- Agent teams are not used.
- Check the machine with `nproc` and `free -h`. Run **at most 2 workers at a time** unless the owner says otherwise. On a 2-core machine never run more than one full test suite at once.

### Rules for every worker
- Work only in your own worktree and branch, and only in the folders you own (see `docs/OWNERSHIP.md`).
- Never edit shared files: database schema and migrations, `packages/shared` (types and Zod schemas), route registration, root config and `package.json`, CI workflows, or the protected docs above. If you need a change there, stop and report exactly what you need.
- Use your own test database (`app_test_<worker>`) and your own dev-server ports.
- Before finishing: typecheck, lint and your tests must pass; commit on your branch; write `docs/worklogs/<worker>.md` (what you built, your decisions, open issues, changes needed in shared files).
- Report back with a short summary.

### Waves
- **Wave 1 (main agent alone):** build Phase 2. Then define the **contracts** for all later waves so workers never need shared files: all remaining database tables and migrations, shared types and Zod schemas, API route stubs registered in the router, and the provider interfaces (AI, audio, image). Write `docs/OWNERSHIP.md` (the folders each worker stream owns). Tests green, commit, push.
- **Wave 2 (parallel workers):** Stream A — Phase 3 (study screen and FSRS). Stream B — Phase 4 backend (Wiktionary lexicon import, Tatoeba index, AI provider layer and its settings API). Stream C — Phase 5 backend (audio and image provider adapters with licence handling). With 2 workers, run A and B first, then C.
- **Integration (main agent alone):** merge the worker branches into `main` one at a time, resolve conflicts, and run the full test suite after each merge. Then build the generation pipeline, the add-vocabulary preview UI, and the media UI. Remove finished worktrees. Commit and push.
- **Wave 3 (parallel workers, then integrate):** Phase 6 offline/PWA, Phase 7 statistics and recommendations, Phase 8 Anki/CSV import and export.
- **Wave 4 (parallel workers, then integrate):** Phase 9 learning boosters, split into groups that share no files.
- **Wave 5 (main agent alone):** Phase 10 hardening. Read-only reviewer subagents run in parallel for security, accessibility and performance; the main agent applies the fixes.

After every wave: update `docs/PROGRESS.md`, copy useful worklog findings into the main docs (append only), commit and push, and continue to the next wave. Stop only if blocked, if a paid service is needed, or if something would delete data.
