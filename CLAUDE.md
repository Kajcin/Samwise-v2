# Samwise: notes for coding agents

Samwise is a personal garden organizer. This repo is the new version: a pnpm monorepo
with a Vue 3 web app (`apps/web`), a Fastify + Kysely API on Postgres (`apps/api`) and
shared types (`packages/shared`). It replaces the Angular + Supabase app in `../Samwise`;
**[docs/MIGRATION-PLAN.md](docs/MIGRATION-PLAN.md)** has the decisions and phases. Keep it
up to date when a phase is done or a decision changes.

## Porting from the old app

- The old SQL tests (`../Samwise/supabase/tests/sql/*.test.sql`) are the spec for the
  business logic: port their assertions to Vitest along with the code.
- Business logic lives in TypeScript services, not in PL/pgSQL functions or triggers.
  Postgres keeps tables, constraints, indexes and FKs.
- Every query that touches user data is scoped by the signed-in user's id (this replaces
  RLS). Test that one user can't see or change another user's rows.
- UI: same look as the old app, Bootstrap 5.3 CSS-only. Follow `docs/DESIGN.md` once it
  is ported (phase 5); until then, follow `../Samwise/docs/DESIGN.md`.

## Data safety

- **Never write to the old Samwise database** (`127.0.0.1:54322`). It holds the owner's
  real data and has no backup. The import script only reads from it.
- Never run `docker compose down -v` or delete the `samwise-db` volume; it will hold real
  data after the import.
- Automated tests use the `samwise_test` database only, never `samwise`.
- Never commit `.env` files; they hold secrets.

## Checks before committing

- `pnpm typecheck`, `pnpm test` (with `pnpm db:up` running) and `pnpm build`: no errors
  or warnings, and no failing tests.
- Look at UI changes in the browser at 1280 px and 390 px wide.
