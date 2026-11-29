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
- UI: follow **[docs/DESIGN.md](docs/DESIGN.md)** for every UI change (layout, dialogs,
  forms, buttons, texts, accessibility) and reuse the shared components it lists. If you
  need a pattern it doesn't cover, add it to DESIGN.md in the same change.

## API conventions

- One folder per area in `apps/api/src` (`garden/`, ...). Its `service.ts` does the work,
  each function taking the db and the user's id first; its `routes.ts` is a Fastify plugin
  that adds `app.requireUser` and validates with the zod schemas from `packages/shared`.
- JSON field names are the database's snake_case, as in the old app's types.
- Ids are `z.guid()`, never `z.uuid()`: the built-in plants' ids
  (`a0000000-...-000000000001`) aren't RFC version-4 UUIDs, and Zod 4's `uuid()` rejects them.
- A refused request: throw `DomainError(status, code, details)` from the service; the
  response is `{ error: code, ...details }`. Another user's row is a plain 404.
- Work that spans several writes runs in one `db.transaction()`. Kysely can't nest them, so
  helpers that run inside one take a `Transaction`.
- "Today" is `utcToday(now())`, with `now` injected so tests control the clock.
- Google Calendar: a change to a task, or to what its event says (plant or bed name, its
  places, the user's language), must queue the task with `queueTaskEvents` or
  `queueUpcomingTaskEvents` (`src/calendar/outbox.ts`) in the same transaction. Queue
  before deleting tasks (the queue keeps their event ids). The worker does the rest.

## Data safety

- **Never write to the old Samwise database** (`127.0.0.1:54322`). It holds the owner's
  real data and has no backup. The import script only reads from it, in a read-only
  session.
- Never run `docker compose down -v` or delete the `samwise-db` volume; it holds a copy of
  the owner's data. The same goes for production's `pgdata` and `photos` volumes
  (`deploy/compose.yml`): they hold the real data.
- Automated tests use the `samwise_test` database only, never `samwise`.
- Never commit `.env` files; they hold secrets.

## Checks before committing

- `pnpm typecheck`, `pnpm test` (with `pnpm db:up` running) and `pnpm build`: no errors
  or warnings, and no failing tests.
- Look at UI changes in the browser at 1280 px and 390 px wide.
