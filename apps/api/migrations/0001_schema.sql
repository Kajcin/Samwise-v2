-- The Samwise schema as it stood after the old app's 23 Supabase migrations
-- (../Samwise/supabase/migrations), rewritten as one migration.
--
-- Table, column and constraint names are kept, so the data import and the ported tests
-- map one to one. What changed:
--   * `users` replaces Supabase's auth.users; every user_id references it.
--   * No RLS policies, triggers or PL/pgSQL functions: the API scopes every query to the
--     signed-in user and runs the business logic (see docs/MIGRATION-PLAN.md, phase 3).
--   * Indexes on the foreign keys the API filters by, which RLS used to hide.

-- Accounts. Google sign-in identifies a user by `google_sub`; `password_hash` (bcrypt) is
-- only for the local development login. Ids of imported accounts are kept.
create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  google_sub text unique,
  password_hash text,
  created_at timestamptz not null default now(),
  constraint users_email_not_blank check (btrim(email) <> '')
);

create unique index users_email_unique on users (lower(email));

-- Plants: built-in ones have user_id null and are read-only for users; custom plants
-- belong to one user.
create table plants_catalog (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id),
  name text not null,
  name_cs text,
  species text,
  sun_requirements text,
  watering_frequency_days integer,
  notes text,
  notes_cs text,
  source_url text,
  life_cycle text,
  growth_form text,
  uses text[] not null default '{}',
  flowering_months smallint[] not null default '{}',
  harvest_months smallint[] not null default '{}',
  constraint plants_catalog_sun_requirements_check
    check (sun_requirements in ('full_sun', 'partial_shade', 'full_shade')),
  constraint plants_catalog_watering_days check (watering_frequency_days between 1 and 365),
  constraint plants_catalog_source_url_http check (source_url ~* '^https?://\S+$'),
  constraint plants_catalog_life_cycle
    check (life_cycle in ('annual', 'biennial', 'perennial', 'bulb')),
  constraint plants_catalog_growth_form
    check (growth_form in ('herbaceous', 'subshrub', 'shrub', 'tree', 'climber')),
  -- Shrubs and trees have no life cycle.
  constraint plants_catalog_woody_no_life_cycle
    check (growth_form is null or growth_form not in ('shrub', 'tree') or life_cycle is null),
  constraint plants_catalog_uses
    check (uses <@ array['vegetable', 'fruit', 'herb', 'ornamental']),
  constraint plants_catalog_flowering_months
    check (flowering_months <@ '{1,2,3,4,5,6,7,8,9,10,11,12}'::smallint[]),
  constraint plants_catalog_harvest_months
    check (harvest_months <@ '{1,2,3,4,5,6,7,8,9,10,11,12}'::smallint[])
);

create index plants_catalog_by_user on plants_catalog (user_id);

-- How a plant is cared for. Timing types:
--   offset_from_planting: once, offset_days after planting
--   recurring: every recurrence_days, optionally only in some months or in the plant's
--              harvest or flowering season
--   yearly: every year in `month`, optionally only its early (1st-15th) or late half
create table care_rules (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references plants_catalog(id) on delete cascade,
  task_type text not null,
  timing_type text not null,
  offset_days integer,
  recurrence_days integer,
  notes text,
  notes_cs text,
  month integer,
  month_part text,
  months smallint[] not null default '{}',
  season text,
  constraint care_rules_task_type_check check (task_type in (
    'seed_start', 'transplant', 'prune', 'fertilize', 'harvest',
    'divide', 'mulch', 'winter_protection', 'cut_back', 'deadhead')),
  constraint care_rules_timing_type_check
    check (timing_type in ('offset_from_planting', 'recurring', 'yearly')),
  constraint offset_has_days
    check (timing_type <> 'offset_from_planting' or offset_days is not null),
  constraint recurring_has_days check (timing_type <> 'recurring' or recurrence_days is not null),
  constraint yearly_has_month check (timing_type <> 'yearly' or month is not null),
  constraint care_rules_month_range check (month between 1 and 12),
  constraint care_rules_month_part check (month_part in ('early', 'late')),
  constraint month_part_only_yearly check (month_part is null or timing_type = 'yearly'),
  constraint care_rules_months check (months <@ '{1,2,3,4,5,6,7,8,9,10,11,12}'::smallint[]),
  constraint care_rules_season check (season in ('harvest', 'flowering')),
  constraint care_rules_months_or_season check (season is null or months = '{}'),
  constraint care_rules_months_only_recurring
    check (timing_type = 'recurring' or (months = '{}' and season is null))
);

