// The plant page and its photos. Ports of the Angular app's plant-detail.component.spec.ts
// and plant-photos.component.spec.ts, with the API faked behind fetch.
import type { CareRule, Cultivar, Plant, PlantCandidate, PlantPhoto } from '@samwise/shared';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useConfirm, type ConfirmOptions } from '../core/confirm/confirm';
import { UnreadableImageError } from '../core/image-resize';
import { fakeApi, mountPage, reply, settle, type Endpoint } from '../test-utils';
import { plant } from './fixtures';
import PlantDetailView from './PlantDetailView.vue';

// Uploads skip the browser's shrinking (no canvas in jsdom); "heic" files can't be read.
vi.mock('../core/image-resize', async (original) => {
  const actual = await original<typeof import('../core/image-resize')>();
  return {
    ...actual,
    shrinkImage: (file: File) =>
      file.name?.endsWith('.heic')
        ? Promise.reject(new actual.UnreadableImageError())
        : Promise.resolve(new Blob(['jpeg'], { type: 'image/jpeg' })),
  };
});

const rule = (overrides: Partial<CareRule>): CareRule => ({
  id: 'r1',
  plant_id: 'p1',
  task_type: 'seed_start',
  timing_type: 'offset_from_planting',
  offset_days: 0,
  recurrence_days: null,
  month: null,
  month_part: null,
  months: [],
  season: null,
  notes: null,
  notes_cs: null,
  ...overrides,
});

const builtIn = plant({
  id: 'p1',
  name: 'Tomato',
  species: 'Solanum lycopersicum',
  life_cycle: 'annual',
  uses: ['vegetable'],
  flowering_months: [6, 7],
  harvest_months: [7, 8, 9],
});
const own = plant({
  id: 'p2',
  user_id: 'me',
  name: 'Catmint',
  species: "Nepeta racemosa 'Walker's Low'",
  life_cycle: 'perennial',
  flowering_months: [5, 6, 7, 8, 9],
});

const builtInRules = [
  rule({
    id: 'r3',
    task_type: 'fertilize',
    timing_type: 'recurring',
    offset_days: null,
    recurrence_days: 14,
  }),
  rule({ id: 'r2', task_type: 'harvest', offset_days: 75 }),
  rule({ id: 'r1', task_type: 'seed_start', offset_days: 0 }),
];

async function render(p: Plant, rules: CareRule[] = [], extra: Record<string, Endpoint> = {}) {
  const api = fakeApi({
    'GET /api/plants/:id': p,
    'GET /api/plants/:id/care-rules': () => rules,
    'GET /api/plants/:id/photos': [],
    'GET /api/plants/:id/cultivars': [],
    'GET /api/photos/main/cultivars': [],
    ...extra,
  });
  const routes = [
    { path: '/plants', component: { template: '<div class="catalog" />' } },
    { path: '/plants/:id', component: PlantDetailView, props: true },
  ];
  const { wrapper, router } = await mountPage(
    { template: '<RouterView />' },
    { routes, path: `/plants/${p.id}`, user: { id: 'me', email: 'a@example.com' } },
  );
  const ask = vi.fn<(o: ConfirmOptions) => Promise<boolean>>().mockResolvedValue(true);
  useConfirm().ask = ask;
  await settle();
  return { wrapper, router, api, ask };
}

