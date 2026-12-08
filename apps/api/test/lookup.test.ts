// The plant lookup. Ports of ../Samwise/supabase/functions/plant-lookup/{lookup,wikimedia}.test.ts,
// plus the endpoint and its cache.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cacheKey,
  lookupPlant,
  type ImageCredit,
  type Language,
  type LookupDeps,
  type TaxonEntity,
  type WikiPage,
} from '../src/lookup/plants.js';
import {
  getEntities,
  getImageCredits,
  plainText,
  searchWikipedia,
} from '../src/lookup/wikimedia.js';
import type { PerenualDeps } from '../src/lookup/perenual.js';
import { createTestDb } from './db.js';
import { buildTestApp, resetUserData, signedInUser } from './helpers.js';

// Shaped like the real answers for these searches (cs.wikipedia.org, Wikidata, Nov 2026).
const page = (title: string, wikidataId: string | null, extract = `${title} je…`): WikiPage => ({
  title,
  wikidataId,
  extract,
  url: `https://cs.wikipedia.org/wiki/${encodeURIComponent(title)}`,
});
const plant = (taxonName: string, rankId: string, cs: string, en: string): TaxonEntity => ({
  taxonName,
  rankId,
  isPlant: true,
  labels: { cs, en },
});

const ENTITIES: Record<string, TaxonEntity> = {
  Q2319755: plant('Nepeta racemosa', 'Q7432', 'šanta hroznovitá', 'Nepeta racemosa'),
  Q303820: plant('Nepeta', 'Q34740', 'šanta', 'Nepeta'),
  Q912457: plant('Nepeta ×faassenii', 'Q1306176', 'šanta zkřížená', 'Nepeta × faassenii'),
  Q23501: plant('Solanum lycopersicum', 'Q7432', 'rajče jedlé', 'tomato'),
  Q28425: {
    taxonName: 'Chiroptera',
    rankId: 'Q36602',
    isPlant: false,
    labels: { cs: 'letouni', en: 'Chiroptera' },
  },
  Q315796: { taxonName: null, rankId: null, isPlant: false, labels: { cs: 'Santa Claus' } },
};

function fakes(searches: Record<string, WikiPage[]>, credits: Record<string, ImageCredit> = {}) {
  const log: string[] = [];
  const entityRequests: string[][] = [];
  const imageRequests: string[][] = [];
  const deps: LookupDeps = {
    searchWikipedia: (language: Language, query: string) => {
      log.push(`${language}: ${query}`);
      return Promise.resolve(searches[`${language}: ${query}`] ?? []);
    },
    getEntities: (ids) => {
      entityRequests.push(ids);
      return Promise.resolve(
        Object.fromEntries(ids.filter((id) => ENTITIES[id]).map((id) => [id, ENTITIES[id]!])),
      );
    },
    getImageCredits: (files) => {
      imageRequests.push(files);
      return Promise.resolve(
        Object.fromEntries(
          Object.entries(credits).filter(([file]) =>
            files.some((f) => f.replaceAll('_', ' ') === file),
          ),
        ),
      );
    },
  };
  return { deps, log, entityRequests, imageRequests };
}

