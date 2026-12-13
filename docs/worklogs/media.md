# Worklog: media (Stream C, Phase 5 backend)

Branch `feat/media`. Folders touched: `apps/api/src/modules/media/**`, `apps/api/test/media/**`,
`apps/api/test/fixtures/media/**`, this file. No shared file was edited.

## Built

- **Endpoints** (paths unchanged, all behind `requireAuth`): `GET /api/media/audio/search`, `GET /api/media/images/search`,
  `GET /api/media/candidates/:id/preview`, `POST /api/media/attach`, `GET /api/media/:id/file` (Range, `Cache-Control: private`).
- **Audio providers**: Wikimedia Commons (exact `De-<word>.ogg`, `De-at-`, `De-ch-` titles via one MediaWiki API request,
  licence/artist from `extmetadata`, MP3 transcode from `videoinfo.derivatives` preferred), Tatoeba (`tatoeba_audio` joined to
  `tatoeba_sentence`, exact text equality, sentence searches only), Forvo (only when `FORVO_API_KEY` is set).
- **Image providers**: Commons (bitmap search, licence + artist mandatory), Openverse (`by,by-sa,cc0,pdm`, creator mandatory),
  Unsplash (only when `UNSPLASH_ACCESS_KEY` is set; hotlink only; download tracking on attach; "Photo by X on Unsplash" with utm links).
- **Service for the generation pipeline**: `createMediaService(ctx, opts?)` (exported from `modules/media/index.ts`) with
  `findAudio(text, kind, { userId })`, `findImages(q, { userId, page? })`, `attach(userId, { noteId, kind, candidateId, exampleId? })`.
  `userId` is required because candidate ids are bound to the user. `opts.audioProviders/imageProviders` override the providers.
- **Fixtures** (small, recorded-shape JSON) in `test/fixtures/media/`, plus `fake-ffmpeg.sh` (test double, argument-array spawn is real).
- **Tests**: 34 in `test/media/{providers,api}.test.ts`.

## Decisions

- **Candidate ids** are stateless signed tokens: HMAC-SHA256 (key derived from `BETTER_AUTH_SECRET`) over the whole candidate
  (source URL, licence, author), user id and a 1 h expiry. Forged, expired, foreign or wrong-kind ids answer 404; a client can
  only attach what a provider offered it. The token is long (about 1 to 1.5 KB) but is only used in path/body.
- **Exactness** is enforced three times: provider (Commons filename equality, Tatoeba sentence equality), service (`exactText`
  equals the searched text, NFC + trim only), attach (`exactText` must equal the example's German text, or the note's `german`
  / `infinitive` when no `exampleId`; mismatch is 409). Near-matches (case, punctuation) never get audio.
- **Licences** (`licence.ts`): CC BY / BY-SA / BY-NC / BY-SA-NC (any version, optional jurisdiction suffix), CC0, public domain.
  Empty, unknown, "fair use", GFDL, **ND variants** (audio is converted, so ND is treated as not offered) are rejected.
  NC audio is offered with `ncLicence=true`. NC **images** are not offered (the image candidate schema has no NC tag).
- **Public assets** (`owner_id` null) are one row per `(provider, provider_ref)`; a second attach reuses the row and file.
  When a note's asset is replaced, the old asset (and its file) is deleted only if nothing else references it.
- **MP3 only on disk**: bytes are sniffed (never trust content type). Ogg/WebM is converted with `ffmpeg` (`spawn` with an argument
  array, no shell, 30 s timeout, metadata stripped). If ffmpeg is missing the attach is refused with **422** and problem type
  `urn:gvs:media:needs-conversion`; nothing is stored. The preview endpoint falls back to the raw Ogg with header
  `X-Needs-Conversion: true` (so it can be heard in browsers that support Ogg). Candidate `mime` is `audio/ogg` for such files.
  Because the schema has no `needsConversion` field, the client can detect it from `mime !== 'audio/mpeg'`.
- **Forvo**: offered (NC, tagged) but `cachingAllowed=false`, so attach answers 422 `urn:gvs:media:caching-forbidden`
  (their terms forbid storing). Provider exists so the interface is ready; it does nothing without a key.
- **Images are references, not files**: Commons/Openverse/Unsplash assets are stored as `media_asset` rows with `original_url`
  (the 500 px thumbnail for Commons, the full URL for the others), `stored_path` null, `caching_allowed` true except Unsplash.
  Downloading/re-hosting images is not implemented (task asked for audio storage only); `MediaAsset.url` carries the remote URL.
- **Provider failures** never fail a search: each provider runs in `Promise.allSettled`, failures are logged (provider id and
  message only, no URLs with keys).
- **Rate limit**: a local `express-rate-limit` (60/min per user, skipped in tests) on search, preview and attach, because the
  shared limiters have no media limiter.
- **File serving** authorises through the notes that reference the asset: owner, or a user the deck is shared with
  (`deck_share`, deck not deleted), note not deleted. Everything else is 404. Stored paths are resolved against the media dir
  and rejected if they escape it; file names on disk are `audio/<uuid>.mp3`.
- **Commons search is exact-title only**, no fuzzy `list=search`, because a fuzzy hit would not be "exactly this word".

## Open issues / notes for the main agent

- `apps/api/test/contracts.test.ts` ("module stubs") still expects `501` for `GET /api/media/audio/search`. It now returns 400
  (missing `text`). Shared-area test: change that entry to another still-stubbed endpoint (or drop it from the media row).
- The first runs of my tests accidentally used the default `gvs_test` database (the env export did not persist between my shell
  calls) and collided once with the other worker. All later and final runs used `app_test_media`. `gvs_test` is recreated by every run anyway.
- Image attribution links (`sourceUrl`, `authorUrl`) cannot be stored: `media_asset` has no columns for them. Unsplash needs both
  links with utm params in the UI. Candidates carry them in search results; after attach only the text `attribution`, `author`,
  `providerRef` (Unsplash photo id) and `original_url` are persisted. See shared-file change 2.
- No ffmpeg on this machine: the conversion path is tested with a fake binary (`FFMPEG_PATH`), not real transcoding. Commons
  usually offers an MP3 transcode, so most word audio never needs it. The production Docker image needs `ffmpeg` installed.
- Candidate tokens expire after 1 h; the pipeline should search shortly before attaching.

## Shared-file changes needed (exact)

1. `apps/api/src/config.ts`, add to `envSchema` (currently read straight from `process.env` by `modules/media/settings.ts`,
   which prefers the parsed config when present, so adding them needs no media change):
   ```ts
   MEDIA_DIR: z.string().default('./data/media'),
   UNSPLASH_ACCESS_KEY: z.string().default(''),
   FORVO_API_KEY: z.string().default(''),
   FFMPEG_PATH: z.string().default('ffmpeg'),
   ```
   plus `.env.example` entries, and a docker volume for `MEDIA_DIR` and `ffmpeg` in the `Dockerfile`.
2. `apps/api/src/db/schema/media.ts` (+ migration) and `packages/shared/src/schemas/media.ts`: add nullable `source_url` and
   `author_url` to `media_asset` and to `mediaAssetSchema` (needed for Unsplash/Commons credit links after attach).
   Optional: `needsConversion: z.boolean().optional()` on `audioCandidateSchema` instead of inferring from `mime`.
3. `apps/api/test/contracts.test.ts`: remove `['get', '/api/media/audio/search']` from the 501 list (see above).
4. Optional: a shared `media` rate limiter in `security/rate-limit.ts` to replace the local one.
5. The PWA/offline stream must not cache `/api/media/*/file` blindly: it is `Cache-Control: private` and only readable by the
   owner or deck recipients.
