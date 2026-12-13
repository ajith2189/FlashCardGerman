# Worklog: lexicon-ai (Stream B, Phase 4 backend)

Branch `feat/lexicon-ai`, test DB `app_test_lexicon_ai`. No shared file was edited; needed shared changes are in the last section.

## What was built

### Lexicon importers (offline CLIs, also available as one admin job)

All importers stream line by line (`.jsonl`, `.tsv`, `.gz` via zlib, `.bz2` via the system `bzip2`, `-` for stdin), insert in batches, are idempotent and count malformed lines instead of failing. Files: `apps/api/src/modules/lexicon/{kaikki,tatoeba,frequency,lines,runner,service,sql}.ts`, CLIs in `apps/api/src/cli/import-{kaikki,tatoeba,frequency,common}.ts`. The CLIs need only `DATABASE_URL` (no auth secret).

```
# from the repo root (adjust DATABASE_URL; defaults to the dev database)
pnpm --filter @gvs/api exec tsx --conditions=@gvs/source src/cli/import-kaikki.ts --edition en --revision "enwiktionary 2026-10-01" raw-wiktextract-data.jsonl.gz
pnpm --filter @gvs/api exec tsx --conditions=@gvs/source src/cli/import-kaikki.ts --edition de --revision "dewiktionary 2026-12-01" raw-wiktextract-data.jsonl.gz   # German edition
pnpm --filter @gvs/api exec tsx --conditions=@gvs/source src/cli/import-tatoeba.ts \
  --links deu-eng_links.tsv.bz2 --sentences deu_sentences_detailed.tsv.bz2 \
  --english eng_sentences_detailed.tsv.bz2 --audio deu_sentences_with_audio.tsv.bz2
pnpm --filter @gvs/api exec tsx --conditions=@gvs/source src/cli/import-frequency.ts --source leipzig-deu_news_2025_1M --lemmatise deu_news_2025_1M-words.txt
```

(Run with `--env-file-if-exists=../../.env` after `--conditions` to load the repo `.env`. `--skip-lines N` resumes a stopped kaikki run; a plain re-run is also safe. Import the English edition first, then the German one; the Tatoeba order is links, sentences, English, audio. Re-run the kaikki import after changing the frequency list so `--lemmatise` sees the form table.)

- **kaikki**: only `lang_code == "de"`; both editions parsed. `dictionary_entry` ids are deterministic (sha1 of source, lemma, POS, etymology number, article, first gloss), so a re-run updates the same rows; the three entries "Band" (der/das/die) stay separate. Article only from the data (top-level `tags`, `senses[].tags`, categories); no gender or conflicting genders gives `null` (never picked). Plural, genitive, preterite, participle II, 3sg present, comparative, superlative, `infinitive-zu` are stored as role-tagged principal parts in `forms`; every inflected form goes to `dictionary_form` (max 400 per entry; metadata rows such as `table-tags`/`inflection-template`/`class` skipped). Inflected-form entries (`form_of`/`alt_of`, e.g. "ging") are spooled to a temp file and linked to their lemma entry in a second pass (the lemma may come later in the file). Auxiliary only from `auxiliary` forms. `separable`: German edition `trennbar`/`untrennbar`; English edition from a split finite form whose particle is a prefix of the lemma or a "separable verbs" category, else `null`. `reflexive` only from `reflexiv` raw tag or category, else `null`. German edition: English translations are attached to the sense with the same `sense_index`; translations without a sense index go into a separate `unlinked-translations` pseudo sense (no guessed link). Revision from `--revision`; licence is constant per source (CC BY-SA 4.0, see `SOURCE_LICENCES`), no per-row licence column exists. No CEFR hint is stored (no column; kaikki has none).
- **Tatoeba**: keeps German sentences that have an English translation; author stored. Audio rows with an empty licence (empty or `\N`) are dropped and counted; rows without author or without an imported sentence are dropped and counted; NC licences are kept with `ncLicence = true`. Sentence licence (CC BY 2.0 FR) is a constant on the API output.
- **Frequency**: Leipzig `*-words.txt` or hermitdave format, `word_frequency` rows replaced per `--source` (repeatable). Bands: rank <=700 band 1, <=1500 band 2, <=3000 band 3, <=6000 band 4, <=12000 band 5, else 6. `estimatedCefr(band)` (exported from the lexicon module) returns `{level, estimated: true}`; it is a heuristic, always label it "estimated". `--lemmatise` maps a form to its lemma only if unambiguous.

### Admin job

`POST /api/admin/lexicon/import` (admin) validates `{kind: 'kaikki'|'tatoeba'|'frequency', ...file names}`, enqueues `lexicon.import` through `ctx.jobs` with singleton key (second request: 409) and answers 202. File names are bare names inside the data directory `LEXICON_DATA_DIR` (env, default `./data/lexicon`; no path separators accepted). `GET /api/admin/lexicon/status` returns row counts and the last import state (in memory, per process).