describe('lookupPlant', () => {
  it('finds plants and leaves out animals, people and pages without a Wikidata item', async () => {
    const { deps } = fakes({
      'cs: šanta': [
        page('Šanta', 'Q303820', 'Šanta (Nepeta) je rod…'),
        page('Santa Claus', 'Q315796'),
        page('Šanta zkřížená', 'Q912457'),
        page('Seznam šant', null),
      ],
    });

    const found = await lookupPlant(deps, 'šanta', 'cs');

    expect(found.map((c) => [c.name, c.latinName, c.rank, c.cultivar])).toEqual([
      ['Šanta', 'Nepeta', 'genus', null],
      ['Šanta zkřížená', 'Nepeta ×faassenii', 'hybrid', null],
    ]);
    expect(found[0]!.description).toBe('Šanta (Nepeta) je rod…');
    expect(found[0]!.url).toBe('https://cs.wikipedia.org/wiki/%C5%A0anta');
    expect(found[0]!.language).toBe('cs');
  });

  it('takes the words the plant doesn’t explain as the cultivar', async () => {
    const { deps } = fakes({
      "cs: šanta walker's low": [page('Šanta hroznovitá', 'Q2319755'), page('Letouni', 'Q28425')],
    });

    const [catmint] = await lookupPlant(deps, "šanta walker's low", 'cs');

    expect(catmint!.name).toBe("Šanta Walker's Low");
    expect(catmint!.latinName).toBe("Nepeta racemosa 'Walker's Low'");
    expect(catmint!.cultivar).toBe("Walker's Low");
    expect(catmint!.articleTitle).toBe('Šanta hroznovitá');
  });

  it('a name in the other language isn’t mistaken for a cultivar', async () => {
    const { deps } = fakes({ 'cs: tomato': [page('Rajče jedlé', 'Q23501')] });

    const [tomato] = await lookupPlant(deps, 'tomato', 'cs');
    expect([tomato!.name, tomato!.cultivar, tomato!.latinName]).toEqual([
      'Rajče jedlé',
      null,
      'Solanum lycopersicum',
    ]);
  });

  it('tries the other Wikipedia, then fewer words', async () => {
    const { deps, log } = fakes({ 'cs: šanta': [page('Šanta', 'Q303820')] });

    const [found] = await lookupPlant(deps, "šanta walker's low", 'en');

    expect(log).toEqual([
      "en: šanta walker's low",
      "cs: šanta walker's low",
      "en: šanta walker's",
      "cs: šanta walker's",
      'en: šanta',
      'cs: šanta',
    ]);
    expect([found!.name, found!.latinName, found!.language]).toEqual([
      "Šanta Walker's Low",
      "Nepeta 'Walker's Low'",
      'cs',
    ]);
  });

  it('returns nothing for empty or one-letter searches, or when no plant is found', async () => {
    const { deps, log } = fakes({ 'cs: santa claus': [page('Santa Claus', 'Q315796')] });

    expect(await lookupPlant(deps, '  ', 'cs')).toEqual([]);
    expect(await lookupPlant(deps, 'a', 'cs')).toEqual([]);
    expect(log).toEqual([]);
    expect(await lookupPlant(deps, 'santa claus', 'cs')).toEqual([]);
  });

  it('the cache key ignores case, accents, spacing and punctuation but not the language', () => {
    expect(cacheKey("  Šanta   Walker's LOW ", 'cs')).toBe('v3:cs:santa walkers low');
    expect(cacheKey('šanta', 'en')).toBe('v3:en:santa');
  });

  it('asks Wikidata about each page only once per lookup, however many rounds', async () => {
    const bats = page('Letouni', 'Q28425');
    const { deps, entityRequests } = fakes({
      'en: xyzzy plant qq': [bats],
      'cs: xyzzy plant qq': [bats],
      'en: xyzzy plant': [bats, page('Santa Claus', 'Q315796')],
      'cs: xyzzy': [bats],
    });

    expect(await lookupPlant(deps, 'xyzzy plant qq', 'en')).toEqual([]);
    expect(entityRequests).toEqual([['Q28425'], ['Q315796']]);
  });

  it('adds each plant’s free picture with its credit, in one request', async () => {
    const withImage = (p: WikiPage, file: string): WikiPage => ({
      ...p,
      image: { file, thumbUrl: `https://upload.wikimedia.org/thumb/${file}` },
    });
    const credit = {
      author: 'Jane Doe',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:Nepeta_racemosa.jpg',
    };
    const { deps, imageRequests } = fakes(
      {
        'cs: šanta': [
          withImage(page('Šanta', 'Q303820'), 'Nepeta_racemosa.jpg'),
          withImage(page('Šanta zkřížená', 'Q912457'), 'No_licence.jpg'),
          page('Šanta hroznovitá', 'Q2319755'),
        ],
      },
      { 'Nepeta racemosa.jpg': credit },
    );

    const found = await lookupPlant(deps, 'šanta', 'cs');

    expect(imageRequests).toEqual([['Nepeta_racemosa.jpg', 'No_licence.jpg']]);
    expect(found[0]!.image).toEqual({
      url: 'https://upload.wikimedia.org/thumb/Nepeta_racemosa.jpg',
      ...credit,
    });
    expect(found[1]!.image).toBeNull(); // its licence is unknown: not shown
    expect(found[2]!.image).toBeNull(); // the article has no picture
  });

  it('asks for no credits when no plant has a picture', async () => {
    const { deps, imageRequests } = fakes({ 'cs: šanta': [page('Šanta', 'Q303820')] });

    await lookupPlant(deps, 'šanta', 'cs');
    expect(imageRequests).toEqual([]);
  });

  it('next to an exact match, results that only guess a cultivar are left out', async () => {
    const entity = (taxonName: string, cs: string): TaxonEntity => ({
      taxonName,
      rankId: 'Q7432',
      isPlant: true,
      labels: { cs },
    });
    const { deps } = fakes({
      'cs: šalvěj lékařská': [
        page('Šalvěj lékařská', 'Q1'),
        page('Šalvěj', 'Q2'),
        page('Šalvěj luční', 'Q3'),
      ],
    });
    deps.getEntities = () =>
      Promise.resolve({
        Q1: entity('Salvia officinalis', 'šalvěj lékařská'),
        Q2: entity('Salvia', 'šalvěj'),
        Q3: entity('Salvia pratensis', 'šalvěj luční'),
      });

    const found = await lookupPlant(deps, 'šalvěj lékařská', 'cs');

    expect(found.map((c) => [c.name, c.cultivar])).toEqual([['Šalvěj lékařská', null]]);
  });
});

