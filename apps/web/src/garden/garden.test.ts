// The garden page. Port of the Angular app's garden-layout.component.spec.ts and
// garden.service.spec.ts, with the API faked behind fetch.
import type { Bed, Cultivar, Plant, PlantPhoto, Planting } from '@samwise/shared';
import type { DOMWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../core/api';
import { useConfirm, type ConfirmOptions } from '../core/confirm/confirm';
import { msg } from '../i18n';
import { fakeApi, mountPage, reply, settle, type Endpoint } from '../test-utils';
import { cellKey, isGap, slotCount } from './garden-api';
import GardenView from './GardenView.vue';
import { buildEditGrid, buildGrid, editErrorMessage, GAP } from './grid';

const planting = (row: number, col: number, plantId = 'plant-1'): Planting => ({
  id: `p-${row}-${col}`,
  bed_id: 'bed-1',
  cell_row: row,
  cell_col: col,
  plant_id: plantId,
  planted_date: '2026-04-01',
  status: 'active',
  cultivar_id: null,
});

describe('buildGrid', () => {
  it('builds a rows x cols grid of nulls when there are no plantings', () => {
    const grid = buildGrid(2, 3, []);
    expect(grid.length).toBe(2);
    expect(grid[0]!.length).toBe(3);
    expect(grid[0]![0]).toBeNull();
  });

  it('places each active planting at its cell', () => {
    const grid = buildGrid(2, 2, [planting(0, 1), planting(1, 0)]);
    expect((grid[0]![1] as Planting).id).toBe('p-0-1');
    expect((grid[1]![0] as Planting).id).toBe('p-1-0');
    expect(grid[0]![0]).toBeNull();
  });

  it('marks the gaps of a bed that isn’t a full rectangle', () => {
    const grid = buildGrid(2, 2, [planting(0, 0)], [[1, 1]]);
    expect(grid[1]![1]).toBe(GAP);
    expect(grid[1]![0]).toBeNull();
  });
});

describe('buildEditGrid', () => {
  const kinds = (grid: ReturnType<typeof buildEditGrid>) =>
    grid.map((row) => row.map((c) => c.kind[0]).join(''));

  it('offers a slot in each gap and next to each edge slot, never in the corners', () => {
    // An L: slots at (0,0), (1,0), (1,1); (0,1) is a gap. The edit grid adds a ring around
    // the box (s = slot, a = "+", n = nothing): above the gap and right of it touch no slot.
    const grid = buildEditGrid({ rows: 2, cols: 2 }, buildGrid(2, 2, [], [[0, 1]]), 20);
    expect(kinds(grid)).toEqual(['nann', 'asan', 'assa', 'naan']);
  });

  it('stops at the size limit', () => {
    const grid = buildEditGrid({ rows: 1, cols: 2 }, buildGrid(1, 2, []), 2);
    expect(kinds(grid)).toEqual(['naan', 'nssn', 'naan']);
  });
});

describe('editErrorMessage', () => {
  it('explains what the API refused', () => {
    expect(editErrorMessage(new ApiError(409, 'slot_last'))).toEqual(msg('garden.errors.lastSlot'));
    expect(editErrorMessage(new ApiError(409, 'bed_too_large'))).toEqual(
      msg('garden.errors.tooLarge', { max: 20 }),
    );
    expect(editErrorMessage(new ApiError(409, 'bed_not_empty'))).toEqual(
      msg('garden.errors.bedNotEmpty'),
    );
    expect(editErrorMessage(new Error('offline'))).toEqual(
      msg('garden.errors.edit', { detail: 'offline' }),
    );
  });
});

describe('bed helpers', () => {
  it('count the cells of the box that aren’t gaps, and key cells uniquely', () => {
    const bed = { rows: 2, cols: 3, gaps: [[0, 2] as [number, number]] };
    expect(slotCount(bed)).toBe(5);
    expect(isGap(bed, 0, 2)).toBe(true);
    expect(isGap(bed, 0, 1)).toBe(false);
    expect(cellKey(1, 12)).not.toBe(cellKey(11, 2));
  });
});

// --- The page ----------------------------------------------------------------------------------

const plant = (id: string, name: string, user_id: string | null = null): Plant => ({
  id,
  user_id,
  name,
  name_cs: null,
  species: null,
  sun_requirements: null,
  watering_frequency_days: null,
  notes: null,
  notes_cs: null,
  source_url: null,
  life_cycle: null,
  growth_form: null,
  uses: [],
  flowering_months: [],
  harvest_months: [],
});
const plants = [
  plant('plant-1', 'Basil'),
  plant('plant-2', 'Tomato'),
  plant('plant-3', 'Tomato', 'me'),
];
const herbs: Bed = { id: 'bed-1', name: 'Herbs', rows: 1, cols: 2, gaps: [] };

/** A fake API holding one garden; each test changes what it needs. */
function garden(options: { beds?: Bed[]; plantings?: Planting[]; photos?: unknown } = {}) {
  const state = { beds: options.beds ?? [herbs], plantings: options.plantings ?? [planting(0, 0)] };
  const handlers: Record<string, Endpoint> = {
    'GET /api/beds': () => state.beds,
    'GET /api/plants': plants,
    'GET /api/photos/main': (options.photos as Endpoint) ?? [],
    'GET /api/beds/:id/plantings': () => state.plantings,
  };
  return { state, handlers };
}

async function render(handlers: Record<string, Endpoint>, path = '/garden') {
  const api = fakeApi({
    // No cultivars, unless a test says otherwise.
    'GET /api/cultivars': [],
    'GET /api/photos/main/cultivars': [],
    ...handlers,
  });
  const { wrapper, router } = await mountPage(GardenView, {
    path,
    user: { id: 'me', email: 'a@example.com' },
  });
  const confirm = useConfirm();
  const ask = vi.fn<(o: ConfirmOptions) => Promise<boolean>>().mockResolvedValue(true);
  confirm.ask = ask;
  const cells = () => wrapper.findAll('table.bed-grid:not(.bed-edit-grid) td button');
  const button = (label: string) =>
    wrapper.findAll('button').find((b) => b.text() === label) as DOMWrapper<HTMLButtonElement>;
  return { wrapper, router, api, ask, cells, button };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('GardenView', () => {
  describe('editing a bed', () => {
    const slotButtons = (w: Awaited<ReturnType<typeof render>>['wrapper']) =>
      w.findAll('button.remove-slot');
    const addButtons = (w: Awaited<ReturnType<typeof render>>['wrapper']) =>
      w.findAll('button.add-slot');
    const byLabel = (buttons: DOMWrapper<Element>[], label: string) =>
      buttons.find((b) => b.attributes('aria-label') === label)!;

    it('switches the card to editing: the name, a "+" around and inside the bed, removable slots', async () => {
      const { wrapper } = await render(garden().handlers);
      expect(wrapper.find('h2').text()).toContain('(2 cells)');

      await wrapper.find('button.edit-bed').trigger('click');

      expect((wrapper.find('input[name=bedName]').element as HTMLInputElement).value).toBe('Herbs');
      expect(wrapper.text()).toContain('Click + to add a cell, or click a cell to remove it.');
      expect(slotButtons(wrapper).map((b) => b.attributes('aria-label'))).toEqual([
        'Remove the cell at row 1, column 1: Basil',
        'Remove the cell at row 1, column 2: empty',
      ]);
      // Above and below each slot, and at both ends of the row: 6.
      expect(addButtons(wrapper)).toHaveLength(6);
      expect(wrapper.find('select[name=plant]').exists()).toBe(false);
    });

    it('adds a slot with "+", and redraws the bed', async () => {
      const g = garden();
      const { wrapper, api } = await render({
        ...g.handlers,
        'POST /api/beds/:id/slots': () => (g.state.beds = [{ ...herbs, cols: 3 }])[0],
      });
      await wrapper.find('button.edit-bed').trigger('click');

      await byLabel(addButtons(wrapper), 'Add a cell at row 1, column 3').trigger('click');
      await settle();

      expect(api.callsTo('POST /api/beds/:id/slots')[0]).toMatchObject({
        path: '/api/beds/bed-1/slots',
        body: { row: 0, col: 2 },
      });
      expect(slotButtons(wrapper)).toHaveLength(3);
    });

    it('removes an empty slot straight away, and asks first when a plant grows in it', async () => {
      const { wrapper, api, ask } = await render({
        ...garden().handlers,
        'DELETE /api/beds/:id/slots/:row/:col': { ...herbs, cols: 1 },
      });
      await wrapper.find('button.edit-bed').trigger('click');

      ask.mockResolvedValue(false);
      await byLabel(slotButtons(wrapper), 'Remove the cell at row 1, column 1: Basil').trigger(
        'click',
      );
      await settle();
      expect(ask.mock.calls.at(-1)![0].message).toContain('Basil grows in this cell.');
      expect(api.callsTo('DELETE /api/beds/:id/slots/:row/:col')).toHaveLength(0); // cancelled

      ask.mockClear();
      await byLabel(slotButtons(wrapper), 'Remove the cell at row 1, column 2: empty').trigger(
        'click',
      );
      await settle();
      expect(ask).not.toHaveBeenCalled();
      expect(api.callsTo('DELETE /api/beds/:id/slots/:row/:col')[0]!.path).toBe(
        '/api/beds/bed-1/slots/0/1',
      );
    });

    it('doesn’t offer to remove the last slot', async () => {
      const { wrapper } = await render(garden({ beds: [{ ...herbs, cols: 1 }] }).handlers);
      await wrapper.find('button.edit-bed').trigger('click');

      const last = slotButtons(wrapper)[0]!;
      expect((last.element as HTMLButtonElement).disabled).toBe(true);
      expect(last.attributes('title')).toContain('The last cell can’t be removed.');
    });

    it('saves a new name when done, and needs one', async () => {
      const { wrapper, api } = await render({
        ...garden().handlers,
        'PATCH /api/beds/:id': ({ body }) => ({ ...herbs, ...(body as object) }),
      });
      await wrapper.find('button.edit-bed').trigger('click');
      const name = wrapper.find('input[name=bedName]');

      await name.setValue('  ');
      await wrapper.find('form.bed-edit-header').trigger('submit');
      expect(wrapper.find('.edit-error').text()).toContain('Name is required.');

      await name.setValue('Kitchen herbs');
      await wrapper.find('form.bed-edit-header').trigger('submit');
      await settle();
      expect(api.callsTo('PATCH /api/beds/:id')[0]!.body).toEqual({ name: 'Kitchen herbs' });
      expect(wrapper.find('h2').text()).toContain('Kitchen herbs');
      expect(wrapper.find('input[name=bedName]').exists()).toBe(false);
    });

    it('won’t delete a bed something grows in', async () => {
      const { wrapper, api, ask } = await render(garden().handlers);
      await wrapper.find('button.edit-bed').trigger('click');

      await wrapper.find('button.delete-bed').trigger('click');
      await settle();

      expect(ask).not.toHaveBeenCalled();
      expect(api.callsTo('DELETE /api/beds/:id')).toHaveLength(0);
      expect(wrapper.find('.edit-error').text()).toContain(
        'can’t be deleted while something grows in it',
      );
    });

    it('deletes an empty bed after confirmation', async () => {
      const { wrapper, api, ask } = await render({
        ...garden({ plantings: [] }).handlers,
        'DELETE /api/beds/:id': undefined,
      });
      await wrapper.find('button.edit-bed').trigger('click');

      await wrapper.find('button.delete-bed').trigger('click');
      await settle();

      expect(ask.mock.calls.at(-1)![0].message).toBe('“Herbs” will be deleted.');
      expect(api.callsTo('DELETE /api/beds/:id')[0]!.path).toBe('/api/beds/bed-1');
      expect(wrapper.find('section.card').exists()).toBe(false);
    });

    it('says why when the API refuses', async () => {
      const { wrapper } = await render({
        ...garden().handlers,
        'POST /api/beds/:id/slots': reply(409, { error: 'bed_too_large', max: 20 }),
      });
      await wrapper.find('button.edit-bed').trigger('click');

      await addButtons(wrapper)[0]!.trigger('click');
      await settle();

      expect(wrapper.find('.edit-error').text()).toContain(
        'A bed can be at most 20 rows by 20 columns.',
      );
    });

    it('shows a gap as empty space outside edit mode', async () => {
      const { wrapper, cells } = await render(
        garden({ beds: [{ ...herbs, rows: 2, gaps: [[1, 1]] }] }).handlers,
      );
      expect(cells()).toHaveLength(3);
      expect(wrapper.findAll('.cell-spacer')).toHaveLength(1);
      expect(wrapper.find('h2').text()).toContain('(3 cells)');
    });
  });

  it('renders each bed as a grid showing plant names', async () => {
    const { wrapper, cells } = await render(garden().handlers);
    expect(wrapper.find('h2').text()).toContain('Herbs');
    expect(cells().map((c) => c.text())).toEqual(['Basil', '+']);
  });

  it('plants something in an empty cell and refreshes the bed', async () => {
    const g = garden();
    const { wrapper, api, cells } = await render({
      ...g.handlers,
      'POST /api/beds/:id/plantings': () => {
        g.state.plantings = [planting(0, 0), planting(0, 1, 'plant-2')];
        return planting(0, 1, 'plant-2');
      },
    });

    await cells()[1]!.trigger('click');
    const select = wrapper.find('select[name=plant]');
    expect(select.findAll('option').map((o) => o.text())).toEqual([
      'Choose a plant',
      'Basil',
      'Tomato',
      'Tomato (yours)',
    ]);
    await select.setValue('plant-2');
    await wrapper.find('input[name=planted]').setValue('2026-04-10');
    await wrapper.find('.cell-panel form').trigger('submit');
    await settle();

    expect(api.callsTo('POST /api/beds/:id/plantings')[0]!.body).toEqual({
      row: 0,
      col: 1,
      plant_id: 'plant-2',
      planted_date: '2026-04-10',
      cultivar_id: null,
    });
    expect(cells().map((c) => c.text())).toEqual(['Basil', 'Tomato']);
    expect(wrapper.find('select[name=plant]').exists()).toBe(false);
  });

  it('requires a plant before planting', async () => {
    const { wrapper, api, cells } = await render(garden().handlers);
    await cells()[1]!.trigger('click');
    await wrapper.find('.cell-panel form').trigger('submit');
    expect(wrapper.find('[role=alert]').text()).toContain('Choose a plant.');
    expect(api.callsTo('POST /api/beds/:id/plantings')).toHaveLength(0);
  });

  it('takes the plant out of an occupied cell', async () => {
    const g = garden();
    const { wrapper, api, cells, button } = await render({
      ...g.handlers,
      'DELETE /api/plantings/:id': () => {
        g.state.plantings = [];
        return undefined;
      },
    });

    await cells()[0]!.trigger('click');
    expect(wrapper.text()).toContain('Planted 2026-04-01');
    await button('Remove').trigger('click');
    await settle();

    expect(api.callsTo('DELETE /api/plantings/:id')[0]!.path).toBe('/api/plantings/p-0-0');
    expect(cells().map((c) => c.text())).toEqual(['+', '+']);
  });

  it('explains when the cell was taken in the meantime', async () => {
    const { wrapper, cells } = await render({
      ...garden().handlers,
      'POST /api/beds/:id/plantings': reply(409, { error: 'cell_occupied' }),
    });
    await cells()[1]!.trigger('click');
    await wrapper.find('select[name=plant]').setValue('plant-1');
    await wrapper.find('.cell-panel form').trigger('submit');
    await settle();
    expect(wrapper.find('[role=alert]').text()).toContain('That cell already has a plant.');
  });

  it('offers to create the first bed when there are none yet', async () => {
    const { wrapper } = await render(garden({ beds: [] }).handlers);
    expect(wrapper.text()).toContain('No beds yet');
    await wrapper.find('button.first-bed').trigger('click');
    expect(wrapper.find('[role=dialog] .modal-title').text()).toContain('New bed');
  });

  it('creates a bed in the dialog from the top of the page, and shows it', async () => {
    const created: Bed = { id: 'bed-2', name: 'Annuals', rows: 2, cols: 3, gaps: [] };
    const { wrapper, api } = await render({ ...garden().handlers, 'POST /api/beds': created });
    await wrapper.find('button.new-bed').trigger('click');

    const dialog = wrapper.find('[role=dialog]');
    expect(dialog.findAll('.modal-footer button').map((b) => b.text())).toEqual([
      'Close',
      'Save bed',
    ]);
    await wrapper.find('input[name=name]').setValue('Annuals');
    await wrapper.find('input[name=rows]').setValue('2');
    await wrapper.find('form.bed-form').trigger('submit');
    await settle();

    expect(api.callsTo('POST /api/beds')[0]!.body).toEqual({ name: 'Annuals', rows: 2, cols: 3 });
    expect(wrapper.find('[role=dialog]').exists()).toBe(false);
    expect(wrapper.findAll('h2').map((h) => h.text().split(' ')[0])).toEqual(['Annuals', 'Herbs']);
  });

  it('keeps the dialog open with a message for an invalid bed', async () => {
    const { wrapper, api } = await render(garden().handlers);
    await wrapper.find('button.new-bed').trigger('click');
    await wrapper.find('form.bed-form').trigger('submit'); // no name
    expect(api.callsTo('POST /api/beds')).toHaveLength(0);
    expect(wrapper.find('form.bed-form [role=alert]').text()).toContain('Name is required.');
  });

  it('opens the dialog when asked to in the address (/garden?newBed=1), then cleans the address', async () => {
    const { wrapper, router } = await render(garden().handlers, '/garden?newBed=1');
    expect(wrapper.find('[role=dialog] .modal-title').text()).toContain('New bed');
    expect(router.currentRoute.value.fullPath).toBe('/garden');
  });

  it('shows the plant’s main photo in its cells, with the name over it', async () => {
    const photo = {
      plant_id: 'plant-1',
      display_url: 'https://storage.test/basil.jpg',
    } as PlantPhoto;
    const { cells } = await render(garden({ photos: [photo] }).handlers);

    const [basil, empty] = cells();
    expect(basil!.classes()).toContain('with-photo');
    expect(basil!.find('img').attributes('src')).toBe('https://storage.test/basil.jpg');
    expect(basil!.text()).toBe('Basil'); // the name stays, over the photo
    expect(empty!.find('img').exists()).toBe(false);

    await basil!.find('img').trigger('error'); // a link that's gone
    expect(cells()[0]!.classes()).not.toContain('with-photo');
    expect(cells()[0]!.text()).toBe('Basil');
  });

  describe('cultivars', () => {
    const cultivar = (id: string, plantId: string, name: string): Cultivar => ({
      id,
      plant_id: plantId,
      name,
      notes: null,
      source_url: null,
      created_at: '2026-11-01T10:00:00Z',
    });
    const cherry = cultivar('c-cherry', 'plant-2', 'Cherry');
    const roma = cultivar('c-roma', 'plant-2', 'Roma');
    const withCultivars = { 'GET /api/cultivars': [roma, cherry] };

    it('plants a cultivar, offered once the plant has any, and names it in the cell', async () => {
      const g = garden();
      const { wrapper, api, cells } = await render({
        ...g.handlers,
        ...withCultivars,
        'POST /api/beds/:id/plantings': () => {
          g.state.plantings = [
            planting(0, 0),
            { ...planting(0, 1, 'plant-2'), cultivar_id: 'c-cherry' },
          ];
          return g.state.plantings[1]!;
        },
      });
      await cells()[1]!.trigger('click');
      expect(wrapper.find('select[name=cultivar]').exists()).toBe(false);
      await wrapper.find('select[name=plant]').setValue('plant-1'); // Basil: no cultivars
      expect(wrapper.find('select[name=cultivar]').exists()).toBe(false);
      await wrapper.find('select[name=plant]').setValue('plant-2');
      const select = wrapper.find('select[name=cultivar]');
      expect(select.findAll('option').map((o) => o.text())).toEqual(['—', 'Cherry', 'Roma']);
      await select.setValue('c-cherry');
      await wrapper.find('.cell-panel form').trigger('submit');
      await settle();

      expect(api.callsTo('POST /api/beds/:id/plantings')[0]!.body).toMatchObject({
        plant_id: 'plant-2',
        cultivar_id: 'c-cherry',
      });
      expect(cells()[1]!.find('.cell-cultivar-line').text()).toBe('Cherry');
      expect(cells()[1]!.attributes('title')).toBe('Tomato ‘Cherry’');
      expect(cells()[1]!.attributes('aria-label')).toContain('Tomato ‘Cherry’');
    });

    it('forgets the cultivar when another plant is chosen', async () => {
      const { wrapper, api, cells } = await render({
        ...garden().handlers,
        ...withCultivars,
        'POST /api/beds/:id/plantings': planting(0, 1, 'plant-1'),
      });
      await cells()[1]!.trigger('click');
      await wrapper.find('select[name=plant]').setValue('plant-2');
      await wrapper.find('select[name=cultivar]').setValue('c-roma');
      await wrapper.find('select[name=plant]').setValue('plant-1');
      await wrapper.find('.cell-panel form').trigger('submit');
      await settle();
      expect(api.callsTo('POST /api/beds/:id/plantings')[0]!.body).toMatchObject({
        plant_id: 'plant-1',
        cultivar_id: null,
      });
    });

    it('changes a planted cell’s cultivar', async () => {
      const g = garden({ plantings: [planting(0, 0, 'plant-2')] });
      const { wrapper, api, cells } = await render({
        ...g.handlers,
        ...withCultivars,
        'PATCH /api/plantings/:id': () => {
          g.state.plantings = [{ ...planting(0, 0, 'plant-2'), cultivar_id: 'c-roma' }];
          return g.state.plantings[0]!;
        },
      });
      await cells()[0]!.trigger('click');
      expect(wrapper.find('.cell-panel').text()).toContain('Tomato — Planted');
      await wrapper.find('select[name=plantedCultivar]').setValue('c-roma');
      await settle();
      expect(api.callsTo('PATCH /api/plantings/:id')[0]).toMatchObject({
        path: '/api/plantings/p-0-0',
        body: { cultivar_id: 'c-roma' },
      });
      expect(cells()[0]!.attributes('title')).toBe('Tomato ‘Roma’');
    });

    it('marks your own copy of a plant after its cultivar', async () => {
      const mine = cultivar('c-mine', 'plant-3', 'Sungold');
      const { cells } = await render({
        ...garden({ plantings: [{ ...planting(0, 0, 'plant-3'), cultivar_id: 'c-mine' }] })
          .handlers,
        'GET /api/cultivars': [mine],
      });
      expect(cells()[0]!.attributes('title')).toBe('Tomato ‘Sungold’ (yours)');
    });

    it('shows a cultivar’s own photo in its cell, else the plant’s', async () => {
      const g = garden({
        plantings: [
          { ...planting(0, 0, 'plant-2'), cultivar_id: 'c-cherry' },
          { ...planting(0, 1, 'plant-2'), cultivar_id: 'c-roma' },
        ],
        photos: [{ id: 'ph-t', plant_id: 'plant-2', display_url: 'https://x.test/tomato.jpg' }],
      });
      const { cells } = await render({
        ...g.handlers,
        ...withCultivars,
        'GET /api/photos/main/cultivars': [
          {
            id: 'ph-c',
            plant_id: 'plant-2',
            cultivar_id: 'c-cherry',
            display_url: 'https://x.test/cherry.jpg',
          },
        ],
      });
      expect(cells()[0]!.find('img').attributes('src')).toBe('https://x.test/cherry.jpg');
      expect(cells()[0]!.find('.cell-cultivar').text()).toBe('Cherry');
      expect(cells()[0]!.find('.cell-name').text()).toBe('Tomato');
      expect(cells()[1]!.find('img').attributes('src')).toBe('https://x.test/tomato.jpg');

      await cells()[0]!.find('img').trigger('error'); // falls back to the plant's photo
      expect(cells()[0]!.find('img').attributes('src')).toBe('https://x.test/tomato.jpg');
    });
  });

  it('still shows the garden when the photos can’t be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { cells } = await render({
      ...garden().handlers,
      'GET /api/photos/main': reply(500, { error: 'internal_error' }),
    });
    expect(cells().map((c) => c.text())).toEqual(['Basil', '+']);
  });
});
