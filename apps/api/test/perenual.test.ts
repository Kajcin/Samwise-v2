// Care data from Perenual: matching a lookup result to a species, mapping its answer to
// Samwise's fields, the HTTP client, and GET /api/plant-lookup/care with its cache.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  bestHit,
  findCare,
  normalizeName,
  perenualClient,
  PerenualLimitError,
  seasonMonths,
  splitLatinName,
  sunFrom,
  toCare,
  wateringDaysFrom,
  type PerenualDeps,
  type PerenualHit,
  type PerenualSpecies,
} from '../src/lookup/perenual.js';
import { careCacheKey } from '../src/lookup/service.js';
import { createTestDb } from './db.js';
import { buildTestApp, resetUserData, signedInUser } from './helpers.js';

const UPGRADE =
  "Upgrade Plans To Premium/Supreme - https://perenual.com/subscription-api-pricing. I'm sorry";

// Shaped like Perenual's answers (v2 species-list and species/details).
const CATMINT: PerenualHit = {
  id: 2500,
  common_name: 'catmint',
  scientific_name: ['Nepeta racemosa'],
};
const WALKERS_LOW: PerenualHit = {
  id: 2502,
  common_name: "Walker's Low catmint",
  scientific_name: ['Nepeta x faassenii'],
  cultivar: "Walker's Low",
};
const FAASSENII: PerenualHit = {
  id: 2501,
  common_name: 'catmint',
  scientific_name: ['Nepeta × faassenii'],
};
const CATMINT_DETAILS: PerenualSpecies = {
  id: 2500,
  scientific_name: ['Nepeta racemosa'],
  type: 'Herb',
  cycle: 'Herbaceous Perennial',
  watering: 'Average',
  watering_general_benchmark: { value: '"7-10"', unit: 'days' },
  sunlight: ['full sun', 'part shade'],
  flowers: true,
  flowering_season: 'Summer',
  harvest_season: null,
  edible_fruit: false,
  cuisine: false,
};

function fakePerenual(
  searches: Record<string, PerenualHit[]>,
  details: Record<number, PerenualSpecies>,
) {
  const log: string[] = [];
  const deps: PerenualDeps = {
    searchSpecies: (q) => {
      log.push(`search ${q}`);
      return Promise.resolve(searches[q] ?? []);
    },
    getSpecies: (id) => {
      log.push(`details ${id}`);
      return details[id] ? Promise.resolve(details[id]) : Promise.reject(new Error('404'));
    },
  };
  return { deps, log };
}

describe('matching a lookup result to a Perenual species', () => {
  it('normalizes names: case, accents, quotes and the hybrid sign', () => {
    expect(normalizeName('Nepeta ×faassenii')).toBe('nepeta x faassenii');
    expect(normalizeName("  Nepeta  racemosa 'Walker’s Low' ")).toBe(
      'nepeta racemosa walker s low',
    );
  });

  it('splits a cultivar off the Latin name', () => {
    expect(splitLatinName("Nepeta racemosa 'Walker's Low'")).toEqual({
      species: 'Nepeta racemosa',
      cultivar: "Walker's Low",
    });
    expect(splitLatinName('Salvia officinalis')).toEqual({
      species: 'Salvia officinalis',
      cultivar: null,
    });
  });

  it('takes the cultivar if Perenual has it, else the species, never a near miss', () => {
    const hits = [WALKERS_LOW, FAASSENII];
    expect(bestHit(hits, "Nepeta ×faassenii 'Walker's Low'")).toEqual({
      hit: WALKERS_LOW,
      matchedCultivar: true,
    });
    expect(bestHit(hits, "Nepeta ×faassenii 'Six Hills Giant'")).toEqual({
      hit: FAASSENII,
      matchedCultivar: false,
    });
    expect(bestHit(hits, 'Nepeta ×faassenii')).toEqual({ hit: FAASSENII, matchedCultivar: false });
    expect(bestHit([CATMINT], 'Nepeta')).toBeNull();
    expect(bestHit([CATMINT], 'Nepeta racemosa subsp. x')).toBeNull();
  });

  it('prefers the species itself to one of its cultivars', () => {
    const cultivarFirst = { ...WALKERS_LOW, scientific_name: ['Nepeta × faassenii'] };
    expect(bestHit([cultivarFirst, FAASSENII], 'Nepeta ×faassenii')?.hit).toBe(FAASSENII);
  });
});