const ruleTexts = (w: VueWrapper) =>
  w.findAll('.care-rules .list-group-item').map((li) => li.text().replace(/\s+/g, ' ').trim());

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('PlantDetailView', () => {
  it('shows a built-in plant read-only, with its rules in timeline order', async () => {
    const { wrapper } = await render(builtIn, builtInRules);
    expect(wrapper.find('h1').text()).toBe('Tomato');
    expect(wrapper.text()).toContain('Solanum lycopersicum');
    expect(ruleTexts(wrapper)).toEqual([
      'Seed start — on planting day',
      'Harvest — 75 days after planting',
      'Fertilize — every 14 days',
    ]);
    expect(wrapper.find('button.edit').exists()).toBe(false);
    expect(wrapper.find('button.add-rule').exists()).toBe(false);
    expect(wrapper.find('button.delete-rule').exists()).toBe(false);
    expect(wrapper.find('button.delete-plant').exists()).toBe(false);
    expect(wrapper.find('button.clone').exists()).toBe(true);
    // Copying it takes your cultivars along: the note says so before you do.
    expect(wrapper.find('.care-rules .card-footer').text()).toContain('moves your cultivars');
  });

  it('shows what kind of plant it is as chips, and when it flowers on a strip', async () => {
    const { wrapper } = await render(builtIn, []);
    expect(wrapper.find('.life-cycle-chip').text()).toBe('annual');
    expect(wrapper.find('.use-chip').text()).toBe('vegetable');
    expect(wrapper.find('dd.flowering').text()).toContain('June to July');
    expect(wrapper.find('dd.harvest').text()).toContain('July to September');
    expect(wrapper.findAll('dd.harvest .month.on').map((m) => m.text())).toEqual([
      '7.',
      '8.',
      '9.',
    ]);
  });

  it('copies a built-in plant and opens the copy', async () => {
    const { wrapper, router, api } = await render(builtIn, [], {
      'POST /api/plants/:id/copy': { ...own, id: 'p9' },
    });
    await wrapper.find('button.clone').trigger('click');
    await settle();
    expect(api.callsTo('POST /api/plants/:id/copy')[0]!.path).toBe('/api/plants/p1/copy');
    expect(router.currentRoute.value.path).toBe('/plants/p9');
  });

  describe('care rules of your own plant', () => {
    const openDialog = async (w: VueWrapper) => {
      await w.find('button.add-rule').trigger('click');
      return w.find('form.rule-form');
    };

    it('adds rules in a dialog from the + of the rules card, then closes it', async () => {
      const rules: CareRule[] = [];
      const { wrapper, api } = await render(own, rules, {
        'POST /api/plants/:id/care-rules': ({ body }) => {
          const added = rule({ id: 'new', ...(body as object) });
          rules.push(added);
          return added;
        },
      });
      const form = await openDialog(wrapper);
      expect(wrapper.find('[role=dialog] .modal-title').text()).toBe('Add a care rule');
      await form.find('#rule-task').setValue('transplant');
      await form.find('#rule-offset').setValue('21');
      await form.trigger('submit');
      await settle();

      expect(api.callsTo('POST /api/plants/:id/care-rules')[0]!.body).toEqual({
        task_type: 'transplant',
        timing_type: 'offset_from_planting',
        offset_days: 21,
        recurrence_days: null,
        month: null,
        month_part: null,
        months: [],
        season: null,
        notes: null,
      });
      expect(wrapper.find('[role=dialog]').exists()).toBe(false);
      expect(ruleTexts(wrapper)[0]).toBe('Transplant — 21 days after planting');
    });

    it('adds a recurring rule limited to months picked on the strip', async () => {
      const { wrapper, api } = await render(own, [], {
        'POST /api/plants/:id/care-rules': rule({}),
      });
      const form = await openDialog(wrapper);
      await form.find('#rule-timing').setValue('recurring');
      await form.find('#rule-recurrence').setValue('7');
      for (const month of ['May', 'April']) {
        await form.find(`.rule-months-picker button[aria-label="${month}"]`).trigger('click');
      }
      await form.trigger('submit');
      await settle();
      expect(api.callsTo('POST /api/plants/:id/care-rules')[0]!.body).toMatchObject({
        timing_type: 'recurring',
        recurrence_days: 7,
        offset_days: null,
        months: [4, 5],
        season: null,
      });
    });

    it("lets a repeating rule follow the plant's season instead, offering only seasons it has", async () => {
      const { wrapper, api } = await render(own, [], {
        'POST /api/plants/:id/care-rules': rule({}),
      });
      const form = await openDialog(wrapper);
      await form.find('#rule-timing').setValue('recurring');
      await form.find('#rule-recurrence').setValue('3');
      // Catmint has flowering months but no harvest.
      expect(form.findAll('button.rule-season').map((b) => b.classes())).toHaveLength(1);
      const flowering = form.find('button.rule-season-flowering');
      await flowering.trigger('click');
      expect(flowering.attributes('aria-pressed')).toBe('true');
      expect(form.find('.rule-months-picker').exists()).toBe(false);
      await flowering.trigger('click'); // lets go of it again
      expect(form.find('.rule-months-picker').exists()).toBe(true);
      await flowering.trigger('click');
      await form.trigger('submit');
      await settle();
      expect(api.callsTo('POST /api/plants/:id/care-rules')[0]!.body).toMatchObject({
        months: [],
        season: 'flowering',
      });
    });

    it('adds a yearly rule for the end of a month', async () => {
      const { wrapper, api } = await render(own, [], {
        'POST /api/plants/:id/care-rules': rule({}),
      });
      const form = await openDialog(wrapper);
      await form.find('#rule-task').setValue('cut_back');
      await form.find('#rule-timing').setValue('yearly');
      await form.trigger('submit');
      expect(form.find('[role=alert]').exists()).toBe(true); // the month is required
      await form.find('#rule-month').setValue('10');
      await form.find('#month-part-late').setValue(true);
      await form.trigger('submit');
      await settle();
      expect(api.callsTo('POST /api/plants/:id/care-rules')[0]!.body).toMatchObject({
        task_type: 'cut_back',
        timing_type: 'yearly',
        month: 10,
        month_part: 'late',
        offset_days: null,
      });
    });

    it('shows a validation error for a rule without days', async () => {
      const { wrapper, api } = await render(own, []);
      const form = await openDialog(wrapper);
      await form.trigger('submit');
      expect(form.find('[role=alert]').exists()).toBe(true);
      expect(api.callsTo('POST /api/plants/:id/care-rules')).toHaveLength(0);
    });

    it('closing the dialog drops what was typed', async () => {
      const { wrapper } = await render(own, []);
      let form = await openDialog(wrapper);
      await form.find('#rule-offset').setValue('5');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await settle();
      expect(wrapper.find('[role=dialog]').exists()).toBe(false);
      form = await openDialog(wrapper);
      expect((form.find('#rule-offset').element as HTMLInputElement).value).toBe('');
    });

    it('describes repeating and yearly rules, yearly ones last by month', async () => {
      const { wrapper } = await render(own, [
        rule({
          id: 'y',
          task_type: 'cut_back',
          timing_type: 'yearly',
          offset_days: null,
          month: 3,
          month_part: 'early',
        }),
        rule({
          id: 'm',
          task_type: 'deadhead',
          timing_type: 'recurring',
          offset_days: null,
          recurrence_days: 7,
          months: [6, 7, 8],
        }),
        rule({
          id: 's',
          task_type: 'fertilize',
          timing_type: 'recurring',
          offset_days: null,
          recurrence_days: 14,
          season: 'flowering',
        }),
      ]);
      expect(ruleTexts(wrapper)).toEqual([
        'Deadhead — every 7 days (June to August)',
        'Fertilize — every 14 days during flowering',
        'Cut back — every year in early March',
      ]);
    });

    it('deletes a rule, and saves its notes (replacing the rule)', async () => {
      const rules = [rule({ id: 'r1', notes: null })];
      const { wrapper, api } = await render(own, rules, {
        'DELETE /api/care-rules/:id': () => {
          rules.length = 0;
          return undefined;
        },
        'PUT /api/care-rules/:id': ({ body }) => Object.assign(rules[0]!, body),
      });
      const notes = wrapper.find('.list-group-item input');
      await notes.setValue(' Sow under glass ');
      await notes.trigger('change');
      await settle();
      expect(api.callsTo('PUT /api/care-rules/:id')[0]).toMatchObject({
        path: '/api/care-rules/r1',
        body: {
          task_type: 'seed_start',
          timing_type: 'offset_from_planting',
          offset_days: 0,
          notes: 'Sow under glass',
        },
      });

      await wrapper.find('button.delete-rule').trigger('click');
      await settle();
      expect(api.callsTo('DELETE /api/care-rules/:id')[0]!.path).toBe('/api/care-rules/r1');
      expect(wrapper.text()).toContain('No care rules yet');
    });
  });

  describe('editing your own plant', () => {
    it('edits every field, including the seasons and a source link', async () => {
      const { wrapper, api } = await render(own, [], {
        'PATCH /api/plants/:id': ({ body }) => ({ ...own, ...(body as object) }),
      });
      await wrapper.find('button.edit').trigger('click');
      const form = wrapper.find('form.plant-form');
      await form.find('#plant-name').setValue(' Catmint Walker ');
      await form.find('#plant-sun').setValue('partial_shade');
      await form.find('#plant-watering').setValue('7');
      await form.find('.harvest-picker button[aria-label="August"]').trigger('click');
      await form.find('.flowering-picker button[aria-label="September"]').trigger('click'); // off
      await form.find('#plant-source').setValue('https://www.loukykvet.cz/santa');
      await form.find('#plant-use-herb').setValue(true);
      await form.trigger('submit');
      await settle();

      expect(api.callsTo('PATCH /api/plants/:id')[0]!.body).toEqual({
        name: 'Catmint Walker',
        species: "Nepeta racemosa 'Walker's Low'",
        sun_requirements: 'partial_shade',
        watering_frequency_days: 7,
        flowering_months: [5, 6, 7, 8],
        harvest_months: [8],
        notes: null,
        source_url: 'https://www.loukykvet.cz/santa',
        life_cycle: 'perennial',
        growth_form: null,
        uses: ['herb'],
      });
      expect(wrapper.find('form.plant-form').exists()).toBe(false);
      expect(wrapper.find('h1').text()).toBe('Catmint Walker');
      expect(wrapper.find('a.source-link').text()).toBe('www.loukykvet.cz');
    });

    it('clears and disables the life cycle when the plant is a shrub or a tree', async () => {
      const { wrapper } = await render(own, []);
      await wrapper.find('button.edit').trigger('click');
      await wrapper.find('#plant-growth-form').setValue('shrub');
      const lifeCycle = wrapper.find('#plant-life-cycle');
      expect((lifeCycle.element as HTMLSelectElement).disabled).toBe(true);
      expect((lifeCycle.element as HTMLSelectElement).value).toBe('');
      expect(wrapper.text()).toContain('no life cycle');
    });

    it('keeps the form open with a message when the input is invalid, and cancels without saving', async () => {
      const { wrapper, api } = await render(own, []);
      await wrapper.find('button.edit').trigger('click');
      await wrapper.find('#plant-name').setValue(' ');
      await wrapper.find('form.plant-form').trigger('submit');
      expect(wrapper.find('form.plant-form [role=alert]').exists()).toBe(true);
      await wrapper.find('button.cancel').trigger('click');
      expect(wrapper.find('form.plant-form').exists()).toBe(false);
      expect(api.callsTo('PATCH /api/plants/:id')).toHaveLength(0);
    });
  });

  describe('deleting your own plant', () => {
    it('deletes it from the trash icon, after confirmation, and returns to the catalog', async () => {
      const { wrapper, router, api, ask } = await render(own, [], {
        'GET /api/plants/:id/deletion-check': { active_beds: [], completed_tasks: 0 },
        'DELETE /api/plants/:id': undefined,
      });
      await wrapper.find('button.delete-plant').trigger('click');
      await settle();
      expect(ask).toHaveBeenCalledOnce();
      expect(api.callsTo('DELETE /api/plants/:id')[0]!.path).toBe('/api/plants/p2');
      expect(router.currentRoute.value.path).toBe('/plants');
    });

    it('keeps the plant when the deletion is cancelled', async () => {
      const { wrapper, router, api, ask } = await render(own, [], {
        'GET /api/plants/:id/deletion-check': { active_beds: [], completed_tasks: 0 },
      });
      ask.mockResolvedValue(false);
      await wrapper.find('button.delete-plant').trigger('click');
      await settle();
      expect(api.callsTo('DELETE /api/plants/:id')).toHaveLength(0);
      expect(router.currentRoute.value.path).toBe('/plants/p2');
    });

    it('says which bed the plant is in instead of asking to delete it', async () => {
      const { wrapper, ask } = await render(own, [], {
        'GET /api/plants/:id/deletion-check': { active_beds: ['Herbs'], completed_tasks: 0 },
      });
      await wrapper.find('button.delete-plant').trigger('click');
      await settle();
      expect(ask).not.toHaveBeenCalled();
      expect(wrapper.find('[role=alert]').text()).toContain('Herbs');
    });
  });

  it('shows an error when the plant can’t be loaded', async () => {
    const { wrapper } = await render(builtIn, [], {
      'GET /api/plants/:id': reply(404, { error: 'not_found' }),
    });
    expect(wrapper.find('[role=alert]').exists()).toBe(true);
    expect(wrapper.find('h1').exists()).toBe(false);
  });
});

