// The app shell and the login page. Ports of the Angular app's app.spec.ts and the login
// behaviour.
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App.vue';
import { useAuthStore } from './core/auth';
import LoginView from './login/LoginView.vue';
import { fakeApi, mountPage, reply, settle } from './test-utils';

const page = { template: '<main>page</main>' };
const routes = ['/', '/tasks', '/garden', '/plants', '/settings', '/login'].map((path) => ({
  path,
  component: page,
}));
const user = { id: 'u1', email: 'dev@samwise.local' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('hides the navigation when signed out', async () => {
    const { wrapper } = await mountPage(App, { routes, user: null });
    expect(wrapper.find('nav').exists()).toBe(false);
  });

  it('shows the navigation and the user when signed in', async () => {
    const { wrapper } = await mountPage(App, { routes, user });
    const nav = wrapper.find('nav');
    expect(nav.findAll('.navbar-nav a').map((a) => a.text())).toEqual([
      'Dashboard',
      'Tasks',
      'Garden',
      'Plant catalog',
      'Settings',
    ]);
    expect(nav.text()).toContain('dev@samwise.local');
  });

  it('marks the current page, the dashboard only on its own address', async () => {
    const { wrapper, router } = await mountPage(App, { routes, user, path: '/garden' });
    const active = () => wrapper.findAll('.navbar-nav a.active').map((a) => a.text());
    expect(active()).toEqual(['Garden']);
    await router.push('/');
    await settle();
    expect(active()).toEqual(['Dashboard']);
  });

  it('shows the logo next to the name, as decoration (the name says it)', async () => {
    const { wrapper } = await mountPage(App, { routes, user });
    const brand = wrapper.find('.navbar-brand');
    expect(brand.find('img').attributes()).toMatchObject({ src: '/logo-mark.svg', alt: '' });
    expect(brand.text()).toBe('Samwise');
    expect(brand.attributes('href')).toBe('/');
  });

  it('opens and closes the menu on narrow screens; picking a page or the logo closes it', async () => {
    const { wrapper } = await mountPage(App, { routes, user, path: '/tasks' });
    const toggler = wrapper.find('.navbar-toggler');
    const menu = () => wrapper.find('#app-menu');

    expect(menu().classes()).not.toContain('show');
    await toggler.trigger('click');
    expect(menu().classes()).toContain('show');
    expect(toggler.attributes('aria-expanded')).toBe('true');
    await menu().find('a').trigger('click');
    expect(menu().classes()).not.toContain('show');

    await toggler.trigger('click');
    await wrapper.find('.navbar-brand').trigger('click');
    expect(menu().classes()).not.toContain('show');
  });

  it('signs out and returns to the login page', async () => {
    const fake = fakeApi({ 'POST /api/auth/logout': undefined });
    const { wrapper, router } = await mountPage(App, { routes, user });
    await wrapper.find('button.sign-out').trigger('click');
    await settle();
    expect(fake.callsTo('POST /api/auth/logout')).toHaveLength(1);
    expect(useAuthStore().user).toBeNull();
    expect(router.currentRoute.value.path).toBe('/login');
  });
});

describe('LoginView', () => {
  const loginRoutes = [
    { path: '/login', component: LoginView },
    { path: '/', component: page },
  ];

  it('offers Google sign-in, which goes through the API', async () => {
    const { wrapper } = await mountPage(LoginView, {
      routes: loginRoutes,
      path: '/login',
      user: null,
    });
    const google = wrapper.find('a.google-sign-in');
    expect(google.attributes('href')).toBe('/api/auth/google');
    expect(google.text()).toBe('Sign in with Google');
    expect(wrapper.find('img.login-logo').attributes('alt')).toBe('');
    expect(wrapper.find('[role=alert]').exists()).toBe(false);
  });

  it('says why a Google sign-in failed', async () => {
    const { wrapper } = await mountPage(LoginView, {
      routes: loginRoutes,
      path: '/login?error=not_allowed',
      user: null,
    });
    expect(wrapper.find('[role=alert]').text()).toContain('can’t create a Samwise account');
  });

  it('signs in with the development password, or says the password is wrong', async () => {
    fakeApi({
      'POST /api/auth/password': ({ body }) =>
        (body as { password: string }).password === 'samwise-dev'
          ? user
          : reply(401, { error: 'wrong_email_or_password' }),
    });
    const { wrapper, router } = await mountPage(LoginView, {
      routes: loginRoutes,
      path: '/login',
      user: null,
    });
    await wrapper.find('#dev-password').setValue('nope');
    await wrapper.find('form').trigger('submit');
    await settle();
    expect(wrapper.find('[role=alert]').text()).toBe('Wrong email or password.');

    await wrapper.find('#dev-password').setValue('samwise-dev');
    await wrapper.find('form').trigger('submit');
    await settle();
    expect(router.currentRoute.value.path).toBe('/');
    expect(useAuthStore().user).toEqual(user);
  });

  it('sends a signed-in user on to the app', async () => {
    const { router } = await mountPage(LoginView, { routes: loginRoutes, path: '/login', user });
    await settle();
    expect(router.currentRoute.value.path).toBe('/');
  });
});
