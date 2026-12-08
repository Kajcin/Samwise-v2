# Cultivars

Status: phases 1-6 done (cultivars in the API and the app, copying, the plant lookup); phase 7 (optional) to do.

Record which cultivars of a plant you grow ("Hidcote" and "Munstead" lavender), where each
one is planted, and photos of each. A cultivar shares everything that decides care with its
plant: sun, watering, plant type, seasons and care rules stay on the plant, and tasks stay
one per plant and day, however many cultivars it covers.

## Decisions

| Topic               | Decision                                                                                                                                                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What a cultivar has | A name, notes and a source link, plus its own photos. No care fields: differences (flower colour, height, a later bloom) go in its notes.                                                                                                                            |
| Plantings           | A planting may name one cultivar of its plant (optional). Existing plantings have none until you pick one.                                                                                                                                                           |
| Built-in plants     | You can add cultivars to a built-in plant without copying it. The cultivars are yours; the plant stays read-only.                                                                                                                                                    |
| Copying a plant     | Copying a built-in plant to customize it moves your cultivars of it to the copy, and with each cultivar its photos and its plantings (they then follow the copy's care rules, which start out the same). Plantings without a cultivar stay where they are, as today. |
| Existing plants     | "Make this a cultivar of…" turns one of your plants into a cultivar of another plant, moving its plantings, photos and tasks: for a cultivar that was added as a plant of its own. No plant in the current data needs it, so it's the last phase and optional.       |
| Tasks               | Unchanged: generated per plant. A task's places name the cultivar of each cell.                                                                                                                                                                                      |
| Names               | As typed, not translated; unique per user and plant, ignoring case.                                                                                                                                                                                                  |

## Data

Migration `0005_cultivars.sql`:

```sql
create table plant_cultivars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  plant_id uuid not null references plants_catalog(id) on delete cascade,
  name text not null,
  notes text,
  source_url text,
  created_at timestamptz not null default now(),
  constraint plant_cultivars_name check (length(btrim(name)) between 1 and 100),
  constraint plant_cultivars_source_url_http check (source_url ~* '^https?://\S+$'),
  -- The target of the composite foreign keys below.
  constraint plant_cultivars_id_plant unique (id, plant_id)
);
create unique index plant_cultivars_one_name
  on plant_cultivars (user_id, plant_id, lower(btrim(name)));

alter table plantings add column cultivar_id uuid;
alter table plantings add constraint plantings_cultivar
  foreign key (cultivar_id, plant_id) references plant_cultivars (id, plant_id)
  on update cascade on delete set null (cultivar_id);

alter table plant_photos add column cultivar_id uuid;
alter table plant_photos add constraint plant_photos_cultivar
  foreign key (cultivar_id, plant_id) references plant_cultivars (id, plant_id)
  on update cascade on delete cascade;
```

- **The composite keys** make the database refuse a "Hidcote" planting of thyme: a
  planting's or photo's cultivar must belong to the same plant.
- **`on update cascade`**: moving a cultivar to another plant (copying, making a plant a
  cultivar) is one update of `plant_cultivars.plant_id`; its plantings and photos follow.
- **Deleting a cultivar**: its photos go with it, past plantings keep their row without a
  cultivar (`set null (cultivar_id)`, Postgres 15+). The service refuses while the cultivar
  is in a bed (see API).
- **Main photos**: the unique index `plant_photos_one_main (user_id, plant_id) where is_main`
  becomes two: one main photo per plant among the plant's own photos
  (`where is_main and cultivar_id is null`), and one per cultivar
  (`(user_id, cultivar_id) where is_main and cultivar_id is not null`).
- Kysely types in `src/db/schema.ts`; the Supabase import is unaffected (the new columns
  are nullable and the old database has no cultivars); its test passes unchanged.

## API

New area `src/cultivars` (service + routes), schemas in `packages/shared/src/cultivars.ts`.
A cultivar is its owner's: another user's is a plain 404, also when it belongs to a
built-in plant both can see.

- `GET /api/cultivars`: all of the user's cultivars (for the catalog and the garden).
- `GET /api/plants/:id/cultivars`, `POST /api/plants/:id/cultivars {name, notes,
source_url}`: the plant may be built-in or the user's own. A duplicate name is
  409 `cultivar_exists`.
- `PATCH /api/cultivars/:id`, `DELETE /api/cultivars/:id`: deleting is refused while the
  cultivar is in a bed (409 `cultivar_in_garden {beds}`, as for plants);
  `GET /api/cultivars/:id/deletion-check` says which beds, for the confirmation.
- **Plantings**: `POST /api/beds/:id/plantings` takes an optional `cultivar_id`;
  new `PATCH /api/plantings/:id {cultivar_id}` sets or clears it (400
  `cultivar_not_found` when it isn't one of the user's cultivars of that plant, also
  another user's). A past planting can be changed too, to correct its history. Planting
  responses include `cultivar_id`.
- **Photos**: `POST /api/plants/:id/photos` and `.../photos/upload` take an optional
  `cultivar_id` (body / query; 400 `cultivar_not_found` unless it's one of the user's
  cultivars of the plant). `GET /api/plants/:id/photos` returns the plant's and its
  cultivars' photos, each with `cultivar_id`: the plant's own first, then each cultivar's
  together, each starting with its main photo. `PUT /api/photos/:id/main` makes a photo the
  main one of its plant or of its cultivar; deleting a main photo passes it on within the
  same. `GET /api/photos/main` stays one photo per plant (the catalog's and the garden's
  thumbnail): the plant's main photo, or if only its cultivars have photos, the newest of
  their main photos. New `GET /api/photos/main/cultivars`: each cultivar's main photo.
- **Tasks**: each place in `GET /api/tasks` gets `cultivar: {id, name} | null`.
- **Copying** (`POST /api/plants/:id/copy`): copying a built-in plant moves the user's
  cultivars of it to the copy in the same transaction (one update; their plantings and
  photos follow by the cascading keys), then `syncPlantTasks` runs for both plants, since
  the moved plantings now get their tasks from the copy. The built-in plant's upcoming
  tasks let go of them (events queued; tasks left without plantings deleted); overdue
  unfinished tasks keep them, so nothing still to do is lost. Copying your own plant
  moves nothing. The plant page's read-only note says that copying takes your cultivars.
- **Making a plant a cultivar**: `POST /api/plants/:id/make-cultivar {plant_id, name}`.
  Plant A (one of the user's own) becomes a cultivar of plant B (built-in or own); in one
  transaction:
  1. create the cultivar under B, with A's notes and source link;
  2. move A's plantings (active and removed) and photos to B, with that cultivar; A's
     main photo becomes the cultivar's;
  3. A's upcoming unfinished tasks: queue their events, then delete them; completed tasks
     move to B, and where B already has a task of the same type on that day, A's links
     join it and A's task goes;
  4. delete A with its care rules (B's rules apply now); `syncPlantTasks` for B.

  Refused: A built-in (403 `read_only`), A = B (400), the name taken (409
  `cultivar_exists`). The web app's confirmation names what is dropped: A's care rules
  and its sun, watering, type and seasons.

**Google Calendar**, in the same transaction as the change (CLAUDE.md): renaming a
cultivar queues the upcoming tasks of its plantings, changing a planting's cultivar queues
that planting's upcoming tasks, deleting a cultivar queues the upcoming tasks of its past
plantings (done ahead of time), and copying and making a cultivar queue every task they
move or delete. The event's places name the cultivar
("Bylinky: řádek 1, sloupec 2 (Hidcote)", in `calendar/events.ts`).

## Web app

- **Plant page**: a "Kultivary" card under the plant's facts: each cultivar with its main
  photo as a thumbnail, its notes and link, edit and delete; "+ Přidat kultivar" opens a
  dialog (name, notes, source link). A cultivar opens in a dialog or an expanding row with
  its photos (`PlantPhotos` with a `cultivarId`), its edit form and the beds it is in. The
  plant's own photo card keeps only the plant's photos.
- **"Udělat z rostliny kultivar…"** on your own plant's page: pick the plant it is a
  cultivar of and its cultivar name (suggested from the part in quotes of its Latin name,
  else its name), confirm with what will be dropped, then go to that plant's page.
- **Garden**: planting a cell asks for the cultivar after the plant, when the plant has
  any (optional, "—" first); a planted cell can change its cultivar. The cell shows the
  cultivar's main photo if it has one, else the plant's, and the cultivar's name in its
  label.
- **Catalog**: a row shows how many cultivars you have ("3 kultivary", ICU plural); the
  search also matches cultivar names, finding their plant.
- **Tasks**: `TaskText` names the cultivar after each place.
- **Plant lookup**: when a result is a cultivar of a plant already in the catalog (the
  query named a cultivar, or the article is about one; same species by Latin name, yours
  before a built-in one, never a plant that is itself a cultivar), the result offers
  "Přidat jako kultivar: {plant}" under its link. It opens the cultivar dialog
  (`CultivarDialog`, shared with the plant page) with the cultivar's name; saving opens the
  plant's page. Changed from the first plan: the article's intro (credited), link and
  picture come along only when the article is about the cultivar itself (rank
  `cultivar`); an article about the species would only repeat what the plant says.
- Texts in `en.json` and `cs.json`; dialogs, confirmations and waiting as in DESIGN.md.

## Phases

Each ends with green tests, a clean build, the UI checked at 1280 and 390 px, and a commit.

1. **Schema and cultivars API (done)**: migration `0005_cultivars.sql`, `src/cultivars`
   and `packages/shared/src/cultivars.ts`; `test/cultivars.test.ts` covers the endpoints,
   another user (can't see, change or delete your cultivars, also of a built-in plant),
   and the database keys (a planting's or photo's cultivar must be its plant's; moving a
   cultivar moves its plantings and photos; one main photo per plant and per cultivar).
   The tests set a planting's or photo's cultivar in the database: the endpoints for that
   come in phases 2 and 3, with the tests that another user can't plant or photograph with
   your cultivars.
2. **Plantings and tasks (done)**: `cultivar_id` on plantings (`POST
/api/beds/:id/plantings`, `PATCH /api/plantings/:id`), the cultivar in task places and
   calendar events, with the queueing (`ofPlanting`, `ofCultivar` in `calendar/outbox.ts`).
   Tests in `cultivars.test.ts` (another user can't plant with your cultivars or change your
   plantings), `calendar.test.ts` and `calendar-events.test.ts`.
3. **Photos (done)**: photos per cultivar, the two kinds of main photo, thumbnails, tests
   in `cultivars.test.ts` (another user can't photograph with your cultivars). The plant
   page's photo card keeps to the plant's own photos (`photosApi.list`).
4. **Web app (done)**: `PlantCultivars.vue` on the plant page (rows that open to the
   cultivar's photos and beds; add and edit in a dialog; delete unless in a bed),
   `PlantPhotos` with `cultivarId` (no Wikipedia tab: it shows the species), the garden's
   cultivar pickers (planting, and a planted cell) and cells (the cultivar's photo, its name
   on a line of its own), the catalog's count and search, `TaskText`. DESIGN.md has the
   open-row pattern and how a cultivar's name is written.
5. **Copying a plant (done)** moves your cultivars of it to the copy; tests in
   `cultivars.test.ts` (what moves and what stays, the tasks of both plants, the calendar
   queue, another user's cultivars).
6. **Plant lookup (done)**: "add as a cultivar of…" (`cultivarTarget` in `cultivars.ts`,
   `CultivarDialog.vue`), with tests in `catalog-logic.test.ts` and `catalog.test.ts`.
7. **"Make this a cultivar of…"** (API and web), optional: only once a cultivar has been
   added as a plant of its own.

On the real data, nothing needs converting: your plantings get their cultivars as you pick
them in the garden (phase 4).

## Not now

- Care that differs per cultivar (its own sun, rules or seasons): a cultivar that needs it
  should stay a plant of its own.
- Cultivars as their own pages in the catalog (they're found through their plant).
- Perenual care data for a cultivar (it only fills in plants).
