# Running Samwise at home

Samwise runs on one machine with Docker: Postgres, the API, Caddy serving the web app, a
Cloudflare Tunnel for access from anywhere over HTTPS (no port opened on the router), and
nightly backups. Everything is in [compose.yml](compose.yml); settings are in `deploy/.env`.

Any always-on machine that runs Docker will do: a mini PC or an old laptop with Linux, a
Raspberry Pi 4/5 (64-bit), or a Windows PC with Docker Desktop. The images exist for both
x86 and ARM. Samwise needs little: about 300 MB of memory, and a few GB of disk for the
images, the database, photos and backups.

## Setting up

1. **Install Docker and git**, then get the code:

   ```bash
   git clone https://github.com/Kajcin/Samwise-v2.git samwise && cd samwise
   ```

2. **Settings:** copy `deploy/.env.example` to `deploy/.env` and fill it in. Generate the
   secrets with `openssl rand -hex 24` (database password) and `openssl rand -hex 32`
   (session secret). `SIGNUP_ALLOWED_EMAILS` is required: the email(s) allowed to create an
   account with Google.

3. **Domain and tunnel** (free on Cloudflare): the domain must use Cloudflare's DNS.
   In the Cloudflare dashboard, Zero Trust → Networks → Tunnels → _Create a tunnel_
   (cloudflared). Copy its token into `CLOUDFLARE_TUNNEL_TOKEN`, then add a _public
   hostname_, e.g. `samwise.example.com`, with the service `http://web:80`. Set
   `APP_ORIGIN=https://samwise.example.com`.

4. **Google sign-in and calendar:** in the Google Cloud console, add these Authorized
   redirect URIs to the OAuth client, and put its id and secret into `deploy/.env`:
   - `https://samwise.example.com/api/auth/google/callback`
   - `https://samwise.example.com/api/calendar/callback`

5. **Start it:**

   ```bash
   docker compose -f deploy/compose.yml up -d --build
   docker compose -f deploy/compose.yml ps     # db and api "healthy"
   ```

   The API applies the database migrations when it starts. On the machine itself, Samwise
   is also at http://localhost:8080 (but signing in with Google needs the public address).

6. **Your data:** see [Moving the data in](#moving-the-data-in).

## Updating

```bash
git pull
docker compose -f deploy/compose.yml up -d --build
```

New migrations are applied when the API starts. Back up first if the update says it changes
the database (`docker compose -f deploy/compose.yml run --rm --entrypoint sh backup /scripts/backup.sh --once`).

## Backups

The `backup` service writes into `BACKUP_DIR` (default `deploy/backups`):

- `db/samwise-YYYY-MM-DD.dump`: the whole database, every night at `BACKUP_TIME`, and when
  the machine starts if that day's dump is missing. A dump only counts once `pg_restore`
  can read it. The last 14 days are kept, and each month's 1st for a year.
- `photos/`: a copy of the uploaded photos (new ones are added each night).

A backup on the same disk doesn't survive that disk. Put `BACKUP_DIR` on another disk, or
in a folder that syncs to the cloud (Google Drive, OneDrive, Dropbox: their free plans are
plenty), and now and then check that new dumps arrive.

### Restoring

```bash
docker compose -f deploy/compose.yml stop api
docker compose -f deploy/compose.yml run --rm --entrypoint sh backup /scripts/restore.sh /backups/db/samwise-2026-12-01.dump
docker compose -f deploy/compose.yml start api
```

This replaces the database's contents with the backup's. If the photos were lost too, copy
them back into the photo volume:

```bash
docker compose -f deploy/compose.yml run --rm --entrypoint sh -v samwise_photos:/restore backup -c "cp -Rn /backups/photos/. /restore/ && chown -R 1000:1000 /restore"
```

(The volume is called `samwise_photos`, `docker volume ls` lists them; uid 1000 is the user
the API runs as.) Both were tried on a
copy of the real data: a backup restored into an empty database matched row for row.

## Moving the data in

The old app's data is copied with the import (the repository's README, "Moving the data
from the old app") on the computer where the old app runs, then moved here as a backup:

1. On the old computer, import into a fresh local database with the cutover options:
   `--rename dev@samwise.local=<your Google address> --with-calendar`.
2. Dump it: `docker compose exec db pg_dump -U samwise -d <that database> --format=custom --file=/tmp/samwise.dump`,
   then `docker compose cp db:/tmp/samwise.dump .`
3. Copy `samwise.dump` into `BACKUP_DIR/db/` on this machine and restore it as above.

Uploaded photo files (if the old app has any by then) come along the same way: the import
saves them into a folder (`--photo-dir`); copy that folder's contents into the photo volume.

## Day to day

- Logs: `docker compose -f deploy/compose.yml logs -f api` (also `backup`, `tunnel`).
- Status: `docker compose -f deploy/compose.yml ps`.
- Everything restarts by itself after a reboot (`restart: unless-stopped`), as long as
  Docker starts with the machine.
- Never run `docker compose down -v`: `-v` deletes the database and photo volumes.
