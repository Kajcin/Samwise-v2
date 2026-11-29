import './zod-config';
import '@fontsource/grenze-gotisch/500.css';
import './styles.scss';
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { setUnauthorizedHandler } from './core/api';
import { useAuthStore } from './core/auth';
import { startUserLanguage } from './core/user-language';
import { i18n } from './i18n';
import { router } from './router';

const app = createApp(App).use(createPinia()).use(router).use(i18n);

// A session that runs out mid-visit (30 days unused, or signed out elsewhere) leads to
// the login page.
const auth = useAuthStore();
setUnauthorizedHandler(() => {
  auth.signedOut();
  void router.push('/login');
});
startUserLanguage();

app.mount('#app');
