// The catalog list page. Port of the Angular app's plant-catalog-list.component.spec.ts,
// with the API faked behind fetch.
import type { Plant, PlantCandidate, PlantCare, PlantPhoto } from '@samwise/shared';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useConfirm, type ConfirmOptions } from '../core/confirm/confirm';
import { fakeApi, mountPage, reply, settle, type Endpoint } from '../test-utils';
import CatalogListView from './CatalogListView.vue';
import { plant } from './fixtures';

const tomato = plant({
  id: 'p1',
  name: 'Tomato',
  name_cs: 'Rajče',
  life_cycle: 'annual',
  uses: ['vegetable'],
  harvest_months: [7, 8, 9],
  flowering_months: [6],
});
const basil = plant({ id: 'p2', name: 'Basil', life_cycle: 'annual', uses: ['herb'] });
const sage = plant({
  id: 'p3',
  user_id: 'me',
  name: 'My Sage',
  watering_frequency_days: 3,
  life_cycle: 'perennial',
  growth_form: 'subshrub',
  uses: ['herb', 'ornamental'],
  flowering_months: [5, 6, 7],
});
const plants = [tomato, basil, sage];

const candidate: PlantCandidate = {
  wikidata_id: 'Q2319755',
  name: "Šanta Walker's Low",
  latin_name: "Nepeta racemosa 'Walker's Low'",
  rank: 'species',
  cultivar: "Walker's Low",
  article_title: 'Šanta hroznovitá',
  description: 'Šanta hroznovitá je vytrvalá bylina.',
  url: 'https://cs.wikipedia.org/wiki/%C5%A0anta_hroznovit%C3%A1',
  language: 'en',
  image: {
    url: 'https://upload.wikimedia.org/nepeta.jpg',
    author: 'Jane Doe',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Nepeta.jpg',
  },
};

const catmintCare: PlantCare = {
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
};

async function render(extra: Record<string, Endpoint> = {}, list: Plant[] = plants) {
  const api = fakeApi({
    'GET /api/plants': list,
    'GET /api/photos/main': [],
    'GET /api/cultivars': [],
    // No Perenual key, unless a test says otherwise.
    'GET /api/plant-lookup/care': { available: false, care: null, cached: false },
    ...extra,
  });
  const routes = [
    { path: '/plants', component: CatalogListView },
    { path: '/plants/:id', component: { template: '<div class="plant-page" />' } },
  ];
  const { wrapper, router } = await mountPage(CatalogListView, {
    routes,
    path: '/plants',
    user: { id: 'me', email: 'a@example.com' },
  });
  const ask = vi.fn<(o: ConfirmOptions) => Promise<boolean>>().mockResolvedValue(true);
  useConfirm().ask = ask;
  return { wrapper, router, api, ask };
}

