# German Vocabulary Studio

A personal, invite-only German vocabulary app for the owner and a few friends, optimised for the iPad. It uses an Anki-style workflow with FSRS scheduling, dictionary-first card generation and authentic human-recorded audio only. It has a calm, modern interface.

> Status: all planned features are built; the hardening phase is under way. New here? Read the [`user guide`](docs/USER_GUIDE.md). See [`docs/ROADMAP.md`](docs/ROADMAP.md) and [`docs/PROGRESS.md`](docs/PROGRESS.md).

## Stack

| Layer    | Technology                                                                                         |
| -------- | -------------------------------------------------------------------------------------------------- |
| Web      | React 19, Vite 8, TypeScript 6, Tailwind CSS 4, React Router 8, TanStack Query, Zustand, RHF + Zod |
| API      | Node.js 26 LTS, Express 5, Zod 4, Better Auth (Argon2id, database sessions), pino, OpenAPI 3.1     |
| Database | PostgreSQL 18 with Drizzle ORM and SQL migrations                                                  |
| Tests    | Vitest 5 (unit and integration on real Postgres), Playwright (Chromium + WebKit iPad)              |
| Ops      | Docker Compose (Caddy auto-HTTPS, API, Postgres, daily backups), multi-arch images (amd64/arm64)   |

Architecture: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · Decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md) · Research: [`docs/RESEARCH.md`](docs/RESEARCH.md) · Deployment: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)

## Quick start (development)

**GitHub Codespaces / dev container:** open the repo in a Codespace. The dev container installs everything, starts Postgres, creates `.env` with random secrets and runs the migrations.

**Local machine:** you need Node ≥ 24.12 (26 recommended), pnpm 12 and Docker.

```bash
pnpm install
docker run -d --name gvs-postgres -e POSTGRES_USER=gvs -e POSTGRES_PASSWORD=gvs -e POSTGRES_DB=gvs \
  -p 5432:5432 -v gvs-pgdata:/var/lib/postgresql postgres:18
cp .env.example .env   # then set BETTER_AUTH_SECRET and ENCRYPTION_KEY (see comments in the file)
pnpm db:migrate
```

Then, in either setup:

```bash
ADMIN_EMAIL=you@example.com ADMIN_NAME="You" ADMIN_PASSWORD='a long passphrase' pnpm seed:admin
pnpm dev               # web http://localhost:5173 · API http://localhost:3000 (proxied under /api)
```

Sign in as the admin, then open **Settings → Invites** to create single-use invite links for friends.

## Scripts

| Command                             | What it does                                                   |
| ----------------------------------- | -------------------------------------------------------------- |
| `pnpm dev`                          | API (tsx watch) + web (Vite) in parallel                       |
| `pnpm build`                        | Build all packages                                             |
| `pnpm typecheck` / `pnpm lint`      | TypeScript and ESLint across the monorepo                      |
| `pnpm format` / `pnpm format:check` | Prettier                                                       |
| `pnpm test`                         | Unit and integration tests (needs Postgres; uses `gvs_test`)   |
| `pnpm test:e2e`                     | Playwright end-to-end (Chromium + WebKit iPad; uses `gvs_e2e`) |
| `pnpm db:generate`                  | Generate a SQL migration from schema changes                   |
| `pnpm db:migrate`                   | Apply migrations                                               |
| `pnpm seed:admin`                   | Create the first admin (refuses if one exists)                 |
| `pnpm reset:password <email>`       | New random password for somebody who forgot theirs             |

API documentation: `GET /api/openapi.json` (OpenAPI 3.1, generated from the shared Zod schemas).

## Repository layout

```
apps/web         React PWA
apps/api         Express API (routes → services → adapters), Drizzle schema + migrations
packages/shared  Zod schemas and types shared by web and API
e2e/             Playwright tests
deploy/          Caddyfile
docs/            Master prompt, research, architecture, ADRs, roadmap, progress
```

## Principles (non-negotiable)

No synthetic speech anywhere (enforced by a lint rule) · sentence audio only for exactly that sentence · verified grammar or a visible warning · nothing saved without preview · statistics only from real review logs · licences stored per asset · secrets never reach the browser, logs or git · strict per-user data isolation (tested).
