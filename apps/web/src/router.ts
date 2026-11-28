import { createRouter, createWebHistory } from 'vue-router';
import HomeView from './views/HomeView.vue';

// Routes are ported from the Angular app (src/app/app.routes.ts) feature by feature.
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: HomeView },
    // Failed Google sign-ins come back to /login?error=<code>; the real login screen is phase 5.
    { path: '/login', component: HomeView },
  ],
});
