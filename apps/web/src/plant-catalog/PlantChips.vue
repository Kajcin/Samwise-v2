<script setup lang="ts">
// A plant's life cycle, growth form and uses as chips:
//   <PlantChips :plant="plant" />           words, growth form and uses with an icon
//   <PlantChips :plant="plant" compact />   growth form and uses as icons only, named in a
//                                           tooltip and for screen readers (the catalog)
// The life cycle is always a word, in its colour. Shows nothing for what isn't set.
import type { Plant } from '@samwise/shared';
import { computed } from 'vue';
import AppIcon from '../core/icons/AppIcon.vue';
import { t } from '../i18n';
import {
  GROWTH_FORM_ICONS,
  growthFormKey,
  lifeCycleKey,
  PLANT_USES,
  showsGrowthFormChip,
  USE_ICONS,
  useKey,
} from './traits';

const props = withDefaults(
  defineProps<{
    plant: Pick<Plant, 'life_cycle' | 'growth_form' | 'uses'>;
    /** Icons only (named in a tooltip): for lists. */
    compact?: boolean;
  }>(),
  { compact: false },
);

const growthForm = computed(() => {
  const form = props.plant.growth_form;
  return showsGrowthFormChip(form) ? form : null;
});
/** Always in the same order, whatever order they were picked in. */
const uses = computed(() => PLANT_USES.filter((use) => props.plant.uses?.includes(use)));
</script>

<template>
  <span class="plant-chips d-inline-flex flex-wrap gap-1 align-items-center">
    <span v-if="plant.life_cycle" :class="`plant-chip chip-${plant.life_cycle} life-cycle-chip`">{{
      t(lifeCycleKey(plant.life_cycle))
    }}</span>
    <template v-if="growthForm">
      <span
        v-if="compact"
        class="plant-chip chip-form growth-form-chip icon-only"
        :title="t(growthFormKey(growthForm))"
      >
        <AppIcon :name="GROWTH_FORM_ICONS[growthForm]" :label="t(growthFormKey(growthForm))" />
      </span>
      <span v-else class="plant-chip chip-form growth-form-chip">
        <AppIcon :name="GROWTH_FORM_ICONS[growthForm]" />{{ t(growthFormKey(growthForm)) }}
      </span>
    </template>
    <template v-for="use in uses" :key="use">
      <span v-if="compact" class="plant-chip chip-use use-chip icon-only" :title="t(useKey(use))">
        <AppIcon :name="USE_ICONS[use]" :label="t(useKey(use))" />
      </span>
      <span v-else class="plant-chip chip-use use-chip"
        ><AppIcon :name="USE_ICONS[use]" />{{ t(useKey(use)) }}</span
      >
    </template>
  </span>
</template>
