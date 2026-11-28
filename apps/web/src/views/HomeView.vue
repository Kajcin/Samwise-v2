<script setup lang="ts">
import type { HealthResponse, Me } from '@samwise/shared';
import { onMounted, ref } from 'vue';

// Placeholder until the real screens are ported (phase 5): shows that the web app reaches
// the API, and who is signed in.
const health = ref<HealthResponse | null>(null);
const me = ref<Me | null>(null);
const failed = ref(false);
const signInError = new URLSearchParams(window.location.search).get('error');

async function loadMe() {
  const res = await fetch('/api/me');
  me.value = res.ok ? ((await res.json()) as Me) : null;
}

async function signOut() {
  await fetch('/api/auth/logout', { method: 'POST' });
  me.value = null;
}

onMounted(async () => {
  try {
    health.value = (await (await fetch('/api/health')).json()) as HealthResponse;
    await loadMe();
  } catch {
    failed.value = true;
  }
});
</script>

<template>
  <h1 class="h3">Samwise</h1>
  <p v-if="failed" class="text-danger">The API isn't reachable.</p>
  <template v-else-if="health">
    <p>API: {{ health.status }}, database: {{ health.database }}</p>
    <p v-if="signInError" class="text-danger">Sign-in failed: {{ signInError }}</p>
    <p v-if="me">
      {{ me.email }}
      <button type="button" class="btn btn-outline-secondary btn-sm ms-2" @click="signOut">
        {{ $t('nav.signOut') }}
      </button>
    </p>
    <a v-else class="btn btn-primary" href="/api/auth/google">{{ $t('login.google') }}</a>
  </template>
  <p v-else>{{ $t('common.loading') }}</p>
</template>