// --- Wikimedia's APIs ------------------------------------------------------------------------

type Call = { url: URL; init?: RequestInit };

function stubFetch(body: unknown, status = 200) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: new URL(String(input)), init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  });
  return calls;
}

describe('Wikimedia client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('searchWikipedia asks for intros and Wikidata ids, and keeps the search order', async () => {
    const calls = stubFetch({
      query: {
        pages: [
          {
            index: 2,
            title: 'Šanta kočičí',
            pageprops: { wikibase_item: 'Q161139' },
            extract: 'Šanta kočičí (Nepeta cataria)…',
            fullurl: 'https://cs.wikipedia.org/wiki/%C5%A0anta_ko%C4%8Di%C4%8D%C3%AD',
          },
          {
            index: 1,
            title: 'Šanta',
            pageprops: { wikibase_item: 'Q303820' },
            extract: 'Šanta (Nepeta) je rod…',
            fullurl: 'https://cs.wikipedia.org/wiki/%C5%A0anta',
            pageimage: 'Nepeta_racemosa.jpg',
            thumbnail: { source: 'https://upload.wikimedia.org/thumb/Nepeta_racemosa.jpg' },
          },
          { index: 3, title: 'Seznam', extract: '' },
        ],
      },
    });

    const pages = await searchWikipedia('cs', 'šanta', 'test-agent/1.0');

    expect(pages.map((p) => [p.title, p.wikidataId])).toEqual([
      ['Šanta', 'Q303820'],
      ['Šanta kočičí', 'Q161139'],
      ['Seznam', null],
    ]);
    const { url, init } = calls[0]!;
    expect(url.origin).toBe('https://cs.wikipedia.org');
    expect(url.searchParams.get('gsrsearch')).toBe('šanta');
    expect(url.searchParams.get('ppprop')).toBe('wikibase_item');
    expect(url.searchParams.get('redirects')).toBe('1');
    expect(url.searchParams.get('pilicense')).toBe('free'); // only freely licensed pictures
    expect(pages[0]!.image).toEqual({
      file: 'Nepeta_racemosa.jpg',
      thumbUrl: 'https://upload.wikimedia.org/thumb/Nepeta_racemosa.jpg',
    });
    expect(pages[1]!.image).toBeNull();
    expect((init!.headers as Record<string, string>)['User-Agent']).toBe('test-agent/1.0');
  });

  it('searchWikipedia handles no results and reports failures', async () => {
    stubFetch({ batchcomplete: true });
    expect(await searchWikipedia('en', 'zzz')).toEqual([]);
    stubFetch({}, 503);
    await expect(searchWikipedia('en', 'zzz')).rejects.toThrow('503');
  });

  it('getEntities reads the taxon name, rank, plant databases and labels', async () => {
    const claim = (value: unknown) => [{ mainsnak: { datavalue: { value } } }];
    const calls = stubFetch({
      entities: {
        Q2319755: {
          claims: {
            P225: claim('Nepeta racemosa'),
            P105: claim({ id: 'Q7432' }),
            P961: claim('1234-1'),
          },
          labels: { cs: { value: 'šanta hroznovitá' }, en: { value: 'Nepeta racemosa' } },
        },
        Q28425: {
          claims: { P225: claim('Chiroptera'), P105: claim({ id: 'Q36602' }) },
          labels: { cs: { value: 'letouni' } },
        },
        Q999: { missing: '' },
      },
    });

    const entities = await getEntities(['Q2319755', 'Q28425', 'Q999']);

    expect(entities.Q2319755).toEqual({
      taxonName: 'Nepeta racemosa',
      rankId: 'Q7432',
      isPlant: true,
      labels: { cs: 'šanta hroznovitá', en: 'Nepeta racemosa' },
    });
    expect(entities.Q28425!.isPlant).toBe(false);
    expect('Q999' in entities).toBe(false);
    expect(calls[0]!.url.searchParams.get('ids')).toBe('Q2319755|Q28425|Q999');
  });

  it('getEntities asks for nothing when there are no ids', async () => {
    const calls = stubFetch({});
    expect(await getEntities([])).toEqual({});
    expect(calls).toHaveLength(0);
  });

  it('retries when rate-limited (429), waiting as Wikimedia asks', async () => {
    const answers = [
      new Response('slow down', { status: 429, headers: { 'Retry-After': '0' } }),
      new Response(
        JSON.stringify({
          query: {
            pages: [
              { index: 1, title: 'Šanta', pageprops: { wikibase_item: 'Q303820' }, extract: '' },
            ],
          },
        }),
      ),
    ];
    let calls = 0;
    vi.stubGlobal('fetch', () => {
      calls++;
      return Promise.resolve(answers.shift()!);
    });
    expect((await searchWikipedia('cs', 'šanta')).map((p) => p.title)).toEqual(['Šanta']);
    expect(calls).toBe(2);
  });

  it('gives up after repeated rate limiting', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', () => {
      calls++;
      return Promise.resolve(
        new Response('slow down', { status: 429, headers: { 'Retry-After': '0' } }),
      );
    });
    await expect(getEntities(['Q1'])).rejects.toThrow('429');
    expect(calls).toBe(3);
  });

  it('plainText turns the author’s HTML into text', () => {
    expect(
      plainText('<a href="//commons.wikimedia.org/wiki/User:Jane">Jane&nbsp;Doe</a> &amp; Co'),
    ).toBe('Jane Doe & Co');
    expect(plainText('')).toBe('');
  });

  it('getImageCredits reads author and licence, and skips files without a licence', async () => {
    const calls = stubFetch({
      query: {
        pages: [
          {
            title: 'File:Nepeta racemosa.jpg',
            imageinfo: [
              {
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:Nepeta_racemosa.jpg',
                extmetadata: {
                  Artist: {
                    value: '<a href="//commons.wikimedia.org/wiki/User:Jane">Jane Doe</a>',
                  },
                  LicenseShortName: { value: 'CC BY-SA 4.0' },
                  LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' },
                },
              },
            ],
          },
          { title: 'File:Mystery.jpg', imageinfo: [{ descriptionurl: 'x', extmetadata: {} }] },
        ],
      },
    });

    const credits = await getImageCredits(['Nepeta_racemosa.jpg', 'Mystery.jpg']);

    expect(credits).toEqual({
      'Nepeta racemosa.jpg': {
        author: 'Jane Doe',
        license: 'CC BY-SA 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Nepeta_racemosa.jpg',
      },
    });
    expect(calls[0]!.url.origin).toBe('https://commons.wikimedia.org');
    expect(calls[0]!.url.searchParams.get('titles')).toBe(
      'File:Nepeta racemosa.jpg|File:Mystery.jpg',
    );
  });
});