// --- Photos ----------------------------------------------------------------------------------

const photo = (overrides: Partial<PlantPhoto>): PlantPhoto => ({
  id: 'ph1',
  plant_id: 'p2',
  kind: 'upload',
  url: null,
  attribution: null,
  is_main: false,
  created_at: '2026-11-01T10:00:00Z',
  display_url: '/api/photos/ph1/file',
  cultivar_id: null,
  ...overrides,
});
const wikimedia = photo({
  id: 'ph1',
  kind: 'wikimedia',
  url: 'https://upload.wikimedia.org/nepeta.jpg',
  display_url: 'https://upload.wikimedia.org/nepeta.jpg',
  is_main: true,
  attribution: {
    author: 'Jane Doe',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Nepeta.jpg',
  },
});
const upload = photo({ id: 'ph2' });

describe('PlantPhotos', () => {
  async function renderPhotos(photos: PlantPhoto[], extra: Record<string, Endpoint> = {}) {
    const state = { photos };
    const result = await render(own, [], {
      'GET /api/plants/:id/photos': () => state.photos,
      ...extra,
    });
    return { ...result, state, figure: () => result.wrapper.find('figure.plant-photos') };
  }

  it('shows a placeholder when there is no photo', async () => {
    const { figure } = await renderPhotos([]);
    expect(figure().find('.no-photo').exists()).toBe(true);
    expect(figure().find('button.delete-photo').exists()).toBe(false);
  });

  it('shows the main photo large with its Wikimedia credit, and the others as thumbnails', async () => {
    const { figure } = await renderPhotos([wikimedia, upload]);
    expect(figure().find('img.main-photo').attributes('src')).toBe(wikimedia.display_url);
    const credit = figure().find('.credit').text().replace(/\s+/g, ' ');
    expect(credit).toContain('Jane Doe');
    expect(credit).toContain('CC BY-SA 4.0');
    expect(credit).toContain('Wikimedia Commons');
    expect(figure().findAll('.thumbs button')).toHaveLength(2);
  });

  it('views another photo, makes it the main one, or deletes it after confirmation', async () => {
    const { figure, api, ask, state } = await renderPhotos([wikimedia, upload], {
      'PUT /api/photos/:id/main': undefined,
      'DELETE /api/photos/:id': () => {
        state.photos = [wikimedia];
        return undefined;
      },
    });
    await figure().findAll('.thumbs button')[1]!.trigger('click');
    expect(figure().find('img.main-photo').attributes('src')).toBe(upload.display_url);
    await figure().find('button.set-main').trigger('click');
    await settle();
    expect(api.callsTo('PUT /api/photos/:id/main')[0]!.path).toBe('/api/photos/ph2/main');

    await figure().find('button.delete-photo').trigger('click');
    await settle();
    expect(ask).toHaveBeenCalledOnce();
    expect(api.callsTo('DELETE /api/photos/:id')[0]!.path).toBe('/api/photos/ph2');
    expect(figure().findAll('.thumbs button')).toHaveLength(0);
  });

  it('shows only the plant’s own photos, not its cultivars’', async () => {
    const hidcote = photo({
      id: 'ph3',
      is_main: true,
      cultivar_id: 'c0000000-0000-0000-0000-000000000001',
      display_url: 'https://example.com/hidcote.jpg',
    });
    const { figure } = await renderPhotos([wikimedia, hidcote, upload]);
    expect(figure().find('img.main-photo').attributes('src')).toBe(wikimedia.display_url);
    expect(figure().findAll('.thumbs button')).toHaveLength(2);
    expect(figure().html()).not.toContain('hidcote.jpg');
  });

  it('says so when a linked picture can’t be loaded', async () => {
    const { figure } = await renderPhotos([
      photo({ kind: 'link', url: 'https://gone.example/x.jpg' }),
    ]);
    await figure().find('img.main-photo').trigger('error');
    expect(figure().find('.broken-note').exists()).toBe(true);
  });

  async function openDialog(wrapper: VueWrapper) {
    await wrapper.find('button.add-photo').trigger('click');
    return wrapper.find('form.photo-form');
  }

  function chooseFiles(form: ReturnType<VueWrapper['find']>, names: string[]) {
    const input = form.find('#photo-files').element as HTMLInputElement;
    const files = names.map((n) => new File(['x'], n, { type: 'image/jpeg' }));
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    return form.find('#photo-files').trigger('change');
  }

  it('uploads the chosen photos one by one (shrunk, as JPEG), then closes', async () => {
    const { wrapper, api } = await renderPhotos([], {
      'POST /api/plants/:id/photos/upload': upload,
    });
    const form = await openDialog(wrapper);
    await chooseFiles(form, ['a.jpg', 'b.jpg']);
    await form.trigger('submit');
    await settle();
    const uploads = api.callsTo('POST /api/plants/:id/photos/upload');
    expect(uploads).toHaveLength(2);
    expect((uploads[0]!.body as Blob).type).toBe('image/jpeg');
    expect(wrapper.find('[role=dialog]').exists()).toBe(false);
  });

  it('explains a picture the browser can’t read, keeping the dialog open', async () => {
    const { wrapper } = await renderPhotos([]);
    const form = await openDialog(wrapper);
    await chooseFiles(form, ['IMG_1.heic']);
    await form.trigger('submit');
    await settle();
    expect(wrapper.find('form.photo-form [role=alert]').text()).toContain('IMG_1.heic');
    expect(new UnreadableImageError()).toBeInstanceOf(Error);
  });

  it('adds a link, and refuses something that isn’t a web address', async () => {
    const { wrapper, api } = await renderPhotos([], { 'POST /api/plants/:id/photos': photo({}) });
    const form = await openDialog(wrapper);
    await form.find('#photo-source-link').setValue(true);
    await form.find('#photo-link').setValue('not a link');
    await form.trigger('submit');
    expect(form.find('[role=alert]').exists()).toBe(true);
    await form.find('#photo-link').setValue('https://example.com/catmint.jpg');
    await form.trigger('submit');
    await settle();
    expect(api.callsTo('POST /api/plants/:id/photos')[0]!.body).toEqual({
      kind: 'link',
      url: 'https://example.com/catmint.jpg',
    });
    expect(wrapper.find('[role=dialog]').exists()).toBe(false);
  });

  it('finds pictures on Wikipedia by the Latin name and adds the chosen one', async () => {
    const found: PlantCandidate = {
      wikidata_id: 'Q1',
      name: 'Šanta hroznovitá',
      latin_name: 'Nepeta racemosa',
      rank: 'species',
      cultivar: null,
      article_title: 'Šanta hroznovitá',
      description: '…',
      url: 'https://cs.wikipedia.org/wiki/x',
      language: 'en',
      image: {
        url: 'https://upload.wikimedia.org/n.jpg',
        author: null,
        license: 'CC0',
        licenseUrl: null,
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:N.jpg',
      },
    };
    const { wrapper, api } = await renderPhotos([], {
      'GET /api/plant-lookup': {
        candidates: [found, { ...found, wikidata_id: 'Q2', image: null }],
        cached: false,
      },
      'POST /api/plants/:id/photos': photo({}),
    });
    const form = await openDialog(wrapper);
    await form.find('#photo-source-wikipedia').setValue(true);
    await settle();
    expect(api.callsTo('GET /api/plant-lookup')[0]!.query.query).toBe('Nepeta racemosa');
    expect(form.findAll('.wiki-candidate')).toHaveLength(1); // only those with a picture
    await form.find('.wiki-candidate button.use').trigger('click');
    await settle();
    expect(api.callsTo('POST /api/plants/:id/photos')[0]!.body).toMatchObject({
      kind: 'wikimedia',
      url: 'https://upload.wikimedia.org/n.jpg',
    });
  });

  it('says when Wikipedia has no picture', async () => {
    const { wrapper } = await renderPhotos([], {
      'GET /api/plant-lookup': { candidates: [], cached: false },
    });
    const form = await openDialog(wrapper);
    await form.find('#photo-source-wikipedia').setValue(true);
    await settle();
    expect(form.find('.wiki-none').exists()).toBe(true);
  });
});

