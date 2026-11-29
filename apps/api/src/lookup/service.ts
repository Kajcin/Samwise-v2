// The plant lookup with its shared result cache. Port of the old Edge Function
// plant-lookup/index.ts.
import type { PlantCandidate as ApiCandidate, PlantLookupResponse } from '@samwise/shared';
import type { Db } from '../db/index.js';
import { DomainError } from '../errors.js';
import {
  cacheKey,
  lookupPlant,
  type Language,
  type LookupDeps,
  type PlantCandidate,
} from './plants.js';
import { getEntities, getImageCredits, searchWikipedia } from './wikimedia.js';

/** Cached results are used for this long (plant data rarely changes). */
export const CACHE_DAYS = 30;

/** Wikipedia and Wikidata through their public APIs. */
export function wikimediaLookup(userAgent: string): LookupDeps {
  return {
    searchWikipedia: (lang, q) => searchWikipedia(lang, q, userAgent),
    getEntities: (ids) => getEntities(ids, userAgent),
    getImageCredits: (files) => getImageCredits(files, userAgent),
  };
}

/**
 * Plants on Wikipedia / Wikidata matching a search, from the cache if someone searched the
 * same within 30 days. The cache is shared: it holds nothing about who searched.
 */
export async function lookupPlants(
  db: Db,
  deps: LookupDeps,
  query: string,
  language: Language,
  now: Date,
  log?: { warn: (obj: object, msg: string) => void },
): Promise<PlantLookupResponse> {
  const key = cacheKey(query, language);
  const since = new Date(now.getTime() - CACHE_DAYS * 24 * 3600 * 1000);
  const cached = await db
    .selectFrom('plant_lookup_cache')
    .select('candidates')
    .where('key', '=', key)
    .where('created_at', '>=', since)
    .executeTakeFirst();
  if (cached) {
    return { candidates: (cached.candidates as PlantCandidate[]).map(toApi), cached: true };
  }

  let candidates: PlantCandidate[];
  try {
    candidates = await lookupPlant(deps, query, language);
  } catch (err) {
    log?.warn({ err }, 'plant lookup failed');
    throw new DomainError(502, 'lookup_failed');
  }
  await db
    .insertInto('plant_lookup_cache')
    .values({ key, candidates: JSON.stringify(candidates), created_at: now })
    .onConflict((oc) =>
      oc.column('key').doUpdateSet({ candidates: JSON.stringify(candidates), created_at: now }),
    )
    .execute();
  return { candidates: candidates.map(toApi), cached: false };
}

/** The cache keeps the lookup's own shape (as the old one did); the API speaks snake_case. */
function toApi(c: PlantCandidate): ApiCandidate {
  return {
    wikidata_id: c.wikidataId,
    name: c.name,
    latin_name: c.latinName,
    rank: c.rank,
    cultivar: c.cultivar,
    article_title: c.articleTitle,
    description: c.description,
    url: c.url,
    language: c.language,
    image: c.image,
  };
}
