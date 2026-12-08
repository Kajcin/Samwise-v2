import type { ColumnType, Generated, JSONColumnType } from 'kysely';

// Kysely's view of the database, matching migrations/*.sql. Update it together with
// every migration that changes a table.
//
// Conventions: `date` columns are 'YYYY-MM-DD' strings (see the type parser in index.ts);
// `timestamptz` columns read as Date and accept a Date or an ISO string; jsonb columns
// must be written as JSON.stringify(...) text, since node-postgres would send a JS array
// as a Postgres array.

type Timestamp = ColumnType<Date, Date | string, Date | string>;

/** A jsonb column with a default: optional on insert. (`Generated<JSONColumnType<T>>` breaks.) */
type JsonWithDefault<T> = ColumnType<T, string | undefined, string>;

/** A timestamptz column with a default (now()): optional on insert. */
type TimestampWithDefault = ColumnType<Date, Date | string | undefined, Date | string>;

export type Month = number; // 1-12

export type TaskType =
  | 'seed_start'
  | 'transplant'
  | 'prune'
  | 'fertilize'
  | 'harvest'
  | 'divide'
  | 'mulch'
  | 'winter_protection'
  | 'cut_back'
  | 'deadhead';

export interface UsersTable {
  id: Generated<string>;
  email: string;
  google_sub: string | null;
  password_hash: string | null;
  created_at: TimestampWithDefault;
}

export interface SessionsTable {
  /** Hex SHA-256 of the session cookie's token. */
  id: string;
  user_id: string;
  created_at: TimestampWithDefault;
  expires_at: Timestamp;
}

export interface PlantsCatalogTable {
  id: Generated<string>;
  /** Null for the built-in plants. */
  user_id: string | null;
  name: string;
  name_cs: string | null;
  species: string | null;
  sun_requirements: 'full_sun' | 'partial_shade' | 'full_shade' | null;
  watering_frequency_days: number | null;
  notes: string | null;
  notes_cs: string | null;
  source_url: string | null;
  life_cycle: 'annual' | 'biennial' | 'perennial' | 'bulb' | null;
  growth_form: 'herbaceous' | 'subshrub' | 'shrub' | 'tree' | 'climber' | null;
  uses: Generated<('vegetable' | 'fruit' | 'herb' | 'ornamental')[]>;
  flowering_months: Generated<Month[]>;
  harvest_months: Generated<Month[]>;
}

export interface CareRulesTable {
  id: Generated<string>;
  plant_id: string;
  task_type: TaskType;
  timing_type: 'offset_from_planting' | 'recurring' | 'yearly';
  offset_days: number | null;
  recurrence_days: number | null;
  notes: string | null;
  notes_cs: string | null;
  month: Month | null;
  month_part: 'early' | 'late' | null;
  months: Generated<Month[]>;
  season: 'harvest' | 'flowering' | null;
}

export interface BedsTable {
  id: Generated<string>;
  user_id: string;
  name: string;
  rows: number;
  cols: number;
  /** Positions in the rows x cols box that aren't part of the bed, as [row, col]. */
  gaps: JsonWithDefault<[number, number][]>;
}

export interface PlantingsTable {
  id: Generated<string>;
  user_id: string;
  bed_id: string;
  cell_row: number;
  cell_col: number;
  plant_id: string;
  planted_date: string;
  status: Generated<'active' | 'removed'>;
  /** One of its plant's cultivars (plant_cultivars), or null. */
  cultivar_id: Generated<string | null>;
}

export interface PlantCultivarsTable {
  id: Generated<string>;
  /** The owner, also of a cultivar of a built-in plant. */
  user_id: string;
  plant_id: string;
  name: string;
  notes: string | null;
  source_url: string | null;
  created_at: TimestampWithDefault;
}

export interface TasksTable {
  id: Generated<string>;
  user_id: string;
  plant_id: string | null;
  task_type: TaskType;
  due_date: string;
  due_until: string | null;
  completed_at: Timestamp | null;
  google_calendar_event_id: string | null;
}

export interface TaskPlantingsTable {
  task_id: string;
  planting_id: string;
}

/** The credit of a Wikimedia Commons picture. */
export interface PhotoAttribution {
  author: string | null;
  license: string;
  licenseUrl: string | null;
  /** The picture's page on Wikimedia Commons. */
  sourceUrl: string;
}

export interface PlantPhotosTable {
  id: Generated<string>;
  user_id: string;
  plant_id: string;
  kind: 'upload' | 'link' | 'wikimedia';
  storage_path: string | null;
  url: string | null;
  attribution: JSONColumnType<PhotoAttribution> | null;
  is_main: Generated<boolean>;
  /** A photo of one of the plant's cultivars; null for the plant's own photos. */
  cultivar_id: Generated<string | null>;
  created_at: TimestampWithDefault;
}

export interface UserPreferencesTable {
  user_id: string;
  language: Generated<'en' | 'cs'>;
}

export interface CalendarCredentialsTable {
  user_id: string;
  refresh_token: string | null;
  access_token: string | null;
  expires_at: Timestamp | null;
  calendar_id: string;
  disconnected_reason: 'revoked' | 'calendar_deleted' | null;
}

/** Tasks whose Google Calendar event must catch up with them (migration 0004). */
export interface CalendarOutboxTable {
  task_id: string;
  user_id: string;
  /** The task's event id when it was queued. */
  event_id: string | null;
  /** bigint: node-postgres reads it as a string. */
  revision: ColumnType<string, string | undefined, string>;
  attempts: Generated<number>;
  next_attempt_at: TimestampWithDefault;
  last_error: string | null;
}

export interface PlantLookupCacheTable {
  key: string;
  /**
   * A Wikipedia search's candidate plants (`PlantCandidate[]` in lookup/plants.ts), or, under
   * a `perenual-…` key, a plant's care data (`PlantCare`, or null when Perenual hasn't it).
   */
  candidates: JSONColumnType<object | null>;
  created_at: TimestampWithDefault;
}

export interface Database {
  users: UsersTable;
  sessions: SessionsTable;
  plants_catalog: PlantsCatalogTable;
  plant_cultivars: PlantCultivarsTable;
  care_rules: CareRulesTable;
  beds: BedsTable;
  plantings: PlantingsTable;
  tasks: TasksTable;
  task_plantings: TaskPlantingsTable;
  plant_photos: PlantPhotosTable;
  user_preferences: UserPreferencesTable;
  calendar_credentials: CalendarCredentialsTable;
  calendar_outbox: CalendarOutboxTable;
  plant_lookup_cache: PlantLookupCacheTable;
}
