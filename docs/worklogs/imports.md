# Worklog: imports (Wave 3, Phase 8)

Branch `feat/imports`. Folders touched: `apps/api/src/modules/imports`, `apps/api/test/imports`,
`apps/web/src/features/imports`, `e2e/imports`, this file. `main` (a30b37a, with stats and offline) is merged in.

## What was built

- **Anki import** (`.apkg`, also `.colpkg`): `collection.anki2`, `anki21` and `anki21b` (zstd, protobuf media map),
  note types with a field mapping each, pictures, duplicates, optional review history.
- **CSV import**: BOM, UTF-8 / UTF-16 / Windows-1252, delimiter detection (`,` `;` tab `|`), Anki `#key:value` header
  lines, column mapping, dry run, per-row problems, downloadable report.
- **Jobs**: one queue job `imports.run`. Upload, analyse, preview (staged), optional remap, commit.
- **Exports**: CSV, JSON, Anki text file (all decks or one), and a personal backup zip.
- **Web**: `/settings/data`; the open import is in the URL (`?import=<id>`), so a reload keeps it.

Endpoints added next to the contract paths: `GET /imports`, `GET /imports/:id/rows`, `GET /imports/:id/report`,
`PUT /imports/:id/mapping`, `DELETE /imports/:id`, `GET /imports/media/:assetId`, `GET /exports/json`,
`GET /exports/backup`. `GET /exports/anki` returns a tab-separated text file for Anki's "Import File", not an `.apkg`.

## Decisions

1. **Recordings are not imported.** MASTER_PROMPT §10 says to skip recordings without a public licence, and a recording
   from a deck may be computer-generated. The audio field can be mapped, but it only produces a flag on the note
   (`fieldMeta.audio`) and a count in the preview. The files are neither unpacked nor stored.
2. **Pictures** become private assets (`provider = 'anki-import'`, `ownerId` set, `cachingAllowed = false`, so not offline).
   The licence is "Unknown (imported from Anki)" unless a mapped licence field holds a recognised one. Only the owner can
   load them, so people a deck is shared with do not see them. The type is detected from the content (PNG, JPEG, GIF,
   WebP; no SVG). `originalUrl` is `/api/imports/media/<id>`, which the study screen already renders.
3. **Grammar is only copied, never derived.** "das Brot" (article plus exactly one capitalised word) is split; longer texts
   are kept as they are. `m/f/n` count as der/die/das. Contradicting articles and plural shorthand (`-e`) are left empty.
   Every gap is flagged in the preview and in `fieldMeta` (confidence 0). Sentences never get forms.
4. **Duplicates**: a word (lemma) the user already has, or the same word and translation earlier in the file. The check is
   repeated inside the commit transaction, under a per-user lock.
5. **One transaction per commit** (ADR-014 says one per batch): a failed commit writes nothing, goes back to the preview
   and can be repeated. Phases live in `import_job.progress`, because the DB enum has no "staged" or "committed".
6. **History** follows Anki's `rslib/src/revlog/mod.rs` (checked at source): resets are type 4 with factor 0; filtered
   reviews with factor 0 and entries without a rating are left out. A card's direction comes from the fields on its
   question side; if that is unclear, its history is skipped and counted. Rows have `kind = 'import'` (or `manual_reset`)
   and always a `state_before`, so a late or undone answer rebuilds the same schedule (tested).
7. **Zip reading**: ADR-014 names `yauzl`, which is not installed. The central directory is read by our own small parser and
   data is inflated with fflate in 16 KB steps. CRC, overlap, duplicate names, entry count, ratio (100:1 above 8 MB) and
   byte limits are enforced on real output, for the zip and the zstd layer. Limits: `limits.ts`.
8. **SQLite** runs in a worker thread without environment variables, with a heap limit and a 60 s deadline. Correction to
   RESEARCH.md: with Anki's schema 18, not only sorting fails. In our reproduction of that schema, every query tried on
   `fields` and `templates` failed because of the `unicase` index. The reader therefore renames the collation in its
   private copy first, then opens it read-only.
