#!/usr/bin/env bash
# One-time setup after the dev container is created.
set -euo pipefail

pnpm install --frozen-lockfile

# Create a local .env with fresh random secrets (never committed).
if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(openssl rand -base64 36)|" .env
  sed -i "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
  sed -i "s|^DATABASE_URL=.*|DATABASE_URL=postgres://gvs:gvs@postgres:5432/gvs|" .env
  sed -i "s|^TEST_DATABASE_URL=.*|TEST_DATABASE_URL=postgres://gvs:gvs@postgres:5432/gvs_test|" .env
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=gvs|" .env
  echo "Created .env with random secrets."
fi

# Only Chromium + WebKit (the iPad engine) to save Codespaces disk and time.
pnpm exec playwright install --with-deps chromium webkit

pnpm db:migrate
echo
echo "Ready. Create the first admin:"
echo "  ADMIN_EMAIL=you@example.com ADMIN_NAME='You' ADMIN_PASSWORD='a long passphrase' pnpm seed:admin"
echo "Then run: pnpm dev   (web on :5173, API on :3000)"
