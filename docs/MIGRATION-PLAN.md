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

### Phase 1: schema (done)

`0001_schema.sql` is the old schema as it stood after all 23 migrations, taken from a
schema-only dump of the old database: `plants_catalog`, `care_rules`, `beds` (gaps as a
jsonb list of `[row, col]`), `plantings`, `tasks`, `task_plantings`, `plant_photos`,
`user_preferences`, `calendar_credentials`, `plant_lookup_cache`, plus a new `users`
table. Table, column and constraint names are unchanged, and a diff against the old
database shows every column, default, check, FK and index matching. The only differences
are `users`, the dropped `auth.uid()` default and new indexes on filtered foreign keys.
`0002_seed_catalog.sql` holds the 8 built-in plants (ids kept) and their 22 care rules,
identical to the old database. Kysely types are in `src/db/schema.ts`. The test setup
resets `samwise_test` (and refuses any database not named `*_test`) and applies the
migrations before each run.

Left for phase 3: the old database's 17 triggers and their functions (task generation,
rule and season changes updating tasks, planting integrity, keeping one main photo,
normalizing month lists, calendar resync on renames and moves).

### Phase 2: auth (done)

`apps/api/src/auth`:

- **Google sign-in** (`/api/auth/google` → Google → `/api/auth/google/callback`): the
  authorization code flow with PKCE (S256) and a `state` check. The state and code verifier
  ride in a signed, httpOnly cookie that lasts 10 minutes and is cleared on the callback. The
  account is found by Google `sub`, or else by verified email (this links imported
  accounts on their first sign-in), or else created, if `SIGNUP_ALLOWED_EMAILS` allows it.
  Failures go back to `/login?error=<code>` (codes in `packages/shared/src/auth.ts`).
- **Sessions:** a random 32-byte token in the `samwise_session` cookie (httpOnly,
  SameSite=Lax, Secure in production); the `sessions` table stores only its SHA-256.
  30 days, renewed when used with less than 15 days left; expired ones are deleted when
  seen.
- **Development password login** (`POST /api/auth/password`, bcrypt, the same hashes as
  Supabase): on by default in development, refused by the config in production.
  `pnpm dev:user` creates or resets the account and refuses non-local databases.
- `GET /api/me`, `POST /api/auth/logout`, and `app.requireUser`, the pre-handler that every
  route with user data uses (it sets `request.user`).
- State-changing requests that carry an `Origin` header must come from `APP_ORIGIN`
  (in addition to SameSite=Lax).
- Request and response schemas are zod (`fastify-type-provider-zod`), shared from
  `packages/shared`; invalid requests get `400 {error: 'invalid_request'}`.

The placeholder home page shows who's signed in, with a Google sign-in link and sign-out.
The real login screen is phase 5.

Later: purge expired sessions in the nightly job (phase 3), so ones never used again
don't pile up.

### Phase 3: domain services (done)

The SQL logic rewritten in TypeScript, using **the old SQL tests as the spec**: every
assertion in `supabase/tests/sql/*.test.sql` (their calendar parts in phase 4) is now a
Vitest test.

1. **Garden (done):** `src/garden`. The bed shape (adding and removing slots, growing and
   trimming the box) is pure functions in `shape.ts`; the service locks the bed, applies
   the change and moves plantings in an order the one-plant-per-cell index accepts.
   Endpoints: `/api/beds` (list, create), `/api/beds/:id` (read, rename, delete),
   `/api/beds/:id/slots` (add; `DELETE .../slots/:row/:col` removes),
   `/api/beds/:id/plantings` (list active, plant), `DELETE /api/plantings/:id` (take out).
   Taking a plant out detaches its unfinished tasks and drops generated tasks left with
   no plantings; planting and taking out call `syncPlantTasks`.
   Ports of the old tests 0001, 0003 and 0018. Beds are now limited to 1-20 rows and
   columns at creation too (before, only the UI checked it).
2. **Plant catalog (done):** `src/catalog`. `/api/plants` (built-in and own, by name;
   create), `/api/plants/:id` (read, edit, delete), `POST /api/plants/:id/copy` (now one
   server-side transaction, with the name and notes in the chosen language),
   `/api/plants/:id/deletion-check`, `/api/plants/:id/care-rules` (list, add) and
   `/api/care-rules/:id` (`PUT` replaces, `DELETE`). Built-in plants and their rules are
   read-only (403 `read_only`). Edits are validated against the merged plant, so "shrubs and
   trees have no life cycle" holds across partial changes. Months are stored sorted without
   repeats (the old normalize triggers). Rule changes, and season changes of a plant with a
   seasonal rule, call `syncPlantTasks`. Deleting a plant also deletes its uploaded photo
   files (after the commit). Ports of the old tests 0010, 0015, 0016 and 0017.