// --- GET /api/plant-lookup ---------------------------------------------------------------------

describe('GET /api/plant-lookup', () => {
  const db = createTestDb();
  afterAll(() => db.destroy());
  let now = new Date('2027-04-10T08:00:00Z');
  beforeEach(async () => {
    await resetUserData(db);
    await db.deleteFrom('plant_lookup_cache').execute();
    now = new Date('2027-04-10T08:00:00Z');
  });

  const catmint = fakes({ 'cs: šanta': [page('Šanta', 'Q303820', 'Šanta (Nepeta) je rod…')] });
  let failing = false;
  const wikimedia: LookupDeps = {
    ...catmint.deps,
    searchWikipedia: (language, query) =>
      failing
        ? Promise.reject(new Error('cs.wikipedia.org answered 503'))
        : catmint.deps.searchWikipedia(language, query),
  };
  const app = buildTestApp({ db, now: () => now, wikimedia });

  const lookup = async (cookies: Record<string, string>, query: string, language = 'cs') =>
    app.inject({
      method: 'GET',
      url: `/api/plant-lookup?${new URLSearchParams({ query, language })}`,
      cookies,
    });

  it('answers in snake_case and serves a repeated search from the cache for 30 days', async () => {
    const user = await signedInUser(db, 'a@example.com', now);
    const first = await lookup(user.cookies, 'šanta');
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({
      cached: false,
      care_available: false, // no Perenual key
      candidates: [
        {
          wikidata_id: 'Q303820',
          name: 'Šanta',
          latin_name: 'Nepeta',
          rank: 'genus',
          cultivar: null,
          article_title: 'Šanta',
          description: 'Šanta (Nepeta) je rod…',
          url: 'https://cs.wikipedia.org/wiki/%C5%A0anta',
          language: 'cs',
          image: null,
        },
      ],
    });

    const searches = catmint.log.length;
    const again = await lookup(user.cookies, '  ŠANTA ');
    expect(again.json()).toMatchObject({ cached: true, candidates: [{ wikidata_id: 'Q303820' }] });
    expect(catmint.log).toHaveLength(searches);

    now = new Date('2027-05-11T08:00:00Z'); // 31 days later
    const user2 = await signedInUser(db, 'b@example.com', now);
    expect((await lookup(user2.cookies, 'šanta')).json().cached).toBe(false);
  });

  it('says care data can be asked for when there’s a Perenual key, without asking it', async () => {
    const asked: string[] = [];
    const perenual: PerenualDeps = {
      searchSpecies: (q) => (asked.push(q), Promise.resolve([])),
      getSpecies: (id) => (asked.push(String(id)), Promise.reject(new Error('not asked'))),
    };
    const withKey = buildTestApp({ db, now: () => now, wikimedia, perenual });
    const user = await signedInUser(db, 'a@example.com', now);
    const res = await withKey.inject({
      method: 'GET',
      url: `/api/plant-lookup?${new URLSearchParams({ query: 'šanta', language: 'cs' })}`,
      cookies: user.cookies,
    });
    expect(res.json()).toMatchObject({
      care_available: true,
      candidates: [{ wikidata_id: 'Q303820' }],
    });
    expect(asked).toEqual([]);
  });

  it('a failed lookup is a 502, and nothing is cached', async () => {
    const user = await signedInUser(db, 'a@example.com', now);
    failing = true;
    try {
      const res = await lookup(user.cookies, 'šanta');
      expect(res.statusCode).toBe(502);
      expect(res.json()).toEqual({ error: 'lookup_failed' });
    } finally {
      failing = false;
    }
    expect(await db.selectFrom('plant_lookup_cache').selectAll().execute()).toEqual([]);
  });

  it('refuses empty and long searches, other languages, and anyone signed out', async () => {
    const user = await signedInUser(db, 'a@example.com', now);
    expect((await lookup(user.cookies, '   ')).statusCode).toBe(400);
    expect((await lookup(user.cookies, 'x'.repeat(101))).statusCode).toBe(400);
    expect((await lookup(user.cookies, 'šanta', 'de')).statusCode).toBe(400);
    expect((await lookup({}, 'šanta')).statusCode).toBe(401);
  });
});
