<script setup lang="ts">
// A small spinning ring, in the colour of the text around it, for a button whose action is
// running. It stands in for the button's icon:
//
//   <button :disabled="saving" :aria-busy="saving">
//     <AppSpinner v-if="saving" class="me-1" /><AppIcon v-else name="check-lg" class="me-1" />
//     Save
//   </button>
//
// Decorative: the button's aria-busy (or a status text nearby) tells screen readers.
</script>

<template>
  <span class="app-spinner d-inline-flex align-middle">
    <span class="spinner-border spinner-border-sm" aria-hidden="true"></span>
  </span>
</template>

<style scoped>
.spinner-border-sm {
  --bs-spinner-width: 1em;
  --bs-spinner-height: 1em;
  --bs-spinner-border-width: 0.15em;
}
</style>
