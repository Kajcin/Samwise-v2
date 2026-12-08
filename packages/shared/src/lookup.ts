import { z } from 'zod';
import { GROWTH_FORMS, LIFE_CYCLES, PLANT_USES, SUN_REQUIREMENTS } from './catalog.js';
import { LANGUAGES } from './preferences.js';
import { photoCredit } from './photos.js';

export const MAX_LOOKUP_QUERY_LENGTH = 100;

export const plantLookupQuery = z.object({
  query: z.string().trim().min(1).max(MAX_LOOKUP_QUERY_LENGTH),
  /** Which Wikipedia to search first (then the other one). */
  language: z.enum(LANGUAGES),
});

export const PLANT_RANKS = [
  'family',
  'genus',
  'species',
  'hybrid',
  'subspecies',
  'variety',
  'cultivar',
] as const;

/** A plant found on Wikipedia / Wikidata, to pre-fill the "Add a custom plant" form. */
export const plantCandidate = z.object({
  wikidata_id: z.string(),
  /** Suggested name: the article's, or the query's words when it asked for a cultivar. */
  name: z.string(),
  /** "Nepeta racemosa", or "Nepeta racemosa 'Walker's Low'" for a cultivar. */
  latin_name: z.string(),
  rank: z.enum(PLANT_RANKS).nullable(),
  /** Words of the query the found plant doesn't account for, as a cultivar name. */
  cultivar: z.string().nullable(),
  /** The article this came from: its first sentences and its link. */
  article_title: z.string(),
  description: z.string(),
  url: z.string(),
  /** Which Wikipedia: its texts are in this language. */
  language: z.enum(LANGUAGES),
  /**
   * The article's free main picture with its credit (the same shape a Wikimedia photo is
   * added with); null if none or its licence is unknown.
   */
  image: photoCredit.extend({ url: z.string() }).nullable(),
});
export type PlantCandidate = z.infer<typeof plantCandidate>;

export const plantLookupResponse = z.object({
  /** At most five, best first. */
  candidates: z.array(plantCandidate),
  /** Served from the lookup cache (searches are kept for 30 days). */
  cached: z.boolean(),
  /**
   * Whether care data can be asked for (GET /api/plant-lookup/care): the server has a
   * Perenual key. Nothing is asked until the user chooses to.
   */
  care_available: z.boolean(),
});
export type PlantLookupResponse = z.infer<typeof plantLookupResponse>;

export const MAX_CARE_LOOKUP_NAME_LENGTH = 200;

export const plantCareQuery = z.object({
  /** The Latin name of a lookup result: "Nepeta racemosa", "Nepeta racemosa 'Walker's Low'". */
  latin_name: z.string().trim().min(1).max(MAX_CARE_LOOKUP_NAME_LENGTH),
});

/**
 * Care data from Perenual (perenual.com), already in Samwise's terms, to pre-fill the
 * "Add a custom plant" form. Months come from seasons ("Spring"), so they're approximate.
 */
export const plantCare = z.object({
  perenual_id: z.number().int(),
  /** The species (or cultivar) Perenual describes, as it writes it. */
  scientific_name: z.string(),
  /** Whether it's that cultivar ("Walker's Low") or only its species. */
  matched_cultivar: z.boolean(),
  sun_requirements: z.enum(SUN_REQUIREMENTS).nullable(),
  watering_frequency_days: z.number().int().min(1).max(365).nullable(),
  life_cycle: z.enum(LIFE_CYCLES).nullable(),
  growth_form: z.enum(GROWTH_FORMS).nullable(),
  uses: z.array(z.enum(PLANT_USES)),
  flowering_months: z.array(z.number().int().min(1).max(12)),
  harvest_months: z.array(z.number().int().min(1).max(12)),
});
export type PlantCare = z.infer<typeof plantCare>;

export const plantCareResponse = z.object({
  /** False when the server has no Perenual key: nothing was asked. */
  available: z.boolean(),
  /** Null when Perenual doesn't know the plant, or (free plan) doesn't share its data. */
  care: plantCare.nullable(),
  /** Served from the lookup cache (kept for 30 days). */
  cached: z.boolean(),
});
export type PlantCareResponse = z.infer<typeof plantCareResponse>;