3. **Task generation (done):** `src/tasks`. `periods.ts` is the pure date logic (one-off
   tasks; repeating all year, 90 days ahead; repeating within months or a season,
   restarting on each season's 1st, a year ahead; yearly for a month or its early/late
   half, a year ahead). `sync.ts` is `syncPlantTasks`: one task per user, plant, type and
   day, `task_plantings` linking the plantings it covers, repeating rules counted from
   the earliest active planting; pruning only touches upcoming unfinished tasks.
   `src/jobs/nightly.ts` replaces pg_cron: the top-up (adds only) plus deleting expired
   sessions, under an advisory lock, at startup and daily at 03:00 UTC. Tasks API:
   `GET /api/tasks?status=open&until=YYYY-MM-DD` (each task with its plant and `places`,
   flattened from the old nested `plantings`), `POST /api/tasks` (manual task),
   `PATCH /api/tasks/:id {completed}`. Ports of the old tests 0004, 0005, 0012, 0013 and
   0019-0023. The old test 0012 would have failed on the 1st of a month (a year ahead from
   the 1st ends just before the month comes round again); the behaviour is kept, and the
   tests use a mid-month date.
4. **Photos (done):** `src/photos`. Files on disk under `PHOTO_DIR` (a Docker volume in
   production), in the old layout `<user>/<plant>/<id>.<ext>`, so imported files keep
   their paths. `POST /api/plants/:id/photos/upload` takes the image bytes as the body
   (JPEG, PNG or WebP by their first bytes, at most 5 MB; the browser still shrinks them);
   `POST /api/plants/:id/photos` adds a link or a Wikimedia picture with its credit;
   `GET /api/plants/:id/photos` (main first, then newest), `GET /api/photos/main`,
   `PUT /api/photos/:id/main`, `DELETE /api/photos/:id` (an upload's file too).
   `GET /api/photos/:id/file` serves an upload to its owner only, replacing Supabase's
   signed URLs (`display_url` says where to show each photo from). One main photo per
   user and plant: the first becomes it, a deleted main passes to the newest. Port of the
   old test 0014.
5. **Preferences (done):** `src/preferences`. `GET /api/preferences` (`language`, null until
   saved) and `PUT /api/preferences {language, only_if_unset}`; the first sign-in saves the
   browser's language with `only_if_unset`. Port of the old test 0009.

### Phase 4: integrations (done)

1. **Plant lookup (done):** `src/lookup`. `plants.ts` and `wikimedia.ts` are the old
   Edge Function's code almost unchanged; `GET /api/plant-lookup?query=&language=` answers
   `{candidates, cached}` in snake_case (each picture's credit in the same shape a
   Wikimedia photo is added with). The shared cache keeps the old shape and key (`v3:…`),
   30 days. A failed lookup is 502 `lookup_failed`. `WIKIMEDIA_USER_AGENT` is optional.
2. **Google Calendar (done):** `src/calendar`. The old pg_net webhooks are replaced by an
   outbox (migration 0004, `calendar_outbox`): every change that touches an event queues
   its task in the same transaction (`outbox.ts`), and a worker in the API process
   (`jobs/calendar.ts`, every 5 s) brings each event in line with its task as it is by
   then, or deletes it once the task is gone (`sync.ts`). Failures are retried after
   1, 2, 4… minutes, at most 6 h; a revoked grant or a deleted calendar marks the
   connection broken and drops the user's queue. Queued: new tasks, completed or not,
   places changed (plantings added or taken out, bed deleted), plant deleted; upcoming
   tasks only for a plant or bed rename, plantings moved by a slot change, and a
   language change. Endpoints: `GET /api/calendar` (`{available, status, pending}`),
   `GET /api/calendar/connect` (redirect to Google with PKCE; scope
   `calendar.app.created`, offline), `GET /api/calendar/callback` (stores the
   credentials, queues every upcoming task, redirects to `/settings?calendar=connected`
   or `?calendar_error=<code>`), `POST /api/calendar/disconnect` (`{calendar_deleted}`).
   The connect flow now runs on the server (the old app sent the code from the browser to
   an Edge Function), so the Google client needs one more redirect URI,
   `<origin>/api/calendar/callback` (README). Ports of the Deno tests for
   `_shared/google`, `_shared/tasks`, `calendar-sync`, `connect-calendar` and
   `disconnect-calendar`, and of the calendar parts of the SQL tests 0007-0010, 0012,
   0018 and 0019. A task's places are grouped by bed, keeping two beds of the same name
   on lines of their own.

### Phase 5: frontend (done)

Every screen of the Angular app is in `apps/web`, with the same look and texts: the shell
and login, the garden, the plant catalog and plant pages with their photos, the dashboard
and task agenda, and settings. Shared pieces in `src/core`: the API client (`ApiError` with
the API's codes; a 401 leads to the login page), the auth store, the user's language,
`AppModal`, the confirm dialog, `AppLoading`/`AppSpinner` and `AppIcon` (the same generated
icons). The translations and styles are the old files unchanged, apart from the new texts:
sign-in errors, the calendar's "being added" and "still on the way" messages, and a server
without Google configured. `docs/DESIGN.md` is ported with Vue names and paths. The old
specs are ported to Vitest (jsdom), with pages mounted against a fake API behind fetch
(`src/test-utils.ts`). Every screen was checked at 1280 px and 390 px.

What changed for the user:

- Google sign-in and connecting the calendar are redirects through the API; the calendar
  comes back to `/settings?calendar=connected` (or `?calendar_error=<code>`).
- After connecting, Settings says how many tasks are being added, and while connected,
  how many changes are still on their way to Google (the outbox).
- A rule's notes are saved by replacing the rule (the API has no partial rule update).
- Done buttons no longer wrap their label on narrow task rows.

### Phase 6: data migration (done)

`pnpm import:supabase` (`apps/api/src/scripts/import-from-supabase.ts`, logic in
`src/import/supabase.ts`) copies the old local database into a migrated, empty Samwise
database, keeping every id:

- `auth.users` into `users`: Supabase's bcrypt `encrypted_password` becomes
  `password_hash` as it is (the old password keeps working), a Google identity becomes
  `google_sub`. `--rename old=new` gives an account a new email.
- Every table: the users' plants and rules (built-in ones are already in the new
  database), beds, plantings, tasks with their calendar event ids, task links, photos,
  preferences and the lookup cache. Uploaded photo files are downloaded from Supabase
  Storage into `PHOTO_DIR` under the same paths (needs `SUPABASE_SERVICE_ROLE_KEY`).
- The Google Calendar connection only with `--with-calendar`: copying its refresh token
  lets the new app sync to the same calendar, so it belongs to the cutover, not to trials.

The old database is opened read-only (server-side `default_transaction_read_only` and a
read-only transaction, which is also one consistent snapshot). The target is written in one
transaction; it must have no accounts, so the import can't mix with data already there.
It refuses source columns the new database has no place for, then reads every copied row
back and compares it column by column with the old one, failing on any difference.
`--dry-run` does all of it and rolls back.

Tried on the real data (into a scratch database, `samwise_import`): 2 accounts, 11 own
plants and 12 rules, 4 beds, 24 plantings, 49 tasks with 70 links, 22 photos (links and
Wikimedia pictures; no uploaded files), 2 preferences and 16 cached lookups, all read back
equal. Signing in with the old development password worked, the screens showed the real
garden, and the nightly top-up added no task: the new task engine agrees with the old one.

**Account linking (decided):** at the cutover, run the import with
`--rename dev@samwise.local=<the owner's Google address>`. The first Google sign-in with
that (verified) address then claims the account with all its data. `preview@samwise.local`
is imported as it is; with password login off in production, nobody can sign in to it.

### Phase 7: production (done, but for the machine and domain)

`deploy/compose.yml` runs everything on one machine, built from a checkout of the
repository (no image registry): Postgres 17 (volume `pgdata`), the API
(`docker/api.Dockerfile`: tsdown bundle plus production dependencies; applies migrations at
start; photos on volume `photos`), Caddy serving the built web app and passing `/api` to the
API (`docker/web.Dockerfile`, `deploy/Caddyfile`, with security headers and a strict CSP),
Cloudflare Tunnel (profile `tunnel`, token from the dashboard; HTTPS ends at Cloudflare, no
router port), and the backups. Settings in `deploy/.env` (`deploy/.env.example`); the
guide is `deploy/README.md`.

**Backups** (`deploy/backup/backup.sh`, the old setup had none): a `pg_dump` every night
and at start if the day's dump is missing, kept only once `pg_restore` can read it; 14
daily dumps plus each month's 1st for a year; the uploaded photos copied alongside.
`restore.sh` restores a dump. `BACKUP_DIR` should be on another disk or a synced folder.

Hardening on the way: production refuses to start without `SIGNUP_ALLOWED_EMAILS`, Zod runs
without eval in the browser (the CSP forbids it), and health checks aren't logged. CI now
also builds both images and checks the compose file.

Tried on this PC as a separate stack (`-p samwise-smoke`, port 8090): it built and started
healthy, the real data restored into it with `restore.sh`, every screen worked through
Caddy with no browser errors, and a backup restored into an empty database matched row for
row, uploaded photo included.

Still to do on the real machine: install Docker, fill in `deploy/.env`, create the tunnel
for the domain, add the Google redirect URIs for it, and start the stack (deploy/README.md).

### Phase 8: cutover

Final data import, switch Google redirect URIs, retire the old app (archive the old
GitHub repository, linking to Samwise-v2).