### Lexicon API

- `GET /api/lexicon/lookup?q=`: exact lemma, else inflected form (`dictionary_form`), else fuzzy (`pg_trgm` similarity if the extension exists, otherwise a bounded edit distance over a candidate set). Leading der/die/das is stripped and reported as `inputArticle` with `articleMatchesInput`; the stored article is never changed. Each entry carries article, plurals, genitive, infinitive (verbs only: the lemma), principal parts, English glosses, German glosses, IPA, audio file refs, flags, the source (edition, entry id, revision, URL, licence, attribution), the match type, and `missing[]` (article, plural, genitive, auxiliary, participle2, preterite, present3sg, english) for absent facts.
- `GET /api/lexicon/sentences?lemma=&limit=&offset=`: surface forms = lemma + all known forms; database prefilter (full text on the existing GIN index, ILIKE with escaped wildcards when a form is a stop word), then an exact whole-word Unicode regex (nouns case-sensitive, others case-insensitive). Ranking: fewer words first, sentences with audio first, then id. Items include English translation (+id), author, licence, Tatoeba URL, `hasAudio` and the audio rows (author, licence, `ncLicence`, attribution URL). Audio belongs to the exact sentence by construction (`tatoeba_audio.sentence_id`). "Common words" ranking is not implemented (see open issues).
- `createLexiconService(db)` exported from `modules/lexicon/index.ts`.

### AI provider layer

`apps/api/src/modules/ai/`: `providers/{gemini,anthropic,openai,ollama}.ts`, `providers/common.ts` (Zod validation + one repair retry, timeouts/abort, error mapping), `providers/sdk-fetch.ts`, `config-store.ts`, `usage.ts`, `service.ts`, `errors.ts`.

