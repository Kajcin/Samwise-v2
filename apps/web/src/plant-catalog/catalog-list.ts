// The catalog list's logic, as pure functions. Ported from the Angular app's
// plant-catalog-list.component.ts.
import type { Plant } from '@samwise/shared';
import { isWebAddress } from '../core/web-address';
import type { IconName } from '../core/icons/icons.generated';
import { msg, type Lang, type Message } from '../i18n';
import { plantName } from './labels';
import type { PlantCandidate, PlantCare } from './lookup-api';
import {
  GROWTH_FORM_ICONS,
  GROWTH_FORMS,
  growthFormKey,
  LIFE_CYCLES,
  lifeCycleKey,
  PLANT_USES,
  USE_ICONS,
  useKey,
  type PlantFilters,
} from './traits';

/**
 * Matches the English and the Czech name, so "tomato" finds Rajče too, and the names of
 * your cultivars of the plant (by plant id), so "hidcote" finds the lavender.
 */
export function filterPlants(
  plants: Plant[],
  query: string,
  cultivarNames: ReadonlyMap<string, readonly string[]> = new Map(),
): Plant[] {
  const q = query.trim().toLowerCase();
  if (!q) return plants;
  return plants.filter((p) =>
    [p.name, p.name_cs, ...(cultivarNames.get(p.id) ?? [])].some((name) =>
      name?.toLowerCase().includes(q),
    ),
  );
}

export function validateNewPlantForm(
  name: string,
  sunRequirements: Plant['sun_requirements'],
  sourceUrl = '',
  wateringDays: number | null = null,
): Message | null {
  if (!name.trim()) return msg('catalog.errors.nameRequired');
  if (!sunRequirements) return msg('catalog.errors.sunRequired');
  if (
    wateringDays != null &&
    (!Number.isInteger(wateringDays) || wateringDays < 1 || wateringDays > 365)
  ) {
    return msg('plant.errors.wateringInvalid');
  }
  if (sourceUrl.trim() && !isWebAddress(sourceUrl.trim())) {
    return msg('plant.errors.sourceUrlInvalid');
  }
  return null;
}

/** The notes for a plant pre-filled from Wikipedia: its intro, credited (CC BY-SA). */
export function lookupNotes(
  candidate: Pick<PlantCandidate, 'description'>,
  attribution: string,
): string {
  return `${candidate.description} ${attribution}`.trim();
}

/** The fields of the "Add a custom plant" form that care data can fill in. */
export interface CareFields {
  sun: Plant['sun_requirements'];
  wateringDays: number | null;
  lifeCycle: Plant['life_cycle'];
  growthForm: Plant['growth_form'];
  uses: Plant['uses'];
  floweringMonths: number[];
  harvestMonths: number[];
}

/**
 * The form with Perenual's care data in the fields that are still empty: what the user
 * already picked while it loaded stays. Shrubs and trees keep no life cycle.
 */
export function fillFromCare(form: CareFields, care: PlantCare): CareFields {
  const isWoody = (g: Plant['growth_form']) => g === 'shrub' || g === 'tree';
  // A life cycle the user picked isn't dropped for Perenual's "tree".
  const growthForm =
    form.growthForm ?? (form.lifeCycle && isWoody(care.growth_form) ? null : care.growth_form);
  const woody = isWoody(growthForm);
  return {
    sun: form.sun ?? care.sun_requirements,
    wateringDays: form.wateringDays ?? care.watering_frequency_days,
    lifeCycle: woody ? null : (form.lifeCycle ?? care.life_cycle),
    growthForm,
    uses: form.uses.length ? form.uses : [...care.uses],
    floweringMonths: form.floweringMonths.length
      ? form.floweringMonths
      : [...care.flowering_months],
    harvestMonths: form.harvestMonths.length ? form.harvestMonths : [...care.harvest_months],
  };
}

/** Searches shorter than this aren't offered for a web lookup. */
export const MIN_LOOKUP_LENGTH = 2;

/** Sorted by the name shown in `lang`. */
export function sortByName(plants: Plant[], lang: Lang): Plant[] {
  return [...plants].sort((a, b) => plantName(a, lang).localeCompare(plantName(b, lang), lang));
}

export type FilterGroup = keyof PlantFilters;

/** One filter button in the filter panel. */
export interface FilterOption {
  value: string;
  labelKey: string;
  pressed: boolean;
  /** Its colours (the filter-pill classes in styles.scss). */
  cssClass: string;
  /** Life cycles show their chip colour as a dot before they're picked. */
  dot: boolean;
  /** Growth forms and uses show their icon. */
  icon: IconName | null;
}

/** An active filter, shown as a removable chip. */
export interface ActiveFilter {
  group: FilterGroup;
  value: string;
  labelKey: string;
  chipClass: string;
}

export const FILTER_GROUPS: {
  key: FilterGroup;
  label: string;
  values: readonly string[];
  labelKey: (value: never) => string;
  icons: Record<string, IconName> | null;
}[] = [
  {
    key: 'lifeCycles',
    label: 'traits.lifeCycle',
    values: LIFE_CYCLES,
    labelKey: lifeCycleKey,
    icons: null,
  },
  {
    key: 'growthForms',
    label: 'traits.growthForm',
    values: GROWTH_FORMS,
    labelKey: growthFormKey,
    icons: GROWTH_FORM_ICONS,
  },
  { key: 'uses', label: 'traits.use', values: PLANT_USES, labelKey: useKey, icons: USE_ICONS },
];

export function filterCssClass(group: FilterGroup, value: string): string {
  if (group === 'lifeCycles') return `pill-${value}`;
  return group === 'growthForms' ? 'pill-form' : 'pill-use';
}

export function chipCssClass(group: FilterGroup, value: string): string {
  if (group === 'lifeCycles') return `chip-${value}`;
  return group === 'growthForms' ? 'chip-form' : 'chip-use';
}
