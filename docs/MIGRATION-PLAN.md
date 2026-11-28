# Migrating Samwise from Supabase + Angular

The old app lives in `../Samwise` (Angular 22 on Supabase). It stays untouched and runnable
until cutover; this repo replaces it piece by piece.

## Decisions

| Topic          | Decision                                                                                                                                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Layout         | pnpm workspaces: `apps/api`, `apps/web`, `packages/shared`                                                                                                                                                          |
| Backend        | Node 24, Fastify 5, Kysely (typed SQL), zod for validation                                                                                                                                                          |
| Database       | Postgres 17. Migrations are plain `.sql` files in `apps/api/migrations`, run by our own small runner (`src/db/migrate.ts`)                                                                                          |
| Business logic | **In TypeScript.** The 42 PL/pgSQL functions and ~40 triggers of the old app become services in `apps/api`. Postgres keeps tables, constraints, indexes and FKs only.                                               |
| Frontend       | Vue 3 + Vite + TypeScript, Pinia, Vue Router, vue-i18n with an ICU message compiler (the old `cs.json` / `en.json` carry over unchanged), Bootstrap 5.3 CSS-only, same look as today (`docs/DESIGN.md` gets ported) |
| Tests          | Vitest everywhere. API integration tests run against the `samwise_test` database, never the dev one.                                                                                                                |
| Production     | Self-hosted at home, machine not chosen yet: a portable `docker-compose` (Postgres, API, web behind a reverse proxy) plus a Cloudflare Tunnel for public HTTPS. Must stay free.                                     |
| Data           | A one-off, read-only migration script copies the real data out of the old local Supabase DB, including photos.                                                                                                      |
| GitHub         | Public repository [Kajcin/Samwise-v2](https://github.com/Kajcin/Samwise-v2), with CI on every push                                                                                                                  |

## What replaces what

| Supabase / Angular piece                                                                            | Replacement                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase Auth (Google sign-in, dev password login)                                                  | Google OAuth (authorization code flow) in the API, sessions in a `sessions` table, an httpOnly cookie. Dev password login only when `NODE_ENV=development`. |
| RLS policies (`auth.uid()`)                                                                         | Every query in the API is scoped by the session's user id; tests check that one user can't read or change another's rows (port of `0001_rls.test.sql`).     |
| PostgREST (`supabase.from(...)`) and RPCs                                                           | REST endpoints in Fastify, request and response schemas in `packages/shared`                                                                                |
| PL/pgSQL triggers (task generation, rule changes updating tasks, integrity checks)                  | Service functions called inside the same DB transaction as the change that triggers them                                                                    |
| pg_cron nightly top-up (`top_up_recurring_tasks`)                                                   | A scheduler inside the API process (03:00 daily), idempotent like today, plus a catch-up run at startup, since a home server may have been off overnight    |
| pg_net webhook → `calendar-sync` Edge Function                                                      | An outbox table written in the same transaction as the task change, drained by a worker in the API (retries, no lost events while Google is down)           |
| Vault secrets                                                                                       | Environment variables (`.env`, never committed)                                                                                                             |
| Supabase Storage (`plant-photos` bucket)                                                            | Files on disk (a Docker volume) behind an API route that checks ownership                                                                                   |
| Edge Functions on Deno (`plant-lookup`, `connect-calendar`, `disconnect-calendar`, `calendar-sync`) | API modules. Their logic and tests (`lookup.ts`, `wikimedia.ts`, `google.ts`, `sync.ts`, ...) are plain TypeScript and port almost as they are.             |
| Transloco + messageformat                                                                           | vue-i18n with an intl-messageformat compiler (done in phase 0)                                                                                              |
| Karma + Jasmine                                                                                     | Vitest + Vue Test Utils                                                                                                                                     |

## Phases

Each phase ends with green tests, a clean build and a commit.

### Phase 0: skeleton (done)

Workspace, dev Postgres in Docker (port 55432, databases `samwise` and `samwise_test`),
Fastify app with `/api/health`, the SQL migration runner, the Vue app with the Samwise theme
and i18n, CI, and the GitHub repository.

### Phase 1: schema

The **final** shape of the old schema after all 23 migrations, rewritten as a fresh
`0001_schema.sql` (no history replay): `users`, `plants_catalog`, `care_rules`, `beds`,
`bed_slots`, `plantings`, `tasks`, `plant_photos`, `user_preferences`,
`calendar_connections`, `plant_lookup_cache`, ..., with every check constraint, unique
index and FK. Seed the built-in plant catalog (old `0002` and later seed updates).
Kysely table types in `src/db/schema.ts`. Port `0002_seed_catalog.test.sql`.

### Phase 2: auth

Google sign-in, sessions, sign-out, `/api/me`, dev password login, a `requireUser` hook.
Users keep their Google `sub`, so migrated accounts sign in to their own data.

### Phase 3: domain services (the big one)

Rewrite the SQL logic in TypeScript, using **the old SQL tests as the spec**: every
assertion in `supabase/tests/sql/*.test.sql` becomes a Vitest test before or with the code.

1. Garden: beds, slots (`add_bed_slot`, `remove_bed_slot`), `delete_bed`, plantings and
   their integrity rules (0003, 0018)
2. Plant catalog: plants, traits, season months, care rules, editing, `plant_deletion_check`
   and `delete_plant` (0010, 0015, 0016, 0017)
3. Task generation: one-off and recurring rules, yearly and month-part rules, seasonal
   repeating rules, the rolling window, the nightly top-up, rule changes updating upcoming
   tasks, shared tasks (0004, 0005, 0012, 0013, 0019-0023)
4. Photos: upload, links, Wikimedia, main photo (0014)
5. Preferences and languages (0009)

### Phase 4: integrations

Plant lookup (Wikidata/Wikipedia, with the cache), the Google Calendar connection
(connect, disconnect, status) and sync through the outbox. Port the Deno tests.

### Phase 5: frontend

Port the Angular app screen by screen, in this order: shell + login, garden, plant
catalog and detail, photos, tasks + dashboard, settings. Shared pieces first (modal,
confirm dialog, loading, icons, dates, image resize). Port `docs/DESIGN.md` with Vue paths.
Port the component and service specs to Vitest. Check every screen at 1280 px and 390 px.

### Phase 6: data migration

`scripts/import-from-supabase`: connects **read-only** to the old local DB
(`postgres://postgres:postgres@127.0.0.1:54322/postgres`), maps `auth.users` +
`auth.identities` (Google `sub`) to `users`, copies every table with its ids, and downloads
photo files from Supabase Storage. Re-runnable into an empty DB; prints counts to compare.
Never writes to the old DB.

### Phase 7: production

A production compose file (Postgres, API, web served by Caddy, Cloudflare Tunnel), Google
OAuth redirect URIs for the new domain, and **nightly `pg_dump` backups**. The old setup
had no backup at all. Pick the machine.

### Phase 8: cutover

Final data import, switch Google redirect URIs, retire the old app (archive the old
GitHub repository, linking to Samwise-v2).
