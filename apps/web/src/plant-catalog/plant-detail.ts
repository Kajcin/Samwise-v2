// The plant page's logic, as pure functions. Ported from the Angular app's
// plant-detail.component.ts.
import type { CareRule, Plant, PlantChanges } from '@samwise/shared';
import { isWebAddress } from '../core/web-address';
import { msg, type Message } from '../i18n';
import type { CareRuleInput } from './catalog-api';
import type { SunRequirement } from './labels';
import { hasLifeCycle, type GrowthForm, type LifeCycle, type PlantUse } from './traits';

export type TimingType = CareRule['timing_type'];
export type MonthPart = NonNullable<CareRule['month_part']>;

export function validateCareRuleForm(
  timingType: TimingType,
  offsetDays: number | null,
  recurrenceDays: number | null,
  month: number | null = null,
): Message | null {
  if (timingType === 'yearly') {
    if (month == null) return msg('plant.errors.monthRequired');
  } else if (timingType === 'offset_from_planting') {
    if (offsetDays == null) return msg('plant.errors.offsetRequired');
    if (!Number.isInteger(offsetDays) || offsetDays < 0) return msg('plant.errors.offsetInvalid');
  } else {
    if (recurrenceDays == null) return msg('plant.errors.recurrenceRequired');
    if (!Number.isInteger(recurrenceDays) || recurrenceDays < 1) {
      return msg('plant.errors.recurrenceInvalid');
    }
  }
  return null;
}

/** The editable fields of your own plant, as the edit form holds them. */
export interface PlantForm {
  name: string;
  species: string;
  sun: SunRequirement | '';
  wateringDays: number | null;
  floweringMonths: number[];
  harvestMonths: number[];
  notes: string;
  sourceUrl: string;
  lifeCycle: LifeCycle | null;
  growthForm: GrowthForm | null;
  uses: PlantUse[];
}

export function plantToForm(plant: Plant): PlantForm {
  return {
    name: plant.name,
    species: plant.species ?? '',
    sun: plant.sun_requirements ?? '',
    wateringDays: plant.watering_frequency_days,
    floweringMonths: plant.flowering_months ?? [],
    harvestMonths: plant.harvest_months ?? [],
    notes: plant.notes ?? '',
    sourceUrl: plant.source_url ?? '',
    lifeCycle: plant.life_cycle ?? null,
    growthForm: plant.growth_form ?? null,
    uses: plant.uses ?? [],
  };
}

/** Mirrors the API's checks (plantFields), with messages people understand. */
export function validatePlantForm(form: PlantForm): Message | null {
  if (!form.name.trim()) return msg('catalog.errors.nameRequired');
  if (!form.sun) return msg('catalog.errors.sunRequired');
  const days = form.wateringDays;
  if (days != null && (!Number.isInteger(days) || days < 1 || days > 365)) {
    return msg('plant.errors.wateringInvalid');
  }
  if (form.sourceUrl.trim() && !isWebAddress(form.sourceUrl.trim())) {
    return msg('plant.errors.sourceUrlInvalid');
  }
  return null;
}

export function formToChanges(form: PlantForm): PlantChanges {
  return {
    name: form.name.trim(),
    species: form.species.trim() || null,
    sun_requirements: form.sun || null,
    watering_frequency_days: form.wateringDays,
    flowering_months: form.floweringMonths,
    harvest_months: form.harvestMonths,
    notes: form.notes.trim() || null,
    source_url: form.sourceUrl.trim() || null,
    // Shrubs and trees have no life cycle (the API refuses one).
    life_cycle: hasLifeCycle(form.growthForm) ? form.lifeCycle : null,
    growth_form: form.growthForm,
    uses: form.uses,
  };
}

/** A rule as sent to replace it, with other notes (the API's rule changes replace the whole rule). */
export function ruleWithNotes(rule: CareRule, notes: string | null): CareRuleInput {
  return {
    task_type: rule.task_type,
    timing_type: rule.timing_type,
    notes,
    ...(rule.timing_type === 'offset_from_planting' ? { offset_days: rule.offset_days ?? 0 } : {}),
    ...(rule.timing_type === 'recurring'
      ? { recurrence_days: rule.recurrence_days ?? 1, months: rule.months, season: rule.season }
      : {}),
    ...(rule.timing_type === 'yearly'
      ? { month: rule.month ?? 1, month_part: rule.month_part }
      : {}),
  };
}

/** "www.loukykvet.cz" for a link's text. */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

const TIMING_ORDER: Record<TimingType, number> = {
  offset_from_planting: 0,
  recurring: 1,
  yearly: 2,
};

/** Offset rules in timeline order, then recurring ones by interval, then yearly ones by month. */
export function ruleOrder(a: CareRule, b: CareRule): number {
  if (a.timing_type !== b.timing_type) {
    return TIMING_ORDER[a.timing_type] - TIMING_ORDER[b.timing_type];
  }
  if (a.timing_type === 'offset_from_planting') return (a.offset_days ?? 0) - (b.offset_days ?? 0);
  if (a.timing_type === 'recurring') return (a.recurrence_days ?? 0) - (b.recurrence_days ?? 0);
  return (a.month ?? 0) - (b.month ?? 0);
}
