// The catalog's pure functions. Ports of the pure parts of the Angular app's
// plant-catalog-list, plant-detail and plant-photos specs.
import { describe, it, expect } from 'vitest';
import type { Plant, PlantCandidate, PlantCare } from '@samwise/shared';
import { parseNumberInput } from '../core/number-input';
import { msg } from '../i18n';
import { fillFromCare, filterPlants, validateNewPlantForm, type CareFields } from './catalog-list';
import {
  cultivarInput,
  cultivarTarget,
  splitCultivar,
  validateCultivarForm,
  withCultivar,
} from './cultivars';
import { byPlant, type Cultivar } from './cultivars-api';
import {
  formToChanges,
  linkHost,
  validateCareRuleForm,
  validatePlantForm,
  type PlantForm,
} from './plant-detail';
import { wikipediaQuery } from './photos';

function plant(overrides: Partial<Plant>): Plant {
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

const plants: Plant[] = [
  plant({ id: '1', name: 'Tomato' }),
  plant({ id: '2', name: 'Basil' }),
  plant({ id: '3', user_id: 'me', name: 'My Chili', watering_frequency_days: 3 }),
];

describe('filterPlants', () => {
  it('returns all plants when query is empty', () => {
    expect(filterPlants(plants, '')).toEqual(plants);
  });

  it('matches by case-insensitive substring of name', () => {
    expect(filterPlants(plants, 'bas').map((p) => p.name)).toEqual(['Basil']);
  });

  it('ignores surrounding whitespace in the query', () => {
    expect(filterPlants(plants, '  CHILI ').map((p) => p.name)).toEqual(['My Chili']);
  });

  it('returns an empty array when nothing matches', () => {
    expect(filterPlants(plants, 'zzz')).toEqual([]);
  });

  it('finds a plant by the name of one of your cultivars of it', () => {
    const basil = plants.find((p) => p.name === 'Basil')!;
    const names = new Map([[basil.id, ['Genovese', 'Thai']]]);
    expect(filterPlants(plants, 'thai', names).map((p) => p.name)).toEqual(['Basil']);
    expect(filterPlants(plants, 'thai')).toEqual([]);
  });
});

describe('cultivarTarget: a lookup result as a cultivar of a plant you have', () => {
  const lavender = { id: 'b1', user_id: null, name: 'Lavender', species: 'Lavandula angustifolia' };
  const myLavender = { ...lavender, id: 'm1', user_id: 'me', name: 'My lavender' };
  const catmint = { id: 'b2', user_id: null, name: 'Catmint', species: 'Nepeta × faassenii' };
  const hidcotePlant = {
    id: 'm2',
    user_id: 'me',
    name: 'Hidcote',
    species: "Lavandula angustifolia 'Hidcote'",
  };
  const result = (
    latin_name: string,
    cultivar: string | null,
    rank: PlantCandidate['rank'] = 'species',
  ) => ({ latin_name, cultivar, rank }) as Parameters<typeof cultivarTarget>[0];

  it('finds the plant by the species of the result, with the cultivar the query named', () => {
    expect(
      cultivarTarget(result("Lavandula angustifolia 'Hidcote'", 'Hidcote'), [lavender, catmint]),
    ).toEqual({ plant: lavender, cultivarName: 'Hidcote' });
    expect(
      cultivarTarget(result("Nepeta ×faassenii 'Walker's Low'", "Walker's Low", 'hybrid'), [
        lavender,
        catmint,
      ])?.plant,
    ).toBe(catmint);
  });

  it('takes the cultivar of an article about the cultivar itself', () => {
    expect(
      cultivarTarget(result("Lavandula angustifolia 'Munstead'", null, 'cultivar'), [lavender]),
    ).toEqual({ plant: lavender, cultivarName: 'Munstead' });
  });

  it('prefers your own plant, and never one that is itself a cultivar', () => {
    const target = cultivarTarget(result("Lavandula angustifolia 'Hidcote'", 'Hidcote'), [
      hidcotePlant,
      lavender,
      myLavender,
    ]);
    expect(target?.plant).toBe(myLavender);
  });

  it('is null for a species, or a plant you don’t have', () => {
    expect(cultivarTarget(result('Lavandula angustifolia', null), [lavender])).toBeNull();
    expect(
      cultivarTarget(result("Salvia officinalis 'Icterina'", 'Icterina'), [lavender]),
    ).toBeNull();
  });

  it('splits a cultivar off a Latin name', () => {
    expect(splitCultivar("Nepeta racemosa 'Walker's Low'")).toEqual({
      species: 'Nepeta racemosa',
      cultivar: "Walker's Low",
    });
    expect(splitCultivar('Nepeta')).toEqual({ species: 'Nepeta', cultivar: null });
  });
});

describe('the cultivar form', () => {
  it('requires a name of at most 100 characters, and a web address as the link', () => {
    expect(validateCultivarForm(' ', '')).toEqual(msg('cultivars.errors.nameRequired'));
    expect(validateCultivarForm('x'.repeat(101), '')).toEqual(
      msg('cultivars.errors.nameTooLong', { max: 100 }),
    );
    expect(validateCultivarForm('Hidcote', 'example.com')).toEqual(
      msg('plant.errors.sourceUrlInvalid'),
    );
    expect(validateCultivarForm(' Hidcote ', ' https://example.com ')).toBeNull();
  });

  it('sends trimmed fields, empty ones as null', () => {
    expect(cultivarInput(' Hidcote ', '  ', '')).toEqual({
      name: 'Hidcote',
      notes: null,
      source_url: null,
    });
  });

  it('writes a cultivar after its plant, as gardeners do', () => {
    expect(withCultivar('Lavender', 'Hidcote')).toBe('Lavender ‘Hidcote’');
    expect(withCultivar('Lavender', null)).toBe('Lavender');
  });

  it('groups cultivars by plant, each plant’s by name', () => {
    const c = (id: string, plant_id: string, name: string) => ({ id, plant_id, name }) as Cultivar;
    const grouped = byPlant([c('1', 'a', 'Munstead'), c('2', 'b', 'Thai'), c('3', 'a', 'Hidcote')]);
    expect(grouped.get('a')!.map((x) => x.name)).toEqual(['Hidcote', 'Munstead']);
    expect(grouped.get('b')!.map((x) => x.name)).toEqual(['Thai']);
  });
});

describe('validateNewPlantForm', () => {
  it('requires a name', () => {
    expect(validateNewPlantForm('  ', 'full_sun')).toEqual(msg('catalog.errors.nameRequired'));
  });

  it('requires a sun requirement', () => {
    expect(validateNewPlantForm('Kale', null)).toEqual(msg('catalog.errors.sunRequired'));
  });

  it('accepts a valid form', () => {
    expect(validateNewPlantForm('Kale', 'full_sun')).toBeNull();
  });

  it('checks the watering days, when given', () => {
    expect(validateNewPlantForm('Kale', 'full_sun', '', 7)).toBeNull();
    for (const days of [0, 366, 2.5]) {
      expect(validateNewPlantForm('Kale', 'full_sun', '', days)).toEqual(
        msg('plant.errors.wateringInvalid'),
      );
    }
  });
});

describe('fillFromCare', () => {
  const empty: CareFields = {
    sun: null,
    wateringDays: null,
    lifeCycle: null,
    growthForm: null,
    uses: [],
    floweringMonths: [],
    harvestMonths: [],
  };
  const catmint: PlantCare = {
    perenual_id: 2500,
    scientific_name: 'Nepeta racemosa',
    matched_cultivar: false,
    sun_requirements: 'full_sun',
    watering_frequency_days: 7,
    life_cycle: 'perennial',
    growth_form: 'herbaceous',
    uses: ['herb'],
    flowering_months: [6, 7, 8],
    harvest_months: [],
  };

  it('fills the empty fields', () => {
    expect(fillFromCare(empty, catmint)).toEqual({
      sun: 'full_sun',
      wateringDays: 7,
      lifeCycle: 'perennial',
      growthForm: 'herbaceous',
      uses: ['herb'],
      floweringMonths: [6, 7, 8],
      harvestMonths: [],
    });
  });

  it('keeps what the user already picked', () => {
    const picked: CareFields = {
      sun: 'partial_shade',
      wateringDays: 3,
      lifeCycle: 'annual',
      growthForm: 'subshrub',
      uses: ['ornamental'],
      floweringMonths: [5],
      harvestMonths: [9],
    };
    expect(fillFromCare(picked, catmint)).toEqual(picked);
  });

  it('gives a shrub or tree no life cycle, but keeps a life cycle the user picked', () => {
    const tree: PlantCare = { ...catmint, growth_form: 'tree', life_cycle: null };
    expect(fillFromCare(empty, tree)).toMatchObject({ growthForm: 'tree', lifeCycle: null });
    expect(fillFromCare({ ...empty, growthForm: 'shrub' }, catmint).lifeCycle).toBeNull();
    expect(fillFromCare({ ...empty, lifeCycle: 'perennial' }, tree)).toMatchObject({
      growthForm: null,
      lifeCycle: 'perennial',
    });
  });
});

describe('validateCareRuleForm', () => {
  it('requires offset_days when timing_type is offset_from_planting', () => {
    expect(validateCareRuleForm('offset_from_planting', null, null)).toEqual(
      msg('plant.errors.offsetRequired'),
    );
  });

  it('requires recurrence_days when timing_type is recurring', () => {
    expect(validateCareRuleForm('recurring', null, null)).toEqual(
      msg('plant.errors.recurrenceRequired'),
    );
  });

  it('rejects a negative or fractional offset', () => {
    expect(validateCareRuleForm('offset_from_planting', -1, null)).toEqual(
      msg('plant.errors.offsetInvalid'),
    );
    expect(validateCareRuleForm('offset_from_planting', 1.5, null)).toEqual(
      msg('plant.errors.offsetInvalid'),
    );
  });

  it('rejects a recurrence shorter than one day', () => {
    expect(validateCareRuleForm('recurring', null, 0)).toEqual(
      msg('plant.errors.recurrenceInvalid'),
    );
  });

  it('accepts a valid offset rule, including planting day', () => {
    expect(validateCareRuleForm('offset_from_planting', 10, null)).toBeNull();
    expect(validateCareRuleForm('offset_from_planting', 0, null)).toBeNull();
  });

  it('requires the month for a yearly rule (and nothing else)', () => {
    expect(validateCareRuleForm('yearly', null, null, null)).toEqual(
      msg('plant.errors.monthRequired'),
    );
    expect(validateCareRuleForm('yearly', null, null, 7)).toBeNull();
  });

  it('accepts a valid recurring rule', () => {
    expect(validateCareRuleForm('recurring', null, 14)).toBeNull();
  });
});

describe('validatePlantForm', () => {
  const valid: PlantForm = {
    name: 'Catmint',
    species: '',
    sun: 'full_sun',
    wateringDays: null,
    floweringMonths: [],
    harvestMonths: [],
    notes: '',
    sourceUrl: '',
    lifeCycle: null,
    growthForm: null,
    uses: [],
  };

  it('accepts a plant with only a name and sun', () => {
    expect(validatePlantForm(valid)).toBeNull();
  });

  it('requires a name and sun', () => {
    expect(validatePlantForm({ ...valid, name: ' ' })).toEqual(msg('catalog.errors.nameRequired'));
    expect(validatePlantForm({ ...valid, sun: '' })).toEqual(msg('catalog.errors.sunRequired'));
  });

  it('wants watering as whole days from 1 to 365', () => {
    expect(validatePlantForm({ ...valid, wateringDays: 0 })).toEqual(
      msg('plant.errors.wateringInvalid'),
    );
    expect(validatePlantForm({ ...valid, wateringDays: 2.5 })).toEqual(
      msg('plant.errors.wateringInvalid'),
    );
    expect(validatePlantForm({ ...valid, wateringDays: 366 })).toEqual(
      msg('plant.errors.wateringInvalid'),
    );
    expect(validatePlantForm({ ...valid, wateringDays: 7 })).toBeNull();
  });

  it('accepts any months as seasons, e.g. two harvests or flowering over the new year', () => {
    expect(
      validatePlantForm({ ...valid, harvestMonths: [4, 5, 9, 10], floweringMonths: [1, 2, 12] }),
    ).toBeNull();
  });

  it('accepts only web addresses as the source link', () => {
    for (const bad of ['loukykvet.cz', 'javascript:alert(1)', 'ftp://x.cz', 'https://a b.cz']) {
      expect(validatePlantForm({ ...valid, sourceUrl: bad }), bad).toEqual(
        msg('plant.errors.sourceUrlInvalid'),
      );
    }
    expect(
      validatePlantForm({
        ...valid,
        sourceUrl: ' https://www.loukykvet.cz/obchod/2166-santa-walkers-low ',
      }),
    ).toBeNull();
  });
});

describe('formToChanges', () => {
  it('trims texts and stores empty ones as missing', () => {
    expect(
      formToChanges({
        name: ' Catmint ',
        species: ' ',
        sun: 'full_sun',
        wateringDays: 7,
        floweringMonths: [5, 6],
        harvestMonths: [8],
        notes: '  ',
        sourceUrl: ' https://x.cz/a ',
        lifeCycle: 'perennial',
        growthForm: 'subshrub',
        uses: ['herb', 'ornamental'],
      }),
    ).toEqual({
      name: 'Catmint',
      species: null,
      sun_requirements: 'full_sun',
      watering_frequency_days: 7,
      flowering_months: [5, 6],
      harvest_months: [8],
      notes: null,
      source_url: 'https://x.cz/a',
      life_cycle: 'perennial',
      growth_form: 'subshrub',
      uses: ['herb', 'ornamental'],
    });
  });

  it('drops the life cycle of shrubs and trees', () => {
    const form: PlantForm = {
      name: 'Currant',
      species: '',
      sun: 'partial_shade',
      wateringDays: null,
      floweringMonths: [],
      harvestMonths: [],
      notes: '',
      sourceUrl: '',
      lifeCycle: 'perennial',
      growthForm: 'shrub',
      uses: ['fruit'],
    };
    expect(formToChanges(form).life_cycle).toBeNull();
    expect(formToChanges({ ...form, growthForm: 'tree' }).life_cycle).toBeNull();
    expect(formToChanges({ ...form, growthForm: 'climber' }).life_cycle).toBe('perennial');
  });
});

describe('linkHost', () => {
  it('shows a link by its site', () => {
    expect(linkHost('https://www.loukykvet.cz/obchod/2166-santa-walkers-low')).toBe(
      'www.loukykvet.cz',
    );
  });
});

describe('parseNumberInput', () => {
  it('treats an empty field as no value (not 0)', () => {
    expect(parseNumberInput('')).toBeNull();
    expect(parseNumberInput('  ')).toBeNull();
  });

  it('parses numbers', () => {
    expect(parseNumberInput('14')).toBe(14);
    expect(parseNumberInput('0')).toBe(0);
  });
});

describe('wikipediaQuery', () => {
  it('searches by the Latin name without the cultivar, else by the name', () => {
    expect(wikipediaQuery("Nepeta racemosa 'Walker's Low'", 'Šanta')).toBe('Nepeta racemosa');
    expect(wikipediaQuery(null, 'Šalvěj')).toBe('Šalvěj');
    expect(wikipediaQuery('  ', 'Šalvěj')).toBe('Šalvěj');
  });
});
