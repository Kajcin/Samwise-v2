<script setup lang="ts">
// The year as 12 cells, the season's months highlighted (flowering purple, harvest orange):
//   <MonthStrip kind="harvest" :months="[4, 5, 9]" />                     small, for lists
//   <MonthStrip kind="harvest" :months="…" size="lg" />                   numbered 1.-12.
//   <MonthStrip kind="harvest" v-model:months="…" size="lg" editable />   click to pick
//   <MonthStrip kind="rule" v-model:months="…" :label="…" editable />     a care rule's months
// The months are numbered so the strip reads the same in every language. Screen readers get
// the season as one sentence, or (editable) a toggle button per month.
import { computed } from 'vue';
import { t } from '../i18n';
import { describeMonths, toggled, type Season } from './traits';

const props = withDefaults(
  defineProps<{
    months?: readonly number[];
    /** A plant's season, or (rule) the months a care rule keeps to. */
    kind?: Season | 'rule';
    /** What the months are, for screen readers; by default the season's name. */
    label?: string;
    size?: 'sm' | 'lg';
    editable?: boolean;
  }>(),
  { months: () => [], kind: 'flowering', label: undefined, size: 'sm', editable: false },
);
const emit = defineEmits<{ 'update:months': [months: number[]] }>();

const cells = computed(() =>
  Array.from({ length: 12 }, (_, i) => ({ month: i + 1, on: props.months.includes(i + 1) })),
);

const groupLabel = computed(
  () => props.label ?? t(props.kind === 'harvest' ? 'plant.harvest' : 'plant.flowering'),
);

const summary = computed(() => {
  if (props.kind === 'rule') return `${groupLabel.value}: ${describeMonths(props.months, t)}`;
  const harvest = props.kind === 'harvest';
  if (!props.months.length) return t(harvest ? 'traits.harvestUnknown' : 'traits.floweringUnknown');
  return t(harvest ? 'traits.harvestMonths' : 'traits.floweringMonths', {
    months: describeMonths(props.months, t),
  });
});

/** Picks or unpicks a month; the months stay in calendar order. */
function toggle(month: number) {
  emit(
    'update:months',
    [...toggled(props.months, month)].sort((a, b) => a - b),
  );
}
</script>

<template>
  <span class="month-strip">
    <span
      v-if="editable"
      :class="['strip', 'strip-lg', kind]"
      role="group"
      :aria-label="groupLabel"
    >
      <button
        v-for="cell in cells"
        :key="cell.month"
        type="button"
        class="month"
        :class="{ on: cell.on }"
        :aria-pressed="cell.on"
        :aria-label="t('months.' + cell.month)"
        :title="t('months.' + cell.month)"
        @click="toggle(cell.month)"
      >
        {{ cell.month }}.
      </button>
    </span>
    <span
      v-else
      :class="['strip', kind, { 'strip-lg': size === 'lg' }]"
      role="img"
      :aria-label="summary"
      :title="summary"
    >
      <span
        v-for="cell in cells"
        :key="cell.month"
        class="month"
        :class="{ on: cell.on }"
        aria-hidden="true"
        ><template v-if="size === 'lg'">{{ cell.month }}.</template></span
      >
    </span>
  </span>
</template>

<style scoped>
.month-strip {
  display: inline-block;
}
.strip {
  display: flex;
  gap: 2px;
}
.month {
  width: 7px;
  height: 12px;
  border-radius: 2px;
  background: #e3e7de;
}
.flowering .month.on {
  background: #a83f84;
}
.harvest .month.on {
  background: #a64f0f;
}
.rule .month.on {
  background: var(--bs-primary);
}
.strip-lg {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 3px;
  max-width: 26rem;
}
.strip-lg .month {
  width: auto;
  height: 1.9rem;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  font-size: 0.7rem;
  font-weight: 600;
  color: #5f675a;
  background: #eef0eb;
}
.strip-lg .month.on {
  color: #fff;
}
button.month {
  height: 2.25rem;
  padding: 0;
  border: 1px solid #d5dacf;
}
button.month:hover {
  border-color: var(--bs-primary);
}
button.month.on {
  border-color: transparent;
}
button.month:focus-visible {
  outline: 0;
  box-shadow: 0 0 0 0.25rem rgba(59, 110, 34, 0.25);
}
</style>
