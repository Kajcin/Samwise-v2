<script setup lang="ts">
import type { HealthResponse } from '@samwise/shared';
import { onMounted, ref } from 'vue';

// Placeholder until the dashboard is ported: shows that the web app reaches the API.
const health = ref<HealthResponse | null>(null);
const failed = ref(false);

onMounted(async () => {
  try {
    const res = await fetch('/api/health');
    health.value = (await res.json()) as HealthResponse;
  } catch {
    failed.value = true;
  }
});
</script>

<template>
  <h1 class="h3">Samwise</h1>
  <p v-if="failed" class="text-danger">The API isn't reachable.</p>
  <p v-else-if="health">API: {{ health.status }}, database: {{ health.database }}</p>
  <p v-else>{{ $t('common.loading') }}</p>
</template>