describe('mapping Perenual’s answer to Samwise’s fields', () => {
  it('maps a herbaceous perennial', () => {
    expect(toCare(CATMINT_DETAILS, false, 'Nepeta racemosa')).toEqual({
      perenual_id: 2500,
      scientific_name: 'Nepeta racemosa',
      matched_cultivar: false,
      sun_requirements: 'full_sun',
      watering_frequency_days: 7,
      life_cycle: 'perennial',
      growth_form: 'herbaceous',
      uses: [],
      flowering_months: [6, 7, 8],
      harvest_months: [],
    });
  });

  it('gives trees and shrubs no life cycle, and bulbs theirs', () => {
    const tree = toCare({ id: 1, type: 'tree', cycle: 'Perennial' }, false, 'Abies alba');
    expect(tree).toMatchObject({ growth_form: 'tree', life_cycle: null });
    const shrub = toCare({ id: 2, type: 'Deciduous shrub', cycle: 'Perennial' }, false, 'x');
    expect(shrub).toMatchObject({ growth_form: 'shrub', life_cycle: null });
    const tulip = toCare({ id: 3, type: 'Bulb', cycle: 'Perennial' }, false, 'Tulipa');
    expect(tulip).toMatchObject({ growth_form: 'herbaceous', life_cycle: 'bulb' });
    expect(toCare({ id: 4, cycle: 'Biannual' }, false, 'x').life_cycle).toBe('biennial');
    expect(toCare({ id: 5, cycle: 'Annual' }, false, 'x').life_cycle).toBe('annual');
  });

  it('names only the uses Perenual states plainly', () => {
    expect(toCare({ id: 1, type: 'Vegetable', cuisine: true }, false, 'x').uses).toEqual([
      'vegetable',
    ]);
    expect(toCare({ id: 2, type: 'Fruit', edible_fruit: true }, false, 'x').uses).toEqual([
      'fruit',
    ]);
    expect(toCare({ id: 3, type: 'Herb', cuisine: true }, false, 'x').uses).toEqual(['herb']);
  });

  it('takes the sunniest place a plant is happy in', () => {
    expect(sunFrom(['full sun', 'part shade'])).toBe('full_sun');
    expect(sunFrom(['Sun-part shade'])).toBe('full_sun');
    expect(sunFrom(['Part sun/part shade'])).toBe('partial_shade');
    expect(sunFrom(['filtered shade'])).toBe('partial_shade');
    expect(sunFrom(['full shade'])).toBe('full_shade');
    expect(sunFrom([])).toBeNull();
    expect(sunFrom(UPGRADE)).toBeNull();
  });

  it('reads watering from the benchmark, else from the category', () => {
    expect(wateringDaysFrom({ value: '"7-10"', unit: 'days' }, 'Average')).toBe(7);
    expect(wateringDaysFrom({ value: '2', unit: 'week' }, null)).toBe(14);
    expect(wateringDaysFrom(null, 'Frequent')).toBe(3);
    expect(wateringDaysFrom({ value: null, unit: 'days' }, 'Minimum')).toBe(14);
    expect(wateringDaysFrom(null, 'None')).toBeNull();
    expect(wateringDaysFrom({ value: '0', unit: 'days' }, null)).toBeNull();
  });

  it('turns seasons into approximate months', () => {
    expect(seasonMonths('Spring')).toEqual([3, 4, 5]);
    expect(seasonMonths('Early Spring')).toEqual([3, 4]);
    expect(seasonMonths('Late summer')).toEqual([7, 8]);
    expect(seasonMonths('Mid-summer')).toEqual([7]);
    expect(seasonMonths('Spring, Fall')).toEqual([3, 4, 5, 9, 10, 11]);
    expect(seasonMonths('Winter')).toEqual([1, 2, 12]);
    expect(seasonMonths(['Summer', 'Autumn'])).toEqual([6, 7, 8, 9, 10, 11]);
    expect(seasonMonths(null)).toEqual([]);
    expect(seasonMonths('Coming Soon')).toEqual([]);
  });

  it('a plant without flowers gets no flowering months', () => {
    const fir = toCare({ id: 1, flowers: false, flowering_season: 'Spring' }, false, 'x');
    expect(fir.flowering_months).toEqual([]);
  });

  it('ignores the free plan’s placeholders', () => {
    const hidden = toCare(
      { id: 4000, type: UPGRADE, cycle: UPGRADE, sunlight: UPGRADE, flowering_season: UPGRADE },
      false,
      'Rosa',
    );
    expect(hidden).toMatchObject({
      sun_requirements: null,
      life_cycle: null,
      growth_form: null,
      flowering_months: [],
    });
  });
});

