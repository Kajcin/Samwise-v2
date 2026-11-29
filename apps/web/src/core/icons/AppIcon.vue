<script setup lang="ts">
// An icon as inline SVG: sized to the text (1em) and coloured like it. Bootstrap Icons
// (filled, 16 × 16), or a line icon (24 × 24, stroked: scripts/icons/line).
// Decorative by default (hidden from screen readers); pass `label` when the icon carries
// meaning on its own, e.g. in a button without text.
//
//   <AppIcon name="scissors" class="me-1" /> Prune
import { computed } from 'vue';
import { ICONS, LINE_ICONS, type IconName, type IconPath } from './icons.generated';

const props = withDefaults(defineProps<{ name: IconName; label?: string | null }>(), {
  label: null,
});

const paths = computed((): readonly IconPath[] => ICONS[props.name as keyof typeof ICONS] ?? []);
/** The paths of a line icon; null for a Bootstrap icon. */
const linePaths = computed(
  (): readonly string[] | null => LINE_ICONS[props.name as keyof typeof LINE_ICONS] ?? null,
);
const a11y = computed(() =>
  props.label ? { role: 'img', 'aria-label': props.label } : { 'aria-hidden': 'true' as const },
);
</script>

<template>
  <span class="app-icon">
    <svg
      v-if="linePaths"
      xmlns="http://www.w3.org/2000/svg"
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      focusable="false"
      v-bind="a11y"
    >
      <path v-for="(d, i) in linePaths" :key="i" :d="d" />
    </svg>
    <svg
      v-else
      xmlns="http://www.w3.org/2000/svg"
      width="1em"
      height="1em"
      viewBox="0 0 16 16"
      fill="currentColor"
      focusable="false"
      v-bind="a11y"
    >
      <path
        v-for="(path, i) in paths"
        :key="i"
        :d="path.d"
        :fill-rule="path.fillRule as 'evenodd' | undefined"
      />
    </svg>
  </span>
</template>

<style scoped>
.app-icon {
  display: inline-flex;
  vertical-align: -0.125em;
}
</style>
