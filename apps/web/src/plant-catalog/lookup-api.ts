import type { PlantCandidate, PlantLookupResponse } from '@samwise/shared';
import { api, ApiError, query } from '../core/api';
import type { Lang } from '../i18n';

export type { PlantCandidate };

/** Why a lookup failed: the server didn't answer (unreachable), or Wikipedia didn't (lookup_failed). */
export class LookupError extends Error {
  override name = 'LookupError';
  constructor(readonly code: string) {
    super(`Plant lookup failed: ${code}`);
  }
}

/** Plants on Wikipedia for a search, best first (the API caches searches for 30 days). */
export async function lookupPlants(search: string, language: Lang): Promise<PlantCandidate[]> {
  try {
    const result = await api.get<PlantLookupResponse>(
      `/api/plant-lookup${query({ query: search, language })}`,
    );
    return result.candidates;
  } catch (e) {
    throw new LookupError(e instanceof ApiError ? e.code : 'unreachable');
  }
}
