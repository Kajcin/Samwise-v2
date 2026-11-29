import { z } from 'zod';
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
});
export type PlantLookupResponse = z.infer<typeof plantLookupResponse>;