describe('PlantCultivars', () => {
  const cultivar = (overrides: Partial<Cultivar>): Cultivar => ({
    id: 'c1',
    plant_id: builtIn.id,
    name: 'Cherry',
    notes: null,
    source_url: null,
    created_at: '2026-11-01T10:00:00Z',
    ...overrides,
  });
  const cherry = cultivar({ notes: 'Sweet, small.', source_url: 'https://seeds.example/cherry' });
  const roma = cultivar({ id: 'c2', name: 'Roma' });

  async function renderCultivars(list: Cultivar[], extra: Record<string, Endpoint> = {}) {
    const state = { cultivars: list };
    const result = await render(builtIn, [], {
      'GET /api/plants/:id/cultivars': () => state.cultivars,
      ...extra,
    });
    const card = () => result.wrapper.find('section.cultivars');
    const rows = () => card().findAll('li.cultivar');
    return { ...result, state, card, rows };
  }

  it('lists your cultivars, also of a built-in plant, with notes, link and photo', async () => {
    const { rows } = await renderCultivars([cherry, roma], {
      'GET /api/photos/main/cultivars': [
        photo({ id: 'ph9', cultivar_id: 'c1', display_url: 'https://x.test/cherry.jpg' }),
      ],
    });
    expect(rows().map((r) => r.find('.cultivar-name').text())).toEqual(['Cherry', 'Roma']);
    expect(rows()[0]!.find('.cultivar-notes').text()).toBe('Sweet, small.');
    expect(rows()[0]!.find('a').text()).toContain('seeds.example');
    expect(rows()[0]!.find('.cultivar-thumb img').attributes('src')).toBe(
      'https://x.test/cherry.jpg',
    );
    expect(rows()[1]!.find('.cultivar-thumb img').exists()).toBe(false);
  });

  it('says there are none yet, and offers to add the first', async () => {
    const { card, wrapper } = await renderCultivars([]);
    expect(card().find('.no-cultivars').text()).toContain('any cultivars of Tomato');
    await card().find('button.first-cultivar').trigger('click');
    expect(wrapper.find('form.cultivar-form').exists()).toBe(true);
  });

  it('adds a cultivar in a dialog', async () => {
    const created = cultivar({ id: 'c3', name: 'Sungold' });
    const { card, rows, api, wrapper } = await renderCultivars([cherry], {
      'POST /api/plants/:id/cultivars': created,
    });
    await card().find('button.add-cultivar').trigger('click');
    const form = wrapper.find('form.cultivar-form');
    await form.trigger('submit');
    expect(form.find('[role=alert]').text()).toContain('Enter the cultivar’s name');
    await form.find('#cultivar-name').setValue('  Sungold ');
    await form.find('#cultivar-source').setValue('seeds.example');
    await form.trigger('submit');
    expect(form.find('[role=alert]').text()).toContain('link');
    await form.find('#cultivar-source').setValue('');
    await form.trigger('submit');
    await settle();

    expect(api.callsTo('POST /api/plants/:id/cultivars')[0]).toMatchObject({
      path: `/api/plants/${builtIn.id}/cultivars`,
      body: { name: 'Sungold', notes: null, source_url: null },
    });
    expect(wrapper.find('form.cultivar-form').exists()).toBe(false);
    expect(rows().map((r) => r.find('.cultivar-name').text())).toEqual(['Cherry', 'Sungold']);
  });

  it('says when the plant already has a cultivar of that name', async () => {
    const { card, wrapper } = await renderCultivars([cherry], {
      'POST /api/plants/:id/cultivars': reply(409, { error: 'cultivar_exists' }),
    });
    await card().find('button.add-cultivar').trigger('click');
    const form = wrapper.find('form.cultivar-form');
    await form.find('#cultivar-name').setValue('cherry');
    await form.trigger('submit');
    await settle();
    expect(form.find('[role=alert]').text()).toBe('Tomato already has a cultivar called “cherry”.');
  });

  it('edits a cultivar', async () => {
    const { rows, api, wrapper } = await renderCultivars([cherry], {
      'PATCH /api/cultivars/:id': { ...cherry, name: 'Cherry Belle', notes: null },
    });
    await rows()[0]!.find('button.edit-cultivar').trigger('click');
    const form = wrapper.find('form.cultivar-form');
    expect((form.find('#cultivar-name').element as HTMLInputElement).value).toBe('Cherry');
    await form.find('#cultivar-name').setValue('Cherry Belle');
    await form.find('#cultivar-notes').setValue(' ');
    await form.trigger('submit');
    await settle();
    expect(api.callsTo('PATCH /api/cultivars/:id')[0]).toMatchObject({
      path: '/api/cultivars/c1',
      body: { name: 'Cherry Belle', notes: null, source_url: 'https://seeds.example/cherry' },
    });
    expect(rows()[0]!.find('.cultivar-name').text()).toBe('Cherry Belle');
  });

  it('opens a cultivar: its own photos (no Wikipedia) and the beds it’s in', async () => {
    const { rows, api, wrapper } = await renderCultivars([cherry], {
      'GET /api/plants/:id/photos': [
        photo({ id: 'own', is_main: true, display_url: 'https://x.test/tomato.jpg' }),
        photo({ id: 'ch', is_main: true, cultivar_id: 'c1', display_url: 'https://x.test/c.jpg' }),
      ],
      'GET /api/cultivars/:id/deletion-check': { active_beds: ['Herbs', 'Veg'] },
      'POST /api/plants/:id/photos': { id: 'new' },
    });
    const toggle = rows()[0]!.find('button.cultivar-toggle');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    await settle();
    expect(toggle.attributes('aria-expanded')).toBe('true');
    const panel = rows()[0]!.find('.cultivar-panel');
    expect(panel.attributes('id')).toBe(toggle.attributes('aria-controls'));
    expect(panel.find('img.main-photo').attributes('src')).toBe('https://x.test/c.jpg');
    expect(panel.find('.cultivar-beds').text()).toBe('In the beds Herbs, Veg.');

    await panel.find('button.add-photo').trigger('click');
    const form = wrapper.find('form.photo-form');
    expect(form.find('#photo-source-wikipedia').exists()).toBe(false);
    await form.find('#photo-source-link').trigger('change');
    await form.find('#photo-link').setValue('https://x.test/c2.jpg');
    await form.trigger('submit');
    await settle();
    expect(api.callsTo('POST /api/plants/:id/photos')[0]!.body).toEqual({
      kind: 'link',
      url: 'https://x.test/c2.jpg',
      cultivar_id: 'c1',
    });
  });

  it('won’t delete a cultivar in a bed; otherwise deletes it after confirmation', async () => {
    let beds = ['Herbs'];
    const { rows, card, api, ask } = await renderCultivars([cherry, roma], {
      'GET /api/cultivars/:id/deletion-check': () => ({ active_beds: beds }),
      'DELETE /api/cultivars/:id': undefined,
    });
    await rows()[0]!.find('button.delete-cultivar').trigger('click');
    await settle();
    expect(card().find('[role=alert]').text()).toContain('“Cherry” is in the bed Herbs');
    expect(ask).not.toHaveBeenCalled();

    beds = [];
    await rows()[0]!.find('button.delete-cultivar').trigger('click');
    await settle();
    expect(ask).toHaveBeenCalledOnce();
    expect(api.callsTo('DELETE /api/cultivars/:id')[0]!.path).toBe('/api/cultivars/c1');
    expect(rows().map((r) => r.find('.cultivar-name').text())).toEqual(['Roma']);
  });
});
