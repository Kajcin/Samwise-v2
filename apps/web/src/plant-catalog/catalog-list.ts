// The catalog list's logic, as pure functions. Ported from the Angular app's
// plant-catalog-list.component.ts.
import type { Plant } from '@samwise/shared';
import { isWebAddress } from '../core/web-address';
import type { IconName } from '../core/icons/icons.generated';
import { msg, type Lang, type Message } from '../i18n';
import { plantName } from './labels';
import type { PlantCandidate } from './lookup-api';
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

/** Matches the English and the Czech name, so "tomato" finds Rajče too. */
export function filterPlants(plants: Plant[], query: string): Plant[] {
  const q = query.trim().toLowerCase();
  if (!q) return plants;
  return plants.filter((p) => [p.name, p.name_cs].some((name) => name?.toLowerCase().includes(q)));
}

export function validateNewPlantForm(
  name: string,
  sunRequirements: Plant['sun_requirements'],
  sourceUrl = '',
): Message | null {
  if (!name.trim()) return msg('catalog.errors.nameRequired');
  if (!sunRequirements) return msg('catalog.errors.sunRequired');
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