create index care_rules_by_plant on care_rules (plant_id);

-- Garden beds: a rows x cols box. `gaps` lists the positions in the box that aren't part
-- of the bed, as [[row, col], ...], for beds that aren't rectangles.
create table beds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  name text not null,
  rows integer not null,
  cols integer not null,
  gaps jsonb not null default '[]',
  constraint beds_name_not_blank check (btrim(name) <> ''),
  constraint beds_rows_check check (rows > 0),
  constraint beds_cols_check check (cols > 0),
  constraint beds_gaps_array check (jsonb_typeof(gaps) = 'array')
);

create index beds_by_user on beds (user_id);

-- A plant in a bed cell. Removing it keeps the row (status 'removed') for its history.
create table plantings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  bed_id uuid not null references beds(id) on delete cascade,
  cell_row integer not null,
  cell_col integer not null,
  plant_id uuid not null references plants_catalog(id),
  planted_date date not null,
  status text not null default 'active',
  constraint plantings_status_check check (status in ('active', 'removed'))
);

create unique index plantings_one_active_per_cell
  on plantings (bed_id, cell_row, cell_col)
  where status = 'active';
create index plantings_by_user on plantings (user_id);
create index plantings_by_plant on plantings (plant_id);

-- Care tasks: one per user, plant, task type and day (or, with due_until, a period such
-- as a month), not one per planting. task_plantings lists the plantings a task covers.
create table tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  plant_id uuid references plants_catalog(id) on delete cascade,
  task_type text not null,
  due_date date not null,
  due_until date,
  completed_at timestamptz,
  google_calendar_event_id text,
  constraint tasks_task_type_check check (task_type in (
    'seed_start', 'transplant', 'prune', 'fertilize', 'harvest',
    'divide', 'mulch', 'winter_protection', 'cut_back', 'deadhead')),
  constraint tasks_due_period check (due_until is null or due_until >= due_date)
);

create unique index tasks_one_per_plant_day
  on tasks (user_id, plant_id, task_type, due_date)
  where plant_id is not null;
create index tasks_by_user_due on tasks (user_id, due_date);

create table task_plantings (
  task_id uuid not null references tasks(id) on delete cascade,
  planting_id uuid not null references plantings(id) on delete cascade,
  primary key (task_id, planting_id)
);

create index task_plantings_planting_id on task_plantings (planting_id);

-- Plant photos, each user's own (also on built-in plants). Uploads are files under
-- `<user_id>/` in the photo storage; links and Wikimedia pictures are only URLs.
create table plant_photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  plant_id uuid not null references plants_catalog(id) on delete cascade,
  kind text not null,
  storage_path text,
  url text,
  attribution jsonb,
  is_main boolean not null default false,
  created_at timestamptz not null default now(),
  constraint plant_photos_kind_check check (kind in ('upload', 'link', 'wikimedia')),
  constraint plant_photos_source check (case kind
    when 'upload' then storage_path is not null and url is null
    else url is not null and storage_path is null
  end),
  constraint plant_photos_upload_in_own_folder
    check (storage_path is null or storage_path like user_id::text || '/%'),
  constraint plant_photos_url_http check (url ~* '^https?://\S+$')
);

create index plant_photos_by_plant on plant_photos (user_id, plant_id, created_at);
create unique index plant_photos_one_main on plant_photos (user_id, plant_id) where is_main;

create table user_preferences (
  user_id uuid primary key references users(id) on delete cascade,
  language text not null default 'en',
  constraint user_preferences_language_check check (language in ('en', 'cs'))
);

-- The Google Calendar connection. Only the API reads it; never send it to the browser.
create table calendar_credentials (
  user_id uuid primary key references users(id),
  refresh_token text,
  access_token text,
  expires_at timestamptz,
  calendar_id text not null,
  disconnected_reason text,
  constraint calendar_credentials_disconnected_reason_check
    check (disconnected_reason in ('revoked', 'calendar_deleted')),
  constraint calendar_credentials_refresh_token_unless_revoked
    check (refresh_token is not null or disconnected_reason = 'revoked')
);

-- Results of the web plant lookup, by normalized query.
create table plant_lookup_cache (
  key text primary key,
  candidates jsonb not null,
  created_at timestamptz not null default now()
);