- Gemini (`@google/genai`, `responseJsonSchema`), Anthropic (`output_config.format = json_schema`), OpenAI (Responses API, `text.format json_schema`, `strict: false` so optional fields stay optional), Ollama (plain `fetch` semantics through `safeFetch`, `/api/chat` with `format` = schema). Defaults in `providers/defaults.ts` (gemini-3.1-flash-lite, claude-haiku-5-5, gpt-6-luna, llama3.1; editable in Settings). SDKs are loaded lazily.
- Every answer is parsed and re-validated with the caller's Zod schema; invalid output triggers at most one repair call, then an error (never returned).
- `createAiService(ctx).generate({system, prompt, schema, userId, signal?, jobId?})` returns `{data, provider, model, tokens, tokensIn, tokensOut, attempts}`. Chain = enabled providers with a key (Ollama: base URL), lowest `priority` first; fallback on any failure (rate limit, auth, invalid output, timeout), one short retry only for a transient outage. Errors: `AiNotConfiguredError` (503, code `ai_not_configured`), `AiLimitExceededError` (429, `ai_limit_reached`), `AiGenerationFailedError` (502, `ai_failed`, attempts list kind-only); the pipeline should catch them and degrade to dictionary-only (`degraded: true`).
- **Daily limit** (`provider_config.dailyLimitPerUser`, `null` = unlimited, `0` = off): counted from `generation_job` rows with `status = 'succeeded'` and `provider_used` set, per user, per provider, UTC day. No schema change needed. The service writes the row itself on success (`input = 'ai:generate'`, tokens in/out, model that answered); if the pipeline passes `jobId` of its own `generation_job` row, that row is completed instead (no double count). Failed attempts do not count. The check is not atomic (two parallel requests can pass together once).
- **Keys**: AES-256-GCM via `encryptSecret`, write-only (`hasKey` only), `apiKey: null`/`''` clears, never logged (only changed field names are logged), error messages are redacted by value and by key patterns, provider messages for 400s are truncated and redacted.
- **safeFetch**: all three SDKs accept a `fetch`, so every SDK call goes through `ctx.safeFetch` via `createSdkFetch` (host allowlists: `generativelanguage.googleapis.com`, `api.anthropic.com`, `api.openai.com`; JSON only, 4 MiB cap, timeout, SSRF guard). The SDK's own `User-Agent` header is dropped so safeFetch's identifying one is used. Ollama calls `safeFetch` directly with `allowHttp` and `allowPrivateNetwork` and the host of the admin-set base URL as the only allowed host (the only provider with that exception). No exception is needed for the SDKs. SDK retries are off (`maxRetries: 0` / `attempts: 1`); the registry owns retry and fallback.
- Endpoints: `GET /api/ai/providers` (admin; always the 4 providers, defaults when no row; Gemini free-tier notice), `PUT /api/ai/providers/:provider` (admin; `updateAiProviderSchema`; enabling needs a key, except Ollama; base URL only for Ollama, http(s) without credentials), `POST /api/ai/providers/:provider/test` (admin; Gemini `models.get`, Anthropic/OpenAI `models.retrieve`, Ollama `/api/tags`; safe message), `GET /api/ai/usage` (own usage today; `limit` = sum of the active providers' limits, or `null` if one is unlimited).

## Tests (`apps/api/test/{lexicon,ai}`, fixtures under `apps/api/test/fixtures/{lexicon,ai}`)

72 tests: parser and import (idempotent re-run, malformed lines counted, form_of linking, article never invented, German edition), Tatoeba (empty-licence audio dropped, NC tagged, counters, idempotent), frequency (merge, lemmatise, estimated CEFR), lookup (exact, article input, inflected, fuzzy with and without pg_trgm, missing data), sentences (whole word only, ranking, pagination, wildcards, audio and NC flags), HTTP and admin 403, job flow; providers (mock clients and the real SDKs against recorded responses through a fake `safeFetch`, repair retry, invalid output rejected, timeout, abort, key never in errors), service (priority, fallback, limit per user and per UTC day, abort, failure without key), store rules, admin-only endpoints, key never in responses or captured log lines, usage isolation between users.

## Decisions

- Raw Wiktionary form-of entries are not stored as entries, only as forms (3 million in the German edition would bloat the table).
- Ambiguous gender gives `null` rather than picking one; the lookup lists `article` in `missing`.
- Fuzzy lookup works without the `pg_trgm` extension (JS edit distance, scans candidates with the same first letter), so it is slow on a full import until the extension is installed (see below).
- Gemini: structured output through `responseJsonSchema`; Anthropic schema is simplified (unsupported constraints removed, `additionalProperties: false`); Zod re-validates everything.
- The Anthropic SDK 1.20 sends the key as `Authorization: Bearer` (seen in the recorded request); this only matters for log redaction, which covers both forms.

## Open issues

- No cost estimation (`cost_usd` stays null): a price table (RESEARCH §A5) is not built yet.
- Sentence ranking does not weight word commonness (needs a join to `word_frequency` per sentence word; do it when the frequency list is imported, e.g. as a precomputed column).
- Separable verbs: finite forms with a space ("ruft an") are not searched in sentences, only single-word forms.
- Tatoeba: sentences deleted upstream are not removed on re-import; an English sentence linked to several German ones is attached to the lowest German id only (primary key limit, see below).
- The `status.lastImport` is in memory (lost on restart; the job itself is durable in pg-boss).
- Live check against real kaikki/Tatoeba/Gemini data was not possible (no network, no keys); formats follow RESEARCH.md and were exercised through hand-written fixtures. Run one real import on a desktop and spot-check `Brot`, `gehen`, `ging`, `anrufen`.

## Shared-file changes needed (not applied)

1. **`apps/api/test/contracts.test.ts`**: `GET /api/lexicon/lookup` and `GET /api/ai/usage` no longer answer 501 once this branch is merged. Remove `['get', '/api/lexicon/lookup']` from the 501 list and change the usage assertion (`expect((await agent.get('/api/ai/usage')).status).toBe(501)`) to `200`; `/api/admin/lexicon/import` stays 403 for members.
2. **Config** (`apps/api/src/config.ts`, `.env.example`, `compose.yaml`): add `LEXICON_DATA_DIR` (string, default `./data/lexicon`, mounted as a volume in Docker). The module reads `process.env.LEXICON_DATA_DIR` directly until then.
3. **Migration** (fuzzy lookup speed; optional but recommended):
   `CREATE EXTENSION IF NOT EXISTS pg_trgm;`
   `CREATE INDEX dictionary_entry_lemma_trgm_idx ON dictionary_entry USING gin (lemma_normalised gin_trgm_ops);`
   (The lookup detects the extension at run time; its `%` operator uses this index.)
4. **Schema suggestion** (`tatoeba_translation`): the primary key is the English sentence id, so one English sentence can belong to only one German sentence. A composite key `(sentence_id, id)` would keep all pairs. Not blocking.
5. **Schema suggestion** (`dictionary_entry`): no unique key and no CEFR/URL columns; deterministic ids are used instead. If a natural key is wanted, add a unique index on `(source, lemma_normalised, pos, etymology)` plus an `etymology` column. Not blocking.
6. **Main agent, pipeline use**: call `createAiService(ctx).generate(...)` and `createLexiconService(ctx.db)`; pass the pipeline's `generation_job.id` as `jobId` to avoid a second usage row; put user text only inside delimited data fields in the prompt (prompt-injection hygiene is the caller's job).
7. **Docs**: attributions page entries for Wiktionary (CC BY-SA 4.0), Tatoeba (sentences CC BY 2.0 FR, audio per-recording licence, NC flagged), and the frequency list used (Leipzig CC BY 4.0).
