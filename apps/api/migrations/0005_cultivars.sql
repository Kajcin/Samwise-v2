-- Cultivars of a plant ("Hidcote" lavender): a name, notes, a source link and photos, and
-- which cultivar grows in a bed cell. Everything that decides care stays on the plant, so
-- tasks stay one per plant (docs/CULTIVARS-PLAN.md).
--
-- A cultivar is its owner's, also when its plant is a built-in one.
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
create index plant_cultivars_by_plant on plant_cultivars (plant_id);

-- A planting's or photo's cultivar must be one of its plant's (the composite keys).
-- Moving a cultivar to another plant moves its plantings and photos (on update cascade).
-- Deleting a cultivar keeps its past plantings, without a cultivar, and takes its photos.
alter table plantings add column cultivar_id uuid;
alter table plantings add constraint plantings_cultivar
  foreign key (cultivar_id, plant_id) references plant_cultivars (id, plant_id)
  on update cascade on delete set null (cultivar_id);
create index plantings_by_cultivar on plantings (cultivar_id) where cultivar_id is not null;

alter table plant_photos add column cultivar_id uuid;
alter table plant_photos add constraint plant_photos_cultivar
  foreign key (cultivar_id, plant_id) references plant_cultivars (id, plant_id)
  on update cascade on delete cascade;
create index plant_photos_by_cultivar on plant_photos (cultivar_id) where cultivar_id is not null;

-- One main photo per plant among the plant's own photos, and one per cultivar.
drop index plant_photos_one_main;
create unique index plant_photos_one_main on plant_photos (user_id, plant_id)
  where is_main and cultivar_id is null;
create unique index plant_photos_one_cultivar_main on plant_photos (user_id, cultivar_id)
  where is_main and cultivar_id is not null;
