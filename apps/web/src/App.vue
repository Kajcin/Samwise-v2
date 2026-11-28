<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router';
</script>

<template>
  <nav class="navbar app-navbar">
    <div class="container">
      <RouterLink class="navbar-brand" to="/">
        <img class="brand-logo" src="/logo-mark.svg" width="34" height="34" alt="" />Samwise
      </RouterLink>
    </div>
  </nav>
  <main class="container py-4">
    <RouterView />
  </main>
</template>
