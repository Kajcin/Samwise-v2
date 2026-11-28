# Samwise

Personal garden organizer: plan garden beds on a grid, track plants and their care
info, and auto-generate care tasks that sync to Google Calendar.

This is the new version: a Vue 3 web app and a Node.js API on Postgres, replacing the
Angular + Supabase app. The move is in progress; see
[docs/MIGRATION-PLAN.md](docs/MIGRATION-PLAN.md).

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
cp apps/api/.env.example apps/api/.env
pnpm migrate
pnpm dev                                     # API on :3000, web on http://localhost:5173
```

The first `pnpm db:up` creates two databases: `samwise` for development and
`samwise_test` for the automated tests.

## Checks

```bash
pnpm typecheck
pnpm test        # needs the database running (pnpm db:up)
pnpm build
```
