import { z } from 'zod';

export const LIFE_CYCLES = ['annual', 'biennial', 'perennial', 'bulb'] as const;
export const GROWTH_FORMS = ['herbaceous', 'subshrub', 'shrub', 'tree', 'climber'] as const;
export const PLANT_USES = ['vegetable', 'fruit', 'herb', 'ornamental'] as const;
export const SUN_REQUIREMENTS = ['full_sun', 'partial_shade', 'full_shade'] as const;
export const TASK_TYPES = [
  'seed_start',
  'transplant',
  'prune',
  'fertilize',
  'harvest',
  'divide',
  'mulch',
  'winter_protection',
  'cut_back',
  'deadhead',
] as const;
export type TaskType = (typeof TASK_TYPES)[number];

const month = z.number().int().min(1).max(12);
/** A set of months 1-12; stored sorted without repeats. */
const months = z.array(month).transform((list) => [...new Set(list)].sort((a, b) => a - b));
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => v || null);

export const plant = z.object({
  id: z.guid(),
  /** Null for a built-in plant (read-only); otherwise the owner's id. */
  user_id: z.guid().nullable(),
  name: z.string(),
  /** Czech name and notes: built-in plants only. */
  name_cs: z.string().nullable(),
  species: z.string().nullable(),
  sun_requirements: z.enum(SUN_REQUIREMENTS).nullable(),
  watering_frequency_days: z.number().int().nullable(),
  notes: z.string().nullable(),
  notes_cs: z.string().nullable(),
  /** A page describing the plant (e.g. a nursery's); Samwise only links to it. */
  source_url: z.string().nullable(),
  life_cycle: z.enum(LIFE_CYCLES).nullable(),
  growth_form: z.enum(GROWTH_FORMS).nullable(),
  uses: z.array(z.enum(PLANT_USES)),
  flowering_months: z.array(z.number().int()),
  harvest_months: z.array(z.number().int()),
});
export type Plant = z.infer<typeof plant>;

/** The fields of your own plant: what you set when adding it and can edit later. */
const plantFieldShape = {
  name: z.string().trim().min(1).max(200),
  species: nullableText(200),
  sun_requirements: z.enum(SUN_REQUIREMENTS).nullable(),
  watering_frequency_days: z.number().int().min(1).max(365).nullable(),
  notes: nullableText(5000),
  source_url: z
    .string()
    .trim()
    .regex(/^https?:\/\/\S+$/i, 'must be an http(s) link')
    .max(2000)
    .nullable()
    .or(z.literal('').transform(() => null)),
  life_cycle: z.enum(LIFE_CYCLES).nullable(),
  growth_form: z.enum(GROWTH_FORMS).nullable(),
  uses: z.array(z.enum(PLANT_USES)).transform((list) => [...new Set(list)]),
  flowering_months: months,
  harvest_months: months,
};

/** Shrubs and trees have no life cycle. */
export function woodyWithLifeCycle(p: {
  growth_form?: string | null;
  life_cycle?: string | null;
}): boolean {
  return (p.growth_form === 'shrub' || p.growth_form === 'tree') && p.life_cycle != null;
}

export const plantFields = z
  .object({
    ...plantFieldShape,
    species: plantFieldShape.species.default(null),
    sun_requirements: plantFieldShape.sun_requirements.default(null),
    watering_frequency_days: plantFieldShape.watering_frequency_days.default(null),
    notes: plantFieldShape.notes.default(null),
    source_url: plantFieldShape.source_url.default(null),
    life_cycle: plantFieldShape.life_cycle.default(null),
    growth_form: plantFieldShape.growth_form.default(null),
    uses: plantFieldShape.uses.default([]),
    flowering_months: plantFieldShape.flowering_months.default([]),
    harvest_months: plantFieldShape.harvest_months.default([]),
  })
  .refine((p) => !woodyWithLifeCycle(p), {
    message: 'shrubs and trees have no life cycle',
    path: ['life_cycle'],
  });
export type PlantFields = z.infer<typeof plantFields>;

/** PATCH: any of the fields; the result must still be valid (checked against the plant). */
export const plantChanges = z.object(plantFieldShape).partial();
export type PlantChanges = z.infer<typeof plantChanges>;

export const copyPlantBody = z.object({
  /** Which language's name and notes the copy gets as its own (it has no translations). */
  lang: z.enum(['en', 'cs']).default('en'),
});

/** What deleting a plant would mean. */
export const plantDeletionCheck = z.object({
  /** The beds it's in now; while there are any, it can't be deleted. */
  active_beds: z.array(z.string()),
  /** Completed tasks of its past plantings, deleted with it. */
  completed_tasks: z.number().int(),
});
export type PlantDeletionCheck = z.infer<typeof plantDeletionCheck>;

// --- Care rules ---------------------------------------------------------------------------

export const careRule = z.object({
  id: z.guid(),
  plant_id: z.guid(),
  task_type: z.enum(TASK_TYPES),
  timing_type: z.enum(['offset_from_planting', 'recurring', 'yearly']),
  offset_days: z.number().int().nullable(),
  recurrence_days: z.number().int().nullable(),
  /** Yearly rules: the month 1-12, and optionally its early (1st-15th) or late half. */
  month: z.number().int().nullable(),
  month_part: z.enum(['early', 'late']).nullable(),
  /** Repeating rules: only in these months (empty: all year), or only in the plant's season. */
  months: z.array(z.number().int()),
  season: z.enum(['harvest', 'flowering']).nullable(),
  notes: z.string().nullable(),
  /** Czech notes: rules of built-in plants only. */
  notes_cs: z.string().nullable(),
});
export type CareRule = z.infer<typeof careRule>;

const ruleBase = { task_type: z.enum(TASK_TYPES), notes: nullableText(2000).default(null) };

/** A care rule as sent when adding or replacing one; the fields of other timings are null. */
export const careRuleFields = z
  .discriminatedUnion('timing_type', [
    z.object({
      ...ruleBase,
      timing_type: z.literal('offset_from_planting'),
      /** Days after planting (0: the planting day). */
      offset_days: z.number().int().min(0).max(3650),
    }),
    z.object({
      ...ruleBase,
      timing_type: z.literal('recurring'),
      recurrence_days: z.number().int().min(1).max(365),
      months: months.default([]),
      season: z.enum(['harvest', 'flowering']).nullable().default(null),
    }),
    z.object({
      ...ruleBase,
      timing_type: z.literal('yearly'),
      month,
      month_part: z.enum(['early', 'late']).nullable().default(null),
    }),
  ])
  .refine((r) => r.timing_type !== 'recurring' || r.season === null || r.months.length === 0, {
    message: 'a repeating rule keeps to some months or to a season, not both',
    path: ['season'],
  })
  .transform((r) => ({
    task_type: r.task_type,
    timing_type: r.timing_type,
    notes: r.notes,
    offset_days: r.timing_type === 'offset_from_planting' ? r.offset_days : null,
    recurrence_days: r.timing_type === 'recurring' ? r.recurrence_days : null,
    months: r.timing_type === 'recurring' ? r.months : [],
    season: r.timing_type === 'recurring' ? r.season : null,
    month: r.timing_type === 'yearly' ? r.month : null,
    month_part: r.timing_type === 'yearly' ? r.month_part : null,
  }));
export type CareRuleFields = z.infer<typeof careRuleFields>;

/**
 * Why a catalog change was refused.
 * - read_only: built-in plants and their care rules can't be changed
 * - plant_in_garden: a plant in a bed can't be deleted (`beds` lists them)
 */
export const catalogErrors = ['read_only', 'plant_in_garden'] as const;
