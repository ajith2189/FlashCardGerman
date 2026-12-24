# Deployment

> **Status (2026-12-24):** the Compose stack, HTTPS with the local CA, the dictionary import, backups, both kinds of restore and the password reset were tested with Docker on an amd64 machine. The Raspberry Pi, Tailscale and cloud sections are researched but **not tested**. Background and sources: [`RESEARCH.md` → Deployment](RESEARCH.md#deployment-hosting-and-ci) and ADR-015.

## Images

CI publishes multi-arch images (linux/amd64 and linux/arm64) on every push to `main`:

- `ghcr.io/ajith2189/flashcardgerman/api:latest` (also `:sha-<commit>`)
- `ghcr.io/ajith2189/flashcardgerman/web:latest`. This is Caddy with the built SPA.

## The stack (`compose.yaml`)

| Service    | Image                                      | Purpose                                                                   |
| ---------- | ------------------------------------------ | ------------------------------------------------------------------------- |
| `web`      | Caddy 2.11 + SPA                           | Automatic HTTPS, serves the app, proxies `/api` to `api:3000`             |
| `api`      | `node:26-trixie-slim`                      | Express API; runs DB migrations on start; non-root                        |
| `postgres` | `postgres:18`                              | Data in the `pgdata` volume at `/var/lib/postgresql`                      |
| `backup`   | `prodrigestivill/postgres-backup-local:18` | Daily `pg_dump` into `./backups`, keeping 7 daily, 4 weekly and 6 monthly |

## Run it on any Docker host

```bash
git clone https://github.com/ajith2189/FlashCardGerman.git && cd FlashCardGerman
cp .env.example .env
# Required in .env:
#   SITE_ADDRESS        the public host name, e.g. vocab.example.org or pi.your-tailnet.ts.net
#   POSTGRES_PASSWORD   a long random value
#   BETTER_AUTH_SECRET  openssl rand -base64 36
#   ENCRYPTION_KEY      openssl rand -base64 32   (keep it safe: it decrypts stored provider API keys)
docker compose pull            # or: docker compose up -d --build   (build locally)
docker compose up -d
# The first account. `read -rs` keeps the password out of the shell history.
read -rsp 'Password (at least 10 characters): ' ADMIN_PASSWORD; export ADMIN_PASSWORD; echo
docker compose exec -e ADMIN_EMAIL=you@example.com -e ADMIN_NAME="You" \
  -e ADMIN_PASSWORD api node dist/cli/seed-admin.js
unset ADMIN_PASSWORD
```

Open `https://SITE_ADDRESS`, sign in, and create invites under **Settings → Invites**.

**HTTPS:** Caddy obtains certificates automatically when `SITE_ADDRESS` is a public DNS name pointing at the host, with ports 80/443 reachable. With `SITE_ADDRESS=localhost` it uses its own local CA. That is fine for testing, but an iPad will not trust it, and iOS needs a trusted certificate to install the PWA.

**Optional keys** in `.env`: `UNSPLASH_ACCESS_KEY` and `FORVO_API_KEY` switch on further picture and audio sources. `API_MEMORY` (default `1536m`) limits the memory of the API, so that a large import cannot take it from Postgres.

**What the containers may do:** the API runs without root and without any Linux capability. The database and the backup container are on an internal network without internet access, and no port of theirs is published.

## Dictionary data

Without a dictionary, articles, plurals and verb forms have to be typed by hand. Put the files into `./data/lexicon` on the host. The API sees that folder read-only. Load them in this order; every step can be repeated. On a two-core machine the German edition took 6 to 13 minutes, the English one 3 minutes (only its German entries; the complete file takes longer to read) and Tatoeba 1 minute. The database then has about 1.4 GB. The app can be used meanwhile.

```bash
cd data/lexicon
curl -LO https://kaikki.org/dictionary/raw-wiktextract-data.jsonl.gz                    # 2.9 GB, English meanings
curl -L -o de-wiktionary.jsonl.gz https://kaikki.org/dewiktionary/raw-wiktextract-data.jsonl.gz   # 0.3 GB
t=https://downloads.tatoeba.org/exports/per_language
curl -LO $t/deu/deu-eng_links.tsv.bz2 -LO $t/deu/deu_sentences_detailed.tsv.bz2 \
  -LO $t/deu/deu_sentences_with_audio.tsv.bz2 -LO $t/eng/eng_sentences_detailed.tsv.bz2
cd ../..

run() { docker compose exec -w /app/data/lexicon api node "/app/dist/cli/$1.js" "${@:2}"; }
run import-kaikki --edition en raw-wiktextract-data.jsonl.gz
run import-kaikki --edition de de-wiktionary.jsonl.gz
run import-tatoeba --links deu-eng_links.tsv.bz2 --sentences deu_sentences_detailed.tsv.bz2 \
  --english eng_sentences_detailed.tsv.bz2 --audio deu_sentences_with_audio.tsv.bz2
```

For estimated levels and "very common words" in the reader, download a German corpus from the [Leipzig Corpora Collection](https://wortschatz.uni-leipzig.de/en/download/deu) (CC BY 4.0), unpack its `*-words.txt` into the same folder and run `run import-frequency --source leipzig-NAME --lemmatise FILE-words.txt`.

The files can be deleted afterwards.

## Forgotten password

The app sends no e-mail. Somebody with access to the server can set a new random password, which also signs the account out everywhere:

```bash
docker compose exec api node dist/cli/reset-password.js friend@example.com
```

## Backups and restore

There are two kinds:

- **Daily, automatic:** the `backup` container writes the database to `./backups/{daily,weekly,monthly}/` as `.sql.gz` files. It does not include stored media (recordings and imported pictures).
- **Full, on demand:** `deploy/backup.sh` writes the database and the stored media to `./backups/manual/<time>/` and checks that both files can be read. Run it before every update, and regularly from cron, for example `0 3 * * 0 cd /path/to/FlashCardGerman && deploy/backup.sh`. Old folders are not deleted automatically.

The folder `backups/` comes with the repository and belongs to you. If Docker created it on an older install, it belongs to root: run `sudo chown "$(id -u):$(id -g)" backups` once.

The backup folder holds everything your friends have stored, so keep it closed to other users of the machine: `chmod 700 backups`.

Copy backups off the device, for example with `rclone` or `rsync` to another machine. Keep `.env` safe as well, but separately: without `ENCRYPTION_KEY` the stored AI provider keys cannot be read.

Restore (the stack has to be running):

```bash
deploy/restore.sh backups/manual/YYYYMMDD-HHMMSS       # a full backup: database and media
deploy/restore.sh backups/daily/gvs-YYYYMMDD.sql.gz    # a daily one: database only, the media stay as they are
```

The script checks the backup, asks for confirmation, backs up the current state, and loads the backup into a separate database before it replaces anything, so a damaged backup changes nothing. With a full dictionary this takes about a minute and a half.

After a restore, installed apps download their offline decks again by themselves.

## Updating

```bash
git pull && docker compose pull && docker compose up -d   # migrations run automatically on API start
```

## Raspberry Pi 4/5 at home (outline, not tested)

1. **Hardware:** a Pi 5 (8 GB) is recommended; a Pi 4 (4 GB+) works. Boot from an SSD (NVMe HAT or USB 3), not an SD card, because Postgres writes constantly.
2. **OS and Docker:** install 64-bit Raspberry Pi OS Lite (Trixie), then Docker Engine and the Compose plugin from Docker's Debian repository.
3. **Rename the Pi first:** Tailscale certificates publish the machine name in public certificate-transparency logs.
4. **Remote access (recommended): Tailscale.** It is free for up to 6 users.
   - Install Tailscale on the Pi, enable MagicDNS and HTTPS certificates, and set `SITE_ADDRESS=<pi-name>.<tailnet>.ts.net`.
   - Friends install the Tailscale app, and you share the Pi with them.
   - No ports are opened on your router.
5. **Alternative: Cloudflare Tunnel + Access.** Friends don't need to install anything, but you need your own domain on Cloudflare.

## Low-cost cloud (outline, not tested)

- **Same stack on a free VM:** Oracle Cloud Always Free Ampere (arm64; currently 2 OCPU / 12 GB). Run exactly the Compose stack above. Idle VMs can be reclaimed, so keep backups off-site.
- **Managed alternative:** Koyeb free instance (Frankfurt) for the API + Neon free Postgres. This needs small changes (no Caddy, static hosting for the SPA) and is not documented yet.

## Development in Codespaces

The `.devcontainer/` config starts Node 26, pnpm 12 and Postgres 18. It creates `.env` with random secrets, installs Playwright (Chromium + WebKit) and runs migrations. See the README for the remaining steps. Codespaces Free gives 120 core-hours per month (about 60 hours on a 2-core machine). Stop the Codespace when you aren't using it.
