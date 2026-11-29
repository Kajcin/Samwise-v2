<script setup lang="ts">
import { ref } from 'vue';
import { RouterLink, RouterView, useRouter } from 'vue-router';
import { useAuthStore } from './core/auth';
import ConfirmDialog from './core/confirm/ConfirmDialog.vue';
import AppIcon from './core/icons/AppIcon.vue';
import { t } from './i18n';

const auth = useAuthStore();
const router = useRouter();

/** The navbar's menu on narrow screens (Bootstrap's collapse, toggled without its JavaScript). */
const menuOpen = ref(false);

async function signOut() {
  menuOpen.value = false;
  await auth.signOut();
  await router.push('/login');
}

// The dashboard is active only on its own address; the others also on their sub-pages.
const links = [
  { to: '/', icon: 'house', label: 'nav.dashboard', exact: true },
  { to: '/tasks', icon: 'list-check', label: 'nav.tasks', exact: false },
  { to: '/garden', icon: 'grid-3x3', label: 'nav.garden', exact: false },
  { to: '/plants', icon: 'flower2', label: 'nav.plants', exact: false },
  { to: '/settings', icon: 'gear', label: 'nav.settings', exact: false },
] as const;
</script>

<template>
  <nav v-if="auth.user" class="navbar navbar-expand-md app-navbar mb-4">
    <div class="container">
      <!-- The logo leads home (the overview), and closes the menu on phones like the other links. -->
      <RouterLink
        class="navbar-brand"
        to="/"
        active-class=""
        exact-active-class=""
        @click="menuOpen = false"
      >
        <img class="brand-logo" src="/logo-mark.svg" width="34" height="34" alt="" />Samwise
      </RouterLink>
      <button
        type="button"
        class="navbar-toggler"
        aria-controls="app-menu"
        :aria-expanded="menuOpen"
        :aria-label="t('nav.toggle')"
        @click="menuOpen = !menuOpen"
      >
        <span class="navbar-toggler-icon"></span>
      </button>
      <div id="app-menu" class="collapse navbar-collapse" :class="{ show: menuOpen }">
        <!-- Picking a page closes the menu on phones. -->
        <ul class="navbar-nav me-auto" @click="menuOpen = false">
          <li v-for="link in links" :key="link.to" class="nav-item">
            <RouterLink
              :to="link.to"
              class="nav-link"
              :active-class="link.exact ? '' : 'active'"
              exact-active-class="active"
            >
              <AppIcon :name="link.icon" class="me-1" />{{ t(link.label) }}
            </RouterLink>
          </li>
        </ul>
        <div class="d-flex align-items-center gap-2 py-2 py-md-0">
          <span class="navbar-text small text-truncate">{{ auth.user.email }}</span>
          <button type="button" class="btn btn-outline-secondary btn-sm sign-out" @click="signOut">
            <AppIcon name="box-arrow-right" class="me-1" />{{ t('nav.signOut') }}
          </button>
        </div>
      </div>
    </div>
  </nav>
  <RouterView />
  <!-- Confirmations (useConfirm) for every page. -->
  <ConfirmDialog />
</template>
