// Care data from Perenual (https://perenual.com/docs/api), for a plant the Wikipedia lookup
// found: sun, watering, plant type and seasons, mapped to Samwise's fields. The HTTP part is
// injected (PerenualDeps) so the matching and mapping can be unit-tested.
//
// Perenual's free plan: 100 requests a day, full data for species ids 1-3000 only (others
// answer "Upgrade Plans To Premium/Supreme…" in place of their data), personal use. It only
// knows English names, so the plant is looked up by its Latin name.
import type { PlantCare } from '@samwise/shared';

/** A species-list hit (only the fields used). */
export interface PerenualHit {
  id: number;
  common_name?: string | null;
  scientific_name?: string[] | null;
  cultivar?: string | null;
  variety?: string | null;
  subspecies?: string | null;
}

/** A species' details (only the fields used); any of them may be missing or a placeholder. */
export interface PerenualSpecies {
  id: number;
  scientific_name?: unknown;
  type?: unknown;
  cycle?: unknown;
  watering?: unknown;
  watering_general_benchmark?: unknown;
  sunlight?: unknown;
  flowers?: unknown;
  flowering_season?: unknown;
  harvest_season?: unknown;
  edible_fruit?: unknown;
  cuisine?: unknown;
}

export interface PerenualDeps {
  searchSpecies(query: string): Promise<PerenualHit[]>;
  getSpecies(id: number): Promise<PerenualSpecies>;
}

/** Perenual refused because the day's requests are used up (429). */
export class PerenualLimitError extends Error {
  override name = 'PerenualLimitError';
}

const BASE_URL = 'https://perenual.com/api/v2';

/** Perenual's public API. The key goes in the URL, so errors never include the URL. */
export function perenualClient(apiKey: string, fetchImpl: typeof fetch = fetch): PerenualDeps {
  async function getJson(path: string, params: Record<string, string> = {}): Promise<any> {
    const url = new URL(`${BASE_URL}${path}`);
    url.search = new URLSearchParams({ ...params, key: apiKey }).toString();
    const response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    if (response.status === 429) {
      await response.body?.cancel();
      throw new PerenualLimitError('perenual.com: daily request limit reached');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`perenual.com answered ${response.status}`);
    }
    return response.json();
  }
  return {
    async searchSpecies(query) {
      const body = await getJson('/species-list', { q: query });
      return Array.isArray(body?.data) ? body.data : [];
    },
    getSpecies: (id) => getJson(`/species/details/${id}`),
  };
}