9. **Example without translation** is kept as a usage note, because an example needs both languages.
10. With `JOBS_ENABLED=false` (e2e) import steps run in the API process.

## Open issues

- No real Anki export was tested: all packages are built in code from Anki's published schema. Please try one real deck.
- The file picker and downloads were tested in Playwright WebKit, not on a real iPad or in the installed app.
- There is no restore from the personal backup. It leaves out shared public recordings (their source URL is listed) and
  shares with other people (their email addresses).
- Speed: a test with 20,000 notes and 100,000 reviews (analyse, commit with history, backup) took about 95 s in total on the
  2-core development machine. The steps were not timed separately. Reading a 20,000-note package blocked the API's event
  loop for up to 0.55 s.
- A CSV read as Windows-1252 may really be another 8-bit encoding; the preview asks the user to check the umlauts.

## Changes needed in shared files (not applied)

1. `apps/api/test/contracts.test.ts`: remove the row `['get', '/api/exports/csv'],` from the stub list (it is 200 now).
2. `apps/api/src/app.ts`: the 100 MB raw body is read BEFORE the session is checked, so anyone can make the API buffer
   100 MB per request. In `app.post('/api/imports', express.raw(...))` add `requireAuth` before `express.raw(...)`.
3. `docs/OWNERSHIP.md` / `ARCHITECTURE.md`: list the added endpoints. Optional: move `ImportDetail`, the extended mappings
   and `PreviewRow` into `packages/shared/src/schemas/imports.ts` (today in `service.ts`/`mapping.ts` and
   `imports-api.ts`).
4. `apps/api/src/services/account.ts`: deleting an account removes the rows; picture files follow at the next clean-up
   (at most hourly, when an import is uploaded or run). If they must go at once, delete the `stored_path` files of the
   user's `anki-import` assets there.
5. `apps/web/src/features/attributions/attributions-page.tsx`: add "Imported from Anki: pictures from your own packages,
   private to you, licence as stated in the package or unknown".
6. `docs/RESEARCH.md` B7: the correction in decision 8.
7. **Admin backup.** `compose.yaml` already runs a daily `pg_dump` container, and DEPLOYMENT.md has manual restore commands.
   Missing: scripts, and any backup of the `media` volume (recordings and pictures). The two files below are proposals
   and were NOT run (no Docker here). Then replace the manual commands in DEPLOYMENT.md "Backups and restore".

`deploy/backup.sh`:

```bash
#!/usr/bin/env bash
# Full backup (database + media volume) into ./backups/manual. Run from the repository root.
set -euo pipefail
umask 077
stamp=$(date +%Y%m%d-%H%M%S)
dir="backups/manual/$stamp"
mkdir -p "$dir"
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > "$dir/db.dump"
docker compose exec -T api tar -C /app/data/media -cf - . > "$dir/media.tar"
docker compose exec -T postgres pg_restore --list < "$dir/db.dump" > /dev/null
echo "Backup written to $dir. Copy it to another machine. Keep .env (ENCRYPTION_KEY) separately."
```

`deploy/restore.sh`:

```bash
#!/usr/bin/env bash
# Replaces the database and media with a backup made by deploy/backup.sh.
set -euo pipefail
dir=${1:?usage: deploy/restore.sh backups/manual/<stamp>}
[[ -s "$dir/db.dump" && -s "$dir/media.tar" ]] || { echo "No complete backup in $dir" >&2; exit 1; }
docker compose exec -T postgres pg_restore --list < "$dir/db.dump" > /dev/null
read -rp "This REPLACES all current data. Type RESTORE to continue: " answer
[[ "$answer" == RESTORE ]] || exit 1
docker compose stop api
docker compose exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" --if-exists --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error --no-owner' < "$dir/db.dump"
docker compose run --rm --no-deps -T --entrypoint sh api -c 'find /app/data/media -mindepth 1 -delete && tar -C /app/data/media -xf -' < "$dir/media.tar"
docker compose start api
```
