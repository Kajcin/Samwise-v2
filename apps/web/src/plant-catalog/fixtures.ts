// Test data for the catalog's tests.
import type { Plant } from '@samwise/shared';

export function plant(overrides: Partial<Plant>): Plant {
  return {
    id: 'x',
    user_id: null,
    name: 'X',
    name_cs: null,
    species: null,
    sun_requirements: 'full_sun',
    watering_frequency_days: 2,
    notes: null,
    notes_cs: null,
    source_url: null,
    life_cycle: null,
    growth_form: null,
    uses: [],
    flowering_months: [],
    harvest_months: [],
    ...overrides,
  };
}