/** Lowercase, no accents, quotes or hybrid signs, single spaces: "Nepeta ×faassenii" → "nepeta x faassenii". */
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/×/g, ' x ')
    .replace(/['‘’"“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "Nepeta racemosa 'Walker's Low'" → species "Nepeta racemosa", cultivar "Walker's Low". */
export function splitLatinName(latinName: string): { species: string; cultivar: string | null } {
  const match = /^(.*?)\s*['‘’](.+)['‘’]\s*$/.exec(latinName.trim());
  return match
    ? { species: match[1]!.trim(), cultivar: match[2]!.trim() }
    : { species: latinName.trim(), cultivar: null };
}

/** The names a hit goes by, cultivar included ("acer palmatum bloodgood"). */
function hitNames(hit: PerenualHit): string[] {
  const names = (hit.scientific_name ?? []).filter((n): n is string => typeof n === 'string');
  const withCultivar = hit.cultivar ? names.map((n) => `${n} ${hit.cultivar}`) : [];
  return [...names, ...withCultivar].map(normalizeName);
}

/** A hit for the species itself, not one of its cultivars, varieties or subspecies. */
function isPlainSpecies(hit: PerenualHit): boolean {
  return !hit.cultivar && !hit.variety && !hit.subspecies;
}

/**
 * The hit that is the plant: the cultivar if Perenual has it, else the species. Only
 * exact names count: a near miss would pre-fill another plant's care.
 */
export function bestHit(
  hits: PerenualHit[],
  latinName: string,
): { hit: PerenualHit; matchedCultivar: boolean } | null {
  const { species, cultivar } = splitLatinName(latinName);
  if (cultivar) {
    const full = normalizeName(`${species} ${cultivar}`);
    const hit = hits.find((h) => hitNames(h).includes(full));
    if (hit) return { hit, matchedCultivar: true };
  }
  const name = normalizeName(species);
  const exact = hits.filter((h) =>
    (h.scientific_name ?? []).some((n) => typeof n === 'string' && normalizeName(n) === name),
  );
  const hit = exact.find(isPlainSpecies) ?? exact[0];
  return hit ? { hit, matchedCultivar: false } : null;
}

/** A value Perenual really gave: not a free-plan placeholder ("Upgrade Plans To…") or "Coming Soon". */
function given(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return /upgrade plans|coming soon/i.test(value) ? undefined : value;
}

function text(value: unknown): string | null {
  const v = given(value);
  return typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : null;
}

function texts(value: unknown): string[] {
  const v = given(value);
  const list = Array.isArray(v) ? v : [v];
  return list.map(text).filter((s): s is string => !!s);
}

/** The first name as Perenual writes it (not lowercased). */
function firstName(value: unknown): string | null {
  const v = given(value);
  const list: unknown[] = Array.isArray(v) ? v : [v];
  const name = list.find((n) => typeof n === 'string' && given(n) !== undefined && n.trim());
  return typeof name === 'string' ? name.trim() : null;
}

/** True when the free plan hid the species' data: its basic facts are all placeholders. */
export function isPlaceholder(species: PerenualSpecies): boolean {
  return [species.cycle, species.watering, species.sunlight].every(
    (v) => typeof v === 'string' && /upgrade plans/i.test(v),
  );
}

/** The sunniest place it's happy in: ["full sun", "part shade"] → full sun. */
export function sunFrom(sunlight: unknown): PlantCare['sun_requirements'] {
  const values = texts(sunlight);
  if (values.some((v) => /full sun|^sun$|sun-part/.test(v))) return 'full_sun';
  if (values.some((v) => /part|filtered|partial|dappled/.test(v))) return 'partial_shade';
  if (values.some((v) => /shade/.test(v))) return 'full_shade';
  return null;
}

/** Perenual's watering categories, when it gives no number of days. */
const WATERING_DAYS: Record<string, number> = { frequent: 3, average: 7, minimum: 14 };

/**
 * Days between waterings: the lower end of Perenual's benchmark ({value: '"7-10"', unit:
 * 'days'} → 7), else from its category (Frequent, Average, Minimum; None → no watering).
 */
export function wateringDaysFrom(
  benchmark: unknown,
  watering: unknown,
): PlantCare['watering_frequency_days'] {
  const b = given(benchmark);
  if (b && typeof b === 'object') {
    const { value, unit } = b as { value?: unknown; unit?: unknown };
    const first = /\d+(\.\d+)?/.exec(String(given(value) ?? ''));
    if (first) {
      const perUnit = /week/i.test(String(unit ?? '')) ? 7 : 1;
      const days = Math.round(Number(first[0]) * perUnit);
      if (days >= 1 && days <= 365) return days;
    }
  }
  return WATERING_DAYS[text(watering) ?? ''] ?? null;
}

/** Seasons in the northern hemisphere, as in a Czech garden. */
const SEASONS: Record<string, number[]> = {
  spring: [3, 4, 5],
  summer: [6, 7, 8],
  autumn: [9, 10, 11],
  fall: [9, 10, 11],
  winter: [12, 1, 2],
};

/**
 * Months for Perenual's seasons, approximate: "Spring" → 3-5, "Late summer" → 7-8,
 * "Early spring" → 3-4, "Mid summer" → 7, "Spring, Fall" → 3-5 and 9-11.
 */
export function seasonMonths(season: unknown): number[] {
  const months = new Set<number>();
  for (const value of texts(season)) {
    for (const m of value.matchAll(/(early|mid|late)?[\s-]*(spring|summer|autumn|fall|winter)/g)) {
      const all = SEASONS[m[2]!]!;
      const part =
        m[1] === 'early'
          ? all.slice(0, 2)
          : m[1] === 'late'
            ? all.slice(1)
            : m[1] === 'mid'
              ? all.slice(1, 2)
              : all;
      part.forEach((month) => months.add(month));
    }
  }
  return [...months].sort((a, b) => a - b);
}

/** Perenual's type → growth form ("Herb", "Flower", "Vegetable"… are herbaceous). */
export function growthFormFrom(type: unknown): PlantCare['growth_form'] {
  const t = text(type);
  if (!t) return null;
  if (/subshrub|sub-shrub/.test(t)) return 'subshrub';
  if (/tree|conifer|palm/.test(t)) return 'tree';
  if (/shrub|bush/.test(t)) return 'shrub';
  if (/vine|climber|creeper/.test(t)) return 'climber';
  if (/herb|flower|vegetable|grass|fern|bulb|perennial|annual/.test(t)) return 'herbaceous';
  return null;
}

/** Perenual's cycle (and a "Bulb" type) → life cycle; shrubs and trees have none. */
export function lifeCycleFrom(
  cycle: unknown,
  type: unknown,
  growthForm: PlantCare['growth_form'],
): PlantCare['life_cycle'] {
  if (growthForm === 'shrub' || growthForm === 'tree') return null;
  if (/bulb/.test(text(type) ?? '')) return 'bulb';
  const c = text(cycle) ?? '';
  if (/perennial/.test(c)) return 'perennial';
  if (/bienn|biannual/.test(c)) return 'biennial';
  if (/annual/.test(c)) return 'annual';
  return null;
}

/** Only the uses Perenual states plainly: edible fruit, a vegetable, a culinary herb. */
export function usesFrom(species: PerenualSpecies): PlantCare['uses'] {
  const type = text(species.type) ?? '';
  const uses: PlantCare['uses'] = [];
  if (/vegetable/.test(type)) uses.push('vegetable');
  if (given(species.edible_fruit) === true) uses.push('fruit');
  if (/herb/.test(type) && given(species.cuisine) === true) uses.push('herb');
  return uses;
}

/** A species' details in Samwise's terms. */
export function toCare(
  species: PerenualSpecies,
  matchedCultivar: boolean,
  fallbackName: string,
): PlantCare {
  const growthForm = growthFormFrom(species.type);
  return {
    perenual_id: species.id,
    scientific_name: firstName(species.scientific_name) ?? fallbackName,
    matched_cultivar: matchedCultivar,
    sun_requirements: sunFrom(species.sunlight),
    watering_frequency_days: wateringDaysFrom(species.watering_general_benchmark, species.watering),
    life_cycle: lifeCycleFrom(species.cycle, species.type, growthForm),
    growth_form: growthForm,
    uses: usesFrom(species),
    flowering_months:
      given(species.flowers) === false ? [] : seasonMonths(species.flowering_season),
    harvest_months: seasonMonths(species.harvest_season),
  };
}

/**
 * Care data for a lookup result's Latin name, or null if Perenual doesn't have the plant
 * (or the free plan hides it). Two requests: the search, then the one species' details.
 */
export async function findCare(deps: PerenualDeps, latinName: string): Promise<PlantCare | null> {
  const { species } = splitLatinName(latinName);
  if (normalizeName(species).length < 2) return null;
  const best = bestHit(await deps.searchSpecies(species), latinName);
  if (!best) return null;
  const details = await deps.getSpecies(best.hit.id);
  if (isPlaceholder(details)) return null;
  return toCare(details, best.matchedCultivar, firstName(best.hit.scientific_name) ?? species);
}