describe('findCare', () => {
  it('searches the species, then asks for the matching one’s details (2 requests)', async () => {
    const { deps, log } = fakePerenual({ 'Nepeta racemosa': [CATMINT] }, { 2500: CATMINT_DETAILS });
    const care = await findCare(deps, "Nepeta racemosa 'Walker's Low'");
    expect(care).toMatchObject({
      perenual_id: 2500,
      matched_cultivar: false,
      watering_frequency_days: 7,
    });
    expect(log).toEqual(['search Nepeta racemosa', 'details 2500']);
  });

  it('is null without a match, or when the free plan hides the species', async () => {
    const hidden: PerenualSpecies = {
      id: 4000,
      cycle: UPGRADE,
      watering: UPGRADE,
      sunlight: UPGRADE,
    };
    const { deps, log } = fakePerenual(
      { 'Rosa canina': [{ id: 4000, scientific_name: ['Rosa canina'] }], Nepeta: [CATMINT] },
      { 4000: hidden },
    );
    expect(await findCare(deps, 'Nepeta')).toBeNull();
    expect(await findCare(deps, 'Rosa canina')).toBeNull();
    expect(await findCare(deps, ' ')).toBeNull();
    expect(log).toEqual(['search Nepeta', 'search Rosa canina', 'details 4000']);
  });
});

