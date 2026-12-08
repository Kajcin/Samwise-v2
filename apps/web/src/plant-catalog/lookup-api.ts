import type {
  PlantCandidate,
  PlantCare,
  PlantCareResponse,
  PlantLookupResponse,
} from '@samwise/shared';
import { api, ApiError, query } from '../core/api';
import type { Lang } from '../i18n';

export type { PlantCandidate, PlantCare, PlantCareResponse };

/**
 * Why a lookup failed: the server didn't answer (unreachable), Wikipedia or Perenual didn't
 * (lookup_failed), or Perenual's requests for the day are used up (lookup_limit).
 */
export class LookupError extends Error {
  override name = 'LookupError';
  constructor(readonly code: string) {
    super(`Plant lookup failed: ${code}`);
  }
}

/**
 * Plants on Wikipedia for a search, best first (the API caches searches for 30 days), and
 * whether Perenual's care data can be asked for (the server has a key).
 */
export async function lookupPlants(
  search: string,
  language: Lang,
): Promise<{ candidates: PlantCandidate[]; careAvailable: boolean }> {
  try {
    const result = await api.get<PlantLookupResponse>(
      `/api/plant-lookup${query({ query: search, language })}`,
    );
    return { candidates: result.candidates, careAvailable: result.care_available };
  } catch (e) {
    throw new LookupError(e instanceof ApiError ? e.code : 'unreachable');
  }
}

/**
 * Care data from Perenual for a lookup result's Latin name (the API caches it for 30 days).
 * `available` is false when the server has no Perenual key.
 */
export async function lookupCare(latinName: string): Promise<PlantCareResponse> {
  try {
    return await api.get<PlantCareResponse>(
      `/api/plant-lookup/care${query({ latin_name: latinName })}`,
    );
  } catch (e) {
    throw new LookupError(e instanceof ApiError ? e.code : 'unreachable');
  }
}
