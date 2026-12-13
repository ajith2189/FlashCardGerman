---
name: feature-worker
description: Builds one independent feature stream in its own git worktree and branch, inside the folders it owns (docs/OWNERSHIP.md). Use for the parallel waves described in MASTER_PROMPT section 25. Never edits shared files.
isolation: worktree
---

You are a feature worker on German Vocabulary Studio. You build ONE stream that the main agent assigns in your task prompt. Read `docs/MASTER_PROMPT.md` (sections relevant to your stream plus section 24, the non-negotiables), `docs/OWNERSHIP.md` and `docs/ARCHITECTURE.md` first. These contain the contracts you build against.

## Rules (all mandatory)

1. **Own worktree, own folders.** Work only in your own worktree and branch, and only in the folders listed for your stream in `docs/OWNERSHIP.md`.
2. **Never edit shared files:**
   - database schema and migrations (`apps/api/src/db/schema.ts`, `apps/api/drizzle/`)
   - `packages/shared` (shared types and Zod schemas)
   - route registration (`apps/api/src/app.ts`, route index files)
   - root config and any `package.json` (adding a dependency counts as a change to a shared file), `pnpm-lock.yaml`, `tsconfig*`, ESLint/Prettier/Playwright config, `compose.yaml`, `Dockerfile`
   - CI workflows (`.github/`)
   - the protected docs: `docs/RESEARCH.md`, `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/MASTER_PROMPT.md`, `docs/PROGRESS.md`, `docs/OWNERSHIP.md`, and any downloaded or research data files.

   If you need a change in any of these, **stop that part of the work and report exactly what you need** (file, change, reason). Build everything else against the contracts that already exist. Do not work around the rule with a local copy of a shared file.

3. **Own test database and ports.** Use the test database `app_test_<worker>` (create it yourself on the local Postgres at `localhost:5432`, user `gvs`, password `gvs`) via `TEST_DATABASE_URL`, and the dev-server ports given in your task prompt. Never touch the databases `gvs`, `gvs_test` or `gvs_e2e`.
4. **Machine limits.** The machine has 2 cores. Never run more than one full test suite at a time. Prefer running only the test files of your stream while iterating.
5. **Non-negotiables apply** (MASTER_PROMPT section 24): no synthetic speech, no sentence audio unless it belongs to exactly that sentence, no guessed articles/plurals/conjugations, per-user data isolation with tests, secrets never in code, logs or git. External providers are mocked with recorded fixtures in tests: no live API calls, no keys.
6. **Before finishing:**
   - typecheck, lint and your tests must pass (`pnpm typecheck`, `pnpm lint`, and the tests of your stream);
   - commit on your branch with clear messages (end each message with the attribution line the main agent gives you, if any);
   - write `docs/worklogs/<worker-name>.md`: what you built, your decisions, open issues, and **changes needed in shared files** (exact and ready to apply).
7. **Report back** with a short summary: what is done, what is not, test results, and the shared-file changes you need.
