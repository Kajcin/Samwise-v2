import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useAuthStore } from './core/auth';
import LoginView from './login/LoginView.vue';

declare module 'vue-router' {
  interface RouteMeta {
    /** Open without signing in. */
    public?: boolean;
  }
}

// Screens are loaded when first visited, as the Angular app's routes were.
export const routes: RouteRecordRaw[] = [
  // Failed Google sign-ins come back to /login?error=<code>.
  { path: '/login', component: LoginView, meta: { public: true } },
  { path: '/', component: () => import('./tasks/DashboardView.vue') },
  { path: '/tasks', component: () => import('./tasks/TaskAgendaView.vue') },
  { path: '/garden', component: () => import('./garden/GardenView.vue') },
  // New beds are added in a dialog on the garden page; the old page's address opens it.
  { path: '/garden/new', redirect: { path: '/garden', query: { newBed: '1' } } },
  { path: '/plants', component: () => import('./plant-catalog/CatalogListView.vue') },
  {
    path: '/plants/:id',
    component: () => import('./plant-catalog/PlantDetailView.vue'),
    props: true,
  },
  { path: '/settings', component: () => import('./settings/SettingsView.vue') },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

export const router = createRouter({ history: createWebHistory(), routes });

// Every page but the login needs a signed-in user; wait until the session is known, so a
// fresh page load doesn't bounce a signed-in user to /login.
router.beforeEach(async (to) => {
  if (to.meta.public) return true;
  const auth = useAuthStore();
  await auth.ready();
  return auth.user ? true : '/login';
});
