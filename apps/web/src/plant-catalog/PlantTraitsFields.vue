<script setup lang="ts">
// The life cycle, growth form and use fields, for the plant edit form and the "add a plant"
// dialog:
//   <PlantTraitsFields id-prefix="plant" v-model:life-cycle="…" v-model:growth-form="…" v-model:uses="…" />
// Picking a shrub or a tree clears and disables the life cycle (see hasLifeCycle).
import { t } from '../i18n';
import {
  GROWTH_FORMS,
  growthFormKey,
  hasLifeCycle,
  LIFE_CYCLES,
  lifeCycleKey,
  PLANT_USES,
  toggled,
  useKey,
  type GrowthForm,
  type LifeCycle,
  type PlantUse,
} from './traits';

defineProps<{
  /** Keeps the fields' ids unique when the page has two of these. */
  idPrefix: string;
}>();
const lifeCycle = defineModel<LifeCycle | null>('lifeCycle', { default: null });
const growthForm = defineModel<GrowthForm | null>('growthForm', { default: null });
const uses = defineModel<PlantUse[]>('uses', { default: () => [] });

function setGrowthForm(form: GrowthForm | null) {
  growthForm.value = form;
  if (!hasLifeCycle(form)) lifeCycle.value = null;
}

function selected<T extends string>(event: Event): T | null {
  return ((event.target as HTMLSelectElement).value || null) as T | null;
}
</script>

<template>
  <!-- A wrapper for the page's layout classes (col-12, d-block), as Angular's host element was. -->
  <div class="plant-traits-fields">
    <div class="row g-3">
      <div class="col-md-6">
        <label class="form-label" :for="idPrefix + '-life-cycle'">{{
          t('traits.lifeCycle')
        }}</label>
        <select
          :id="idPrefix + '-life-cycle'"
          class="form-select"
          name="lifeCycle"
          :disabled="!hasLifeCycle(growthForm)"
          @change="lifeCycle = selected<LifeCycle>($event)"
        >
          <option value="" :selected="!lifeCycle">{{ t('plant.notSet') }}</option>
          <option
            v-for="value in LIFE_CYCLES"
            :key="value"
            :value="value"
            :selected="lifeCycle === value"
          >
            {{ t(lifeCycleKey(value)) }}
          </option>
        </select>
        <div v-if="!hasLifeCycle(growthForm)" class="form-text">{{ t('traits.noLifeCycle') }}</div>
      </div>
      <div class="col-md-6">
        <label class="form-label" :for="idPrefix + '-growth-form'">{{
          t('traits.growthForm')
        }}</label>
        <select
          :id="idPrefix + '-growth-form'"
          class="form-select"
          name="growthForm"
          @change="setGrowthForm(selected<GrowthForm>($event))"
        >
          <option value="" :selected="!growthForm">{{ t('plant.notSet') }}</option>
          <option
            v-for="value in GROWTH_FORMS"
            :key="value"
            :value="value"
            :selected="growthForm === value"
          >
            {{ t(growthFormKey(value)) }}
          </option>
        </select>
      </div>
      <fieldset class="col-12">
        <legend class="form-label fs-6 mb-2">{{ t('traits.use') }}</legend>
        <div v-for="value in PLANT_USES" :key="value" class="form-check form-check-inline">
          <input
            :id="idPrefix + '-use-' + value"
            class="form-check-input"
            type="checkbox"
            name="uses"
            :value="value"
            :checked="uses.includes(value)"
            @change="uses = toggled(uses, value)"
          />
          <label class="form-check-label" :for="idPrefix + '-use-' + value">{{
            t(useKey(value))
          }}</label>
        </div>
      </fieldset>
    </div>
  </div>
</template>