describe('Perenual client', () => {
  function fakeFetch(answers: Record<string, Response>) {
    const urls: URL[] = [];
    const fetchImpl = (async (input: URL) => {
      urls.push(input);
      return answers[input.pathname] ?? new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;
    return { fetchImpl, urls };
  }

  it('sends the key and the search, and reads the hits', async () => {
    const { fetchImpl, urls } = fakeFetch({
      '/api/v2/species-list': Response.json({ data: [CATMINT], total: 1 }),
      '/api/v2/species/details/2500': Response.json(CATMINT_DETAILS),
    });
    const client = perenualClient('secret-key', fetchImpl);
    expect(await client.searchSpecies('Nepeta racemosa')).toEqual([CATMINT]);
    expect(await client.getSpecies(2500)).toEqual(CATMINT_DETAILS);
    expect(urls[0]!.searchParams.get('q')).toBe('Nepeta racemosa');
    expect(urls.every((u) => u.searchParams.get('key') === 'secret-key')).toBe(true);
  });

  it('reports the day’s limit apart, and never puts the key in an error', async () => {
    const limited = perenualClient(
      'secret-key',
      fakeFetch({ '/api/v2/species-list': new Response('', { status: 429 }) }).fetchImpl,
    );
    await expect(limited.searchSpecies('x')).rejects.toBeInstanceOf(PerenualLimitError);
    const failing = perenualClient('secret-key', fakeFetch({}).fetchImpl);
    const error = await failing.getSpecies(1).catch((e: Error) => e);
    expect((error as Error).message).toBe('perenual.com answered 404');
    expect((error as Error).message).not.toContain('secret-key');
  });
});

describe('GET /api/plant-lookup/care', () => {
  const db = createTestDb();
  afterAll(() => db.destroy());
  let now = new Date('2027-04-10T08:00:00Z');
  beforeEach(async () => {
    await resetUserData(db);
    await db.deleteFrom('plant_lookup_cache').execute();
    now = new Date('2027-04-10T08:00:00Z');
  });

  const fake = fakePerenual({ 'Nepeta racemosa': [CATMINT] }, { 2500: CATMINT_DETAILS });
  let failure: Error | null = null;
  const perenual: PerenualDeps = {
    searchSpecies: (q) => (failure ? Promise.reject(failure) : fake.deps.searchSpecies(q)),
    getSpecies: fake.deps.getSpecies,
  };
  const app = buildTestApp({ db, now: () => now, perenual });
  const appWithoutKey = buildTestApp({ db, now: () => now });

  const care = (cookies: Record<string, string>, latinName: string, on = app) =>
    on.inject({
      method: 'GET',
      url: `/api/plant-lookup/care?${new URLSearchParams({ latin_name: latinName })}`,
      cookies,
    });

  it('answers the care data and serves it from the cache for 30 days', async () => {
    const user = await signedInUser(db, 'a@example.com', now);
    const first = await care(user.cookies, 'Nepeta racemosa');
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({
      available: true,
      cached: false,
      care: {
        perenual_id: 2500,
        scientific_name: 'Nepeta racemosa',
        matched_cultivar: false,
        sun_requirements: 'full_sun',
        watering_frequency_days: 7,
        life_cycle: 'perennial',
        growth_form: 'herbaceous',
        uses: [],
        flowering_months: [6, 7, 8],
        harvest_months: [],
      },
    });

    const requests = fake.log.length;
    const again = await care(user.cookies, ' nepeta  RACEMOSA');
    expect(again.json()).toMatchObject({ cached: true, care: { perenual_id: 2500 } });
    expect(fake.log).toHaveLength(requests);

    now = new Date('2027-05-11T08:00:00Z'); // 31 days later
    const user2 = await signedInUser(db, 'b@example.com', now);
    expect((await care(user2.cookies, 'Nepeta racemosa')).json().cached).toBe(false);
  });

  it('caches a plant Perenual doesn’t have, as no care data', async () => {
    const user = await signedInUser(db, 'a@example.com', now);
    expect((await care(user.cookies, 'Nepeta')).json()).toEqual({
      available: true,
      care: null,
      cached: false,
    });
    expect((await care(user.cookies, 'Nepeta')).json()).toEqual({
      available: true,
      care: null,
      cached: true,
    });
    expect(careCacheKey('Nepeta')).toBe('perenual-v1:nepeta');
  });

  it('without a key, says it isn’t available and asks nobody', async () => {
    const user = await signedInUser(db, 'a@example.com', now);
    const requests = fake.log.length;
    const res = await care(user.cookies, 'Nepeta racemosa', appWithoutKey);
    expect(res.json()).toEqual({ available: false, care: null, cached: false });
    expect(fake.log).toHaveLength(requests);
  });

  it('a failure is a 502 (lookup_limit when the day’s requests are used up), not cached', async () => {
    const user = await signedInUser(db, 'a@example.com', now);
    try {
      failure = new PerenualLimitError('limit');
      const limited = await care(user.cookies, 'Nepeta racemosa');
      expect([limited.statusCode, limited.json()]).toEqual([502, { error: 'lookup_limit' }]);
      failure = new Error('perenual.com answered 500');
      const failed = await care(user.cookies, 'Nepeta racemosa');
      expect([failed.statusCode, failed.json()]).toEqual([502, { error: 'lookup_failed' }]);
    } finally {
      failure = null;
    }
    expect(await db.selectFrom('plant_lookup_cache').selectAll().execute()).toEqual([]);
  });

  it('refuses an empty or long name, and anyone signed out', async () => {
    const user = await signedInUser(db, 'a@example.com', now);
    expect((await care(user.cookies, '  ')).statusCode).toBe(400);
    expect((await care(user.cookies, 'x'.repeat(201))).statusCode).toBe(400);
    expect((await care({}, 'Nepeta racemosa')).statusCode).toBe(401);
  });
});
