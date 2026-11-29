<script setup lang="ts">
// A spinner with a line of text, for waiting on something that takes a while: a page
// loading its data, a search on the web, connecting the calendar.
//
//   <AppLoading size="lg" :text="…" />   large and centered, holding the place of
//                                        results that are on their way (the default choice)
//   <AppLoading :text="…" />             small, inline: only where a large one would get
//                                        in the way (DESIGN.md, "Waiting")
//
// Screen readers hear the text (role=status).
withDefaults(defineProps<{ text: string; size?: 'sm' | 'lg' }>(), { size: 'sm' });
</script>

<template>
  <div
    role="status"
    class="app-loading d-flex align-items-center text-body-secondary"
    :class="size === 'lg' ? 'flex-column justify-content-center text-center gap-3 py-5' : 'gap-2'"
  >
    <span
      class="spinner-border text-primary flex-shrink-0"
      :class="size === 'sm' ? 'spinner-border-sm' : 'spinner-lg'"
      aria-hidden="true"
    ></span>
    <span class="loading-text">{{ text }}</span>
  </div>
</template>

<style scoped>
.spinner-lg {
  --bs-spinner-width: 3rem;
  --bs-spinner-height: 3rem;
  --bs-spinner-border-width: 0.3rem;
}
</style>
