# Samwise

Personal garden organizer: plan garden beds on a grid, track plants and their care
info, and auto-generate care tasks that sync to Google Calendar.

This is the new version: a Vue 3 web app and a Node.js API on Postgres, replacing the
Angular + Supabase app. The move is in progress; see
[docs/MIGRATION-PLAN.md](docs/MIGRATION-PLAN.md). Ideas for afterwards are in
[docs/ROADMAP.md](docs/ROADMAP.md).

## Layout

| Path              | What                                                              |
| ----------------- | ----------------------------------------------------------------- |
| `apps/api`        | Fastify API, Kysely, SQL migrations in `apps/api/migrations`      |
| `apps/web`        | Vue 3 + Vite app, Bootstrap 5.3 theme, translations in `src/i18n` |
| `packages/shared` | Types and zod schemas used by both                                |

## Local development

Prerequisites: Node.js 24, Docker Desktop, and pnpm (`corepack enable pnpm`, since corepack ships with Node).

```bash
pnpm install
pnpm db:up                                   # Postgres on 127.0.0.1:55432
cp apps/api/.env.example apps/api/.env       # then set SESSION_SECRET (openssl rand -hex 32)
pnpm migrate
pnpm dev:user                                # dev@samwise.local / samwise-dev
pnpm dev                                     # API on :3000, web on http://localhost:5173
```

The first `pnpm db:up` creates two databases: `samwise` for development and
`samwise_test` for the automated tests.

### Signing in

- **Password login** (development only): `pnpm dev:user` creates `dev@samwise.local` with
  the password `samwise-dev`, or resets its password; `pnpm dev:user <email> <password>`
  for another account. It's off in production.
- **Google sign-in and Google Calendar:** set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
  in `apps/api/.env` (the OAuth client from the old app's README, "Google Cloud project"),
  and add these **Authorized redirect URIs** to that client in the Google Cloud console:

  | URI                                              | Purpose                     |
  | ------------------------------------------------ | --------------------------- |
  | `http://localhost:5173/api/auth/google/callback` | Sign-in, local development  |
  | `http://localhost:5173/api/calendar/callback`    | Calendar, local development |
  | `https://<your-domain>/api/auth/google/callback` | Sign-in, production         |
  | `https://<your-domain>/api/calendar/callback`    | Calendar, production        |

  The calendar sync runs inside the API: task changes are queued in the database
  (`calendar_outbox`) and sent to Google every few seconds, retried while Google is
  unreachable.

  A Google account whose verified email matches an existing account (e.g. an imported
  one) is linked to it on its first sign-in. Set `SIGNUP_ALLOWED_EMAILS` to limit who can
  create a new account.

### Plant lookup

Searching the catalog for a plant Samwise doesn't have offers a web search: Wikipedia and
Wikidata find the plant (names, a description, a picture; no key needed). Picking a result
opens "Add a custom plant" pre-filled. If `PERENUAL_API_KEY` is set, the dialog has a
switch, "Use data from Perenual to fill" (off each time), that asks
[Perenual](https://perenual.com/docs/api) for the plant's care by its Latin name: sun,
watering, plant type, and the flowering and harvest months (from seasons, so approximate).
Only empty fields are filled, turning the switch off keeps them, and nothing is saved until
the user does.

Perenual's free plan allows 100 requests a day for personal use (2 for each plant the
switch is turned on for) and shares full data only for its species 1-3000; for other
plants the dialog says there's no care data. Get a key at <https://perenual.com/user/developer>. Both lookups are cached
for 30 days in `plant_lookup_cache`.

## Production

`deploy/compose.yml` runs Samwise on one machine with Docker (Postgres, the API, Caddy,
a Cloudflare Tunnel and nightly backups). [deploy/README.md](deploy/README.md) explains
setting it up, updating, backups and restoring.

## Moving the data from the old app

`pnpm --filter @samwise/api import:supabase` copies everything from the old app's local
Supabase database (which it only reads) into a migrated, empty database, and prints what
it copied. Try it first with `--dry-run`, or into a scratch database:

```bash
docker compose exec db psql -U samwise -d postgres -c "create database samwise_import owner samwise"
DATABASE_URL=postgres://samwise:samwise@127.0.0.1:55432/samwise_import pnpm migrate
pnpm --filter @samwise/api import:supabase --target postgres://samwise:samwise@127.0.0.1:55432/samwise_import
```

At the cutover, add `--rename dev@samwise.local=<your Google address>` (your first Google
sign-in then claims the account) and `--with-calendar` (the Google Calendar connection
carries over). The script's header lists every option.

## Checks

```bash
pnpm typecheck
pnpm test        # needs the database running (pnpm db:up)
pnpm build
```

`pnpm test` empties `samwise_test` and applies the migrations before the API tests run.
It never touches `samwise`, and refuses any database whose name doesn't end in `_test`.

## Database changes

Add a new file to `apps/api/migrations` (`NNNN_what.sql`), update the types in
`apps/api/src/db/schema.ts` to match, and run `pnpm migrate`. Never edit a migration
that has already been applied to a database holding real data.