const names = (w: VueWrapper) => w.findAll('.list-group-item .plant-main a').map((a) => a.text());
const search = async (w: VueWrapper, value: string) => w.find('#plant-search').setValue(value);

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('CatalogListView', () => {
  it('lists plants by name and offers cloning only for built-in plants', async () => {
    const { wrapper } = await render();
    expect(names(wrapper)).toEqual(['Basil', 'My Sage', 'Tomato']);
    const rows = wrapper.findAll('.list-group-item');
    expect(rows[0]!.find('button.clone').exists()).toBe(true);
    expect(rows[1]!.find('button.clone').exists()).toBe(false);
    expect(rows[1]!.text()).toContain('yours');
  });

  it('filters the list as the user types, also by the Czech name', async () => {
    const { wrapper } = await render();
    await search(wrapper, 'bas');
    expect(names(wrapper)).toEqual(['Basil']);
    await search(wrapper, '  RAJ ');
    expect(names(wrapper)).toEqual(['Tomato']);
  });

  describe('filters', () => {
    it('open in a panel from the Filters button, grouped by life cycle, growth form and use', async () => {
      const { wrapper } = await render();
      const toggle = wrapper.find('button.filters-toggle');
      expect(wrapper.find('#catalog-filters').exists()).toBe(false);
      await toggle.trigger('click');
      expect(toggle.attributes('aria-expanded')).toBe('true');
      expect(wrapper.findAll('#catalog-filters legend').map((l) => l.text())).toEqual([
        'Life cycle',
        'Growth form',
        'Use',
      ]);
      await wrapper.find('button.close-filters').trigger('click');
      expect(wrapper.find('#catalog-filters').exists()).toBe(false);
    });

    it('match any value within a group and every group that has values', async () => {
      const { wrapper } = await render();
      await wrapper.find('button.filters-toggle').trigger('click');
      const pill = (label: string) =>
        wrapper.findAll('.filter-pill').find((b) => b.text() === label.toLowerCase())!;

      await pill('Herb').trigger('click');
      expect(pill('Herb').attributes('aria-pressed')).toBe('true');
      expect(names(wrapper)).toEqual(['Basil', 'My Sage']);
      await pill('Vegetable').trigger('click');
      expect(names(wrapper)).toEqual(['Basil', 'My Sage', 'Tomato']);
      await pill('Perennial').trigger('click');
      expect(names(wrapper)).toEqual(['My Sage']);
    });

    it('show the active ones as chips that remove them, and can all be cleared', async () => {
      const { wrapper } = await render();
      await wrapper.find('button.filters-toggle').trigger('click');
      const pill = (label: string) =>
        wrapper.findAll('.filter-pill').find((b) => b.text() === label.toLowerCase())!;
      await pill('Herb').trigger('click');
      await pill('Annual').trigger('click');

      expect(wrapper.find('.filter-count').text()).toContain('2');
      expect(wrapper.findAll('.active-filters .filter-chip').map((c) => c.text())).toEqual([
        'annual',
        'herb',
      ]);
      expect(wrapper.find('.shown-count').text()).toBe('Showing 1 of 3 plants');

      await wrapper.find('.active-filters .filter-chip').trigger('click'); // removes "Annual"
      expect(names(wrapper)).toEqual(['Basil', 'My Sage']);
      await wrapper.find('button.clear-filters').trigger('click');
      expect(wrapper.find('.active-filters').exists()).toBe(false);
      expect(names(wrapper)).toHaveLength(3);
    });

    it('say so when no plant matches', async () => {
      const { wrapper } = await render();
      await wrapper.find('button.filters-toggle').trigger('click');
      await wrapper
        .findAll('.filter-pill')
        .find((b) => b.text() === 'bulb')!
        .trigger('click');
      expect(wrapper.find('.no-filter-matches').exists()).toBe(true);
    });
  });

  it('rows show the chips, the sun, the watering and the flowering months; edible plants the harvest', async () => {
    const { wrapper } = await render();
    const row = (name: string) =>
      wrapper.findAll('.list-group-item').find((r) => r.find('.plant-main a').text() === name)!;

    const sageRow = row('My Sage');
    expect(sageRow.find('.life-cycle-chip').text()).toBe('perennial');
    expect(sageRow.findAll('.icon-only').map((c) => c.attributes('title'))).toEqual([
      'subshrub',
      'herb',
      'ornamental',
    ]);
    expect(sageRow.find('.fact-sun [role=img]').attributes('aria-label')).toBe('Full sun');
    expect(sageRow.find('.fact-water').text()).toContain('3 d');
    expect(sageRow.find('.strip').attributes('aria-label')).toBe('Flowering: May to July');

    expect(row('Tomato').find('.strip').attributes('aria-label')).toBe(
      'Harvest: July to September',
    );
  });

  it('shows a validation error instead of saving a plant without a sun requirement', async () => {
    const { wrapper, api } = await render();
    await wrapper.find('button.add-plant').trigger('click');
    await wrapper.find('#new-plant-name').setValue('Kale');
    await wrapper.find('form.add-plant-form').trigger('submit');
    expect(wrapper.find('form.add-plant-form [role=alert]').text()).toBe(
      'Sun requirement is required.',
    );
    expect(api.callsTo('POST /api/plants')).toHaveLength(0);
  });

  it('saves a valid custom plant and opens it', async () => {
    const kale = plant({ id: 'p9', user_id: 'me', name: 'Kale' });
    const { wrapper, router, api } = await render({ 'POST /api/plants': kale });
    await wrapper.find('button.add-plant').trigger('click');
    await wrapper.find('#new-plant-name').setValue(' Kale ');
    await wrapper.find('#new-plant-sun').setValue('partial_shade');
    await wrapper.find('#new-plant-growth-form').setValue('shrub');
    await wrapper.find('#new-plant-use-vegetable').setValue(true);
    await wrapper.find('form.add-plant-form').trigger('submit');
    await settle();

    expect(api.callsTo('POST /api/plants')[0]!.body).toEqual({
      name: 'Kale',
      species: null,
      sun_requirements: 'partial_shade',
      watering_frequency_days: null,
      notes: null,
      source_url: null,
      life_cycle: null,
      growth_form: 'shrub',
      uses: ['vegetable'],
      flowering_months: [],
      harvest_months: [],
    });
    expect(router.currentRoute.value.path).toBe('/plants/p9');
  });

  it('adds plants in a dialog opened from the top of the page; closing it drops what was typed', async () => {
    const { wrapper } = await render();
    await wrapper.find('button.add-plant').trigger('click');
    expect(wrapper.find('[role=dialog] .modal-title').text()).toBe('Add a custom plant');
    await wrapper.find('#new-plant-name').setValue('Kale');
    await wrapper.find('button.close-dialog').trigger('click');
    expect(wrapper.find('[role=dialog]').exists()).toBe(false);
    await wrapper.find('button.add-plant').trigger('click');
    expect((wrapper.find('#new-plant-name').element as HTMLInputElement).value).toBe('');
  });

  it('keeps the save button busy while a new plant is saved, so it can’t be saved twice', async () => {
    let finish!: (p: Plant) => void;
    const { wrapper } = await render({
      'POST /api/plants': () => new Promise<Plant>((resolve) => (finish = resolve)),
    });
    await wrapper.find('button.add-plant').trigger('click');
    await wrapper.find('#new-plant-name').setValue('Kale');
    await wrapper.find('#new-plant-sun').setValue('full_sun');
    await wrapper.find('form.add-plant-form').trigger('submit');
    await settle();
    const save = wrapper.find('form.add-plant-form button[type=submit]');
    expect((save.element as HTMLButtonElement).disabled).toBe(true);
    expect(save.attributes('aria-busy')).toBe('true');
    finish(plant({ id: 'p9', user_id: 'me', name: 'Kale' }));
    await settle();
  });

  describe('deleting', () => {
    const deleteSage = (w: VueWrapper) => w.find('button.delete-plant').trigger('click');

    it('deletes your own plant with the ✕, after confirmation', async () => {
      const { wrapper, api, ask } = await render({
        'GET /api/plants/:id/deletion-check': { active_beds: [], completed_tasks: 0 },
        'DELETE /api/plants/:id': undefined,
      });
      expect(wrapper.findAll('button.delete-plant')).toHaveLength(1); // only your own plant
      await deleteSage(wrapper);
      await settle();
      expect(ask.mock.calls[0]![0].message).toBe(
        '“My Sage” will be deleted, together with its care rules.',
      );
      expect(api.callsTo('DELETE /api/plants/:id')[0]!.path).toBe('/api/plants/p3');
      expect(names(wrapper)).toEqual(['Basil', 'Tomato']);
    });

    it('keeps the plant when the deletion is cancelled', async () => {
      const { wrapper, api, ask } = await render({
        'GET /api/plants/:id/deletion-check': { active_beds: [], completed_tasks: 0 },
      });
      ask.mockResolvedValue(false);
      await deleteSage(wrapper);
      await settle();
      expect(api.callsTo('DELETE /api/plants/:id')).toHaveLength(0);
      expect(names(wrapper)).toHaveLength(3);
    });

    it('says which beds a plant is in instead of asking to delete it', async () => {
      const { wrapper, ask } = await render({
        'GET /api/plants/:id/deletion-check': { active_beds: ['Herbs'], completed_tasks: 0 },
      });
      await deleteSage(wrapper);
      await settle();
      expect(ask).not.toHaveBeenCalled();
      expect(wrapper.find('[role=alert]').text()).toContain('Herbs');
    });

    it('mentions the completed tasks of past plantings that go with the plant', async () => {
      const { wrapper, ask } = await render({
        'GET /api/plants/:id/deletion-check': { active_beds: [], completed_tasks: 3 },
        'DELETE /api/plants/:id': undefined,
      });
      await deleteSage(wrapper);
      await settle();
      expect(ask.mock.calls[0]![0].message).toContain('3 completed tasks');
    });

    it('explains it when the plant got planted in the meantime', async () => {
      const { wrapper } = await render({
        'GET /api/plants/:id/deletion-check': { active_beds: [], completed_tasks: 0 },
        'DELETE /api/plants/:id': reply(409, { error: 'plant_in_garden', beds: ['Herbs'] }),
      });
      await deleteSage(wrapper);
      await settle();
      expect(wrapper.find('[role=alert]').text()).toContain('Herbs');
      expect(names(wrapper)).toHaveLength(3);
    });
  });

  it('shows how many cultivars you have of a plant, and finds it by their names', async () => {
    const { wrapper } = await render({
      'GET /api/cultivars': [
        { id: 'c1', plant_id: 'p3', name: 'Berggarten' },
        { id: 'c2', plant_id: 'p3', name: 'Icterina' },
      ],
    });
    const sageRow = wrapper.findAll('.list-group-item').find((r) => r.text().includes('My Sage'))!;
    expect(sageRow.find('.cultivar-count').text()).toBe('2 cultivars');
    expect(sageRow.find('.cultivar-count').attributes('title')).toBe('Berggarten, Icterina');
    expect(wrapper.findAll('.cultivar-count')).toHaveLength(1);

    await search(wrapper, 'icter');
    expect(names(wrapper)).toEqual(['My Sage']);
  });

  it('copies a built-in plant to customize it, and opens the copy', async () => {
    const copy = plant({ id: 'p7', user_id: 'me', name: 'Basil' });
    const { wrapper, router, api } = await render({ 'POST /api/plants/:id/copy': copy });
    await wrapper.find('button.clone').trigger('click');
    await settle();
    expect(api.callsTo('POST /api/plants/:id/copy')[0]).toMatchObject({
      path: '/api/plants/p2/copy',
      body: { lang: 'en' },
    });
    expect(router.currentRoute.value.path).toBe('/plants/p7');
  });

  it('shows an error when the catalog fails to load', async () => {
    const { wrapper } = await render({
      'GET /api/plants': reply(500, { error: 'internal_error' }),
    });
    expect(wrapper.find('[role=alert]').text()).toContain('Could not load plants');
  });

  describe('the web lookup', () => {
    it('is offered once at least two letters are typed', async () => {
      const { wrapper } = await render();
      expect(wrapper.find('button.lookup').exists()).toBe(false);
      await search(wrapper, 'š');
      expect(wrapper.find('button.lookup').exists()).toBe(false);
      await search(wrapper, 'ša');
      expect(wrapper.find('button.lookup').text()).toContain('ša');
    });

    it('shows what Wikipedia has, with the rank, the cultivar note and the source', async () => {
      const { wrapper, api } = await render({
        'GET /api/plant-lookup': { candidates: [candidate], cached: false },
      });
      await search(wrapper, "šanta walker's low");
      await wrapper.find('button.lookup').trigger('click');
      await settle();

      expect(api.callsTo('GET /api/plant-lookup')[0]!.query).toEqual({
        query: "šanta walker's low",
        language: 'en',
      });
      const result = wrapper.find('.lookup-results .candidate');
      expect(result.text()).toContain("Šanta Walker's Low");
      expect(result.find('.badge').text()).toBe('species');
      expect(result.find('.cultivar-note').text()).toContain("Walker's Low");
      expect(result.find('a').attributes('href')).toBe(candidate.url);
      // Not "no plant matches": the lookup's results are below.
      expect(wrapper.find('.no-matches').text()).toBeTruthy();
    });

    it('shows a spinner while the web search runs, and no empty message', async () => {
      let finish!: (v: unknown) => void;
      const { wrapper } = await render({
        'GET /api/plant-lookup': () => new Promise((resolve) => (finish = resolve)),
      });
      await search(wrapper, 'xyz');
      await wrapper.find('button.lookup').trigger('click');
      await settle();
      expect(wrapper.find('.lookup-loading').text()).toContain('Searching Wikipedia');
      expect(wrapper.find('button.lookup').attributes('aria-busy')).toBe('true');
      expect(wrapper.find('.no-matches').exists()).toBe(false);
      finish({ candidates: [], cached: false });
      await settle();
      expect(wrapper.find('.lookup-loading').exists()).toBe(false);
      expect(wrapper.find('.no-results').exists()).toBe(true);
    });

    it('looks up on Enter in the search box too', async () => {
      const { wrapper, api } = await render({
        'GET /api/plant-lookup': { candidates: [], cached: true },
      });
      await search(wrapper, 'kale');
      await wrapper.find('#plant-search').trigger('keydown', { key: 'Enter' });
      await settle();
      expect(api.callsTo('GET /api/plant-lookup')).toHaveLength(1);
    });

    it('pre-fills the form from a result, and saves only after the user picks the sun', async () => {
      const created = plant({ id: 'p8', user_id: 'me', name: candidate.name });
      const { wrapper, api } = await render({
        'GET /api/plant-lookup': { candidates: [candidate], cached: false },
        'POST /api/plants': created,
        'POST /api/plants/:id/photos': { id: 'ph1' },
      });
      await search(wrapper, 'šanta');
      await wrapper.find('button.lookup').trigger('click');
      await settle();
      await wrapper.find('.lookup-results button.use').trigger('click');

      expect((wrapper.find('#new-plant-name').element as HTMLInputElement).value).toBe(
        candidate.name,
      );
      expect((wrapper.find('#new-plant-species').element as HTMLInputElement).value).toBe(
        candidate.latin_name,
      );
      expect((wrapper.find('#new-plant-notes').element as HTMLTextAreaElement).value).toContain(
        candidate.description,
      );
      expect(wrapper.find('.prefill-notice').exists()).toBe(true);

      await wrapper.find('form.add-plant-form').trigger('submit');
      expect(api.callsTo('POST /api/plants')).toHaveLength(0); // no sun yet
      await wrapper.find('#new-plant-sun').setValue('full_sun');
      await wrapper.find('form.add-plant-form').trigger('submit');
      await settle();

      expect(api.callsTo('POST /api/plants')[0]!.body).toMatchObject({
        name: candidate.name,
        species: candidate.latin_name,
        source_url: candidate.url,
      });
      // The article's picture becomes the plant's photo, with its credit.
      expect(api.callsTo('POST /api/plants/:id/photos')[0]).toMatchObject({
        path: '/api/plants/p8/photos',
        body: {
          kind: 'wikimedia',
          url: candidate.image!.url,
          attribution: {
            author: 'Jane Doe',
            license: 'CC BY-SA 4.0',
            licenseUrl: candidate.image!.licenseUrl,
            sourceUrl: candidate.image!.sourceUrl,
          },
        },
      });
    });

    it('clears the pre-filled fields on request', async () => {
      const { wrapper } = await render({
        'GET /api/plant-lookup': { candidates: [candidate], cached: false },
      });
      await search(wrapper, 'šanta');
      await wrapper.find('button.lookup').trigger('click');
      await settle();
      await wrapper.find('.lookup-results button.use').trigger('click');
      await wrapper.find('.prefill-notice button').trigger('click');
      expect(wrapper.find('.prefill-notice').exists()).toBe(false);
      expect(wrapper.find('#new-plant-species').exists()).toBe(false);
    });

    describe('care data from Perenual', () => {
      const useResult = async (care: Endpoint, careAvailable = true) => {
        const rendered = await render({
          'GET /api/plant-lookup': {
            candidates: [candidate],
            cached: false,
            care_available: careAvailable,
          },
          'GET /api/plant-lookup/care': care,
          'POST /api/plants': plant({ id: 'p8', user_id: 'me', name: candidate.name }),
          'POST /api/plants/:id/photos': { id: 'ph1' },
        });
        await search(rendered.wrapper, 'šanta');
        await rendered.wrapper.find('button.lookup').trigger('click');
        await settle();
        await rendered.wrapper.find('.lookup-results button.use').trigger('click');
        await settle();
        return rendered;
      };
      const value = (w: VueWrapper, selector: string) =>
        (w.find(selector).element as HTMLInputElement).value;
      const setSwitch = async (w: VueWrapper, on: boolean) => {
        await w.find('#new-plant-use-care').setValue(on);
        await settle();
      };

      it('asks nothing until the switch is turned on', async () => {
        const { wrapper, api } = await useResult({
          available: true,
          care: catmintCare,
          cached: false,
        });
        const toggle = wrapper.find('#new-plant-use-care');
        expect((toggle.element as HTMLInputElement).checked).toBe(false);
        expect(wrapper.find('label[for=new-plant-use-care]').text()).toBe(
          'Use data from Perenual to fill',
        );
        expect(api.callsTo('GET /api/plant-lookup/care')).toHaveLength(0);
        expect(value(wrapper, '#new-plant-sun')).toBe('');
      });

      it('fills in sun, watering, type and seasons once on, and saves them', async () => {
        const { wrapper, api } = await useResult({
          available: true,
          care: catmintCare,
          cached: false,
        });
        await setSwitch(wrapper, true);
        expect(api.callsTo('GET /api/plant-lookup/care')[0]!.query).toEqual({
          latin_name: candidate.latin_name,
        });
        expect(value(wrapper, '#new-plant-sun')).toBe('full_sun');
        expect(value(wrapper, '#new-plant-watering')).toBe('7');
        expect(wrapper.find('.care-found').text()).toContain('for the species Nepeta racemosa');
        expect(wrapper.find('.care-found a').attributes('href')).toBe('https://perenual.com');
        // The sun is chosen already, so the notice no longer asks for it.
        expect(wrapper.find('.prefill-notice').text()).not.toContain('sun');

        await wrapper.find('form.add-plant-form').trigger('submit');
        await settle();
        expect(api.callsTo('POST /api/plants')[0]!.body).toMatchObject({
          sun_requirements: 'full_sun',
          watering_frequency_days: 7,
          life_cycle: 'perennial',
          growth_form: 'herbaceous',
          flowering_months: [6, 7, 8],
          harvest_months: [],
        });
      });

      it('asks by the Latin name as edited, and not without one', async () => {
        const { wrapper, api } = await useResult({ available: true, care: null, cached: false });
        await wrapper.find('#new-plant-species').setValue('Nepeta × faassenii');
        await setSwitch(wrapper, true);
        expect(api.callsTo('GET /api/plant-lookup/care')[0]!.query).toEqual({
          latin_name: 'Nepeta × faassenii',
        });
        await setSwitch(wrapper, false);
        await wrapper.find('#new-plant-species').setValue('  ');
        expect(wrapper.find('#new-plant-use-care').attributes('disabled')).toBeDefined();
      });

      it('turning it off keeps what was filled in', async () => {
        const { wrapper } = await useResult({ available: true, care: catmintCare, cached: false });
        await setSwitch(wrapper, true);
        await setSwitch(wrapper, false);
        expect(value(wrapper, '#new-plant-sun')).toBe('full_sun');
        expect(value(wrapper, '#new-plant-watering')).toBe('7');
      });

      it('keeps a choice made while it loads, with a small loader meanwhile', async () => {
        let finish!: (v: unknown) => void;
        const { wrapper } = await useResult(() => new Promise((resolve) => (finish = resolve)));
        await setSwitch(wrapper, true);
        expect(wrapper.find('.care-loading').text()).toContain('Looking up care on Perenual');
        await wrapper.find('#new-plant-sun').setValue('partial_shade');
        finish({ available: true, care: catmintCare, cached: false });
        await settle();
        expect(wrapper.find('.care-loading').exists()).toBe(false);
        expect(value(wrapper, '#new-plant-sun')).toBe('partial_shade');
        expect(value(wrapper, '#new-plant-watering')).toBe('7');
      });

      it('ignores an answer that comes after the switch was turned off, or the pre-fill cleared', async () => {
        let finish!: (v: unknown) => void;
        const { wrapper } = await useResult(() => new Promise((resolve) => (finish = resolve)));
        await setSwitch(wrapper, true);
        await setSwitch(wrapper, false);
        expect(wrapper.find('.care-loading').exists()).toBe(false);
        finish({ available: true, care: catmintCare, cached: false });
        await settle();
        expect(value(wrapper, '#new-plant-sun')).toBe('');

        await setSwitch(wrapper, true);
        await wrapper.find('.prefill-notice button').trigger('click');
        finish({ available: true, care: catmintCare, cached: false });
        await settle();
        expect(value(wrapper, '#new-plant-sun')).toBe('');
        expect(wrapper.find('.care-found').exists()).toBe(false);
      });

      it('has no switch without a Perenual key', async () => {
        const { wrapper, api } = await useResult(
          { available: false, care: null, cached: false },
          false,
        );
        expect(wrapper.find('#new-plant-use-care').exists()).toBe(false);
        expect(wrapper.find('[class*="care-"]').exists()).toBe(false);
        expect(api.callsTo('GET /api/plant-lookup/care')).toHaveLength(0);
      });

      it('says when Perenual has no data, failed, or is out of requests for today', async () => {
        const none = await useResult({ available: true, care: null, cached: true });
        await setSwitch(none.wrapper, true);
        expect(none.wrapper.find('.care-none').text()).toContain('no care data');
        none.wrapper.unmount();

        vi.spyOn(console, 'error').mockImplementation(() => {});
        const limit = await useResult(reply(502, { error: 'lookup_limit' }));
        await setSwitch(limit.wrapper, true);
        expect(limit.wrapper.find('.care-error').text()).toContain('used up');
        limit.wrapper.unmount();

        const failed = await useResult(reply(502, { error: 'lookup_failed' }));
        await setSwitch(failed.wrapper, true);
        expect(failed.wrapper.find('.care-error').text()).toContain('couldn’t be loaded');
      });
    });

    describe('a cultivar of a plant you have', () => {
      const lavender = plant({ id: 'p9', name: 'Lavender', species: 'Lavandula angustifolia' });
      const hidcote: PlantCandidate = {
        ...candidate,
        wikidata_id: 'Q1',
        name: 'Levandule Hidcote',
        latin_name: "Lavandula angustifolia 'Hidcote'",
        rank: 'species',
        cultivar: 'Hidcote',
        article_title: 'Levandule lékařská',
        description: 'Levandule lékařská je…',
        url: 'https://cs.wikipedia.org/wiki/Levandule',
      };

      async function lookUp(result: PlantCandidate, extra: Record<string, Endpoint> = {}) {
        const rendered = await render(
          {
            'GET /api/plant-lookup': { candidates: [result, candidate], cached: false },
            'POST /api/plants/:id/cultivars': {
              id: 'c1',
              plant_id: 'p9',
              name: 'Hidcote',
              notes: null,
              source_url: null,
              created_at: '2026-12-01T10:00:00Z',
            },
            'POST /api/plants/:id/photos': { id: 'ph1' },
            ...extra,
          },
          [...plants, lavender],
        );
        await search(rendered.wrapper, 'levandule hidcote');
        await rendered.wrapper.find('button.lookup').trigger('click');
        await settle();
        return rendered;
      }

      it('adds it as a cultivar of that plant, with just its name, and opens the plant', async () => {
        const { wrapper, api, router } = await lookUp(hidcote);
        const buttons = wrapper.findAll('.lookup-results button.add-as-cultivar');
        expect(buttons).toHaveLength(1); // not for the catmint, which isn't in the catalog
        expect(buttons[0]!.text()).toBe('Add as a cultivar of Lavender');
        await buttons[0]!.trigger('click');

        const form = wrapper.find('form.cultivar-form');
        expect((form.find('#cultivar-name').element as HTMLInputElement).value).toBe('Hidcote');
        // The article is about the species: its text and link stay out of the cultivar.
        expect((form.find('#cultivar-notes').element as HTMLTextAreaElement).value).toBe('');
        expect((form.find('#cultivar-source').element as HTMLInputElement).value).toBe('');
        await form.trigger('submit');
        await settle();

        expect(api.callsTo('POST /api/plants/:id/cultivars')[0]).toMatchObject({
          path: '/api/plants/p9/cultivars',
          body: { name: 'Hidcote', notes: null, source_url: null },
        });
        expect(api.callsTo('POST /api/plants/:id/photos')).toHaveLength(0);
        expect(router.currentRoute.value.path).toBe('/plants/p9');
      });

      it('brings the text, link and picture of an article about the cultivar', async () => {
        const munstead: PlantCandidate = {
          ...hidcote,
          name: 'Munstead',
          latin_name: "Lavandula angustifolia 'Munstead'",
          rank: 'cultivar',
          cultivar: null,
          article_title: 'Munstead',
          description: 'Munstead je kultivar levandule.',
          url: 'https://en.wikipedia.org/wiki/Munstead',
        };
        const { wrapper, api } = await lookUp(munstead);
        await wrapper.find('.lookup-results button.add-as-cultivar').trigger('click');
        const form = wrapper.find('form.cultivar-form');
        expect((form.find('#cultivar-name').element as HTMLInputElement).value).toBe('Munstead');
        expect((form.find('#cultivar-notes').element as HTMLTextAreaElement).value).toContain(
          'Munstead je kultivar levandule.',
        );
        expect((form.find('#cultivar-source').element as HTMLInputElement).value).toBe(
          munstead.url,
        );
        await form.trigger('submit');
        await settle();
        expect(api.callsTo('POST /api/plants/:id/photos')[0]).toMatchObject({
          path: '/api/plants/p9/photos',
          body: { kind: 'wikimedia', url: candidate.image!.url, cultivar_id: 'c1' },
        });
      });
    });

    it("says when Samwise's server can't be reached, or Wikipedia failed", async () => {
      const { wrapper } = await render();
      vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
      await search(wrapper, 'kale');
      await wrapper.find('button.lookup').trigger('click');
      await settle();
      expect(wrapper.find('.lookup-error').text()).toContain('couldn’t be reached');

      fakeApi({ 'GET /api/plant-lookup': reply(502, { error: 'lookup_failed' }) });
      await wrapper.find('button.lookup').trigger('click');
      await settle();
      expect(wrapper.find('.lookup-error').text()).toContain('search on Wikipedia failed');
    });
  });

  it('shows each plant’s main photo as a thumbnail, and a placeholder without one', async () => {
    const photo = { plant_id: 'p2', display_url: 'https://example.com/basil.jpg' } as PlantPhoto;
    const { wrapper } = await render({ 'GET /api/photos/main': [photo] });
    const thumbs = wrapper.findAll('.catalog-thumb');
    expect(thumbs[0]!.find('img').attributes('src')).toBe('https://example.com/basil.jpg');
    expect(thumbs[1]!.find('img').exists()).toBe(false);

    await thumbs[0]!.find('img').trigger('error');
    expect(wrapper.findAll('.catalog-thumb')[0]!.find('img').exists()).toBe(false);
  });

  it('still lists the plants when the photos can’t be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { wrapper } = await render({ 'GET /api/photos/main': reply(500, { error: 'x' }) });
    expect(names(wrapper)).toHaveLength(3);
  });
});
