// The shared building blocks: API client, auth, user language, dialogs, icons, loaders and
// small helpers. Ports of the Angular app's core/**/*.spec.ts.
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { currentLang, i18n, useLang } from '../i18n';
import { fakeApi, reply, settle } from '../test-utils';
import { api, ApiError, NetworkError, query, setUnauthorizedHandler } from './api';
import { useAuthStore } from './auth';
import { useConfirm } from './confirm/confirm';
import ConfirmDialog from './confirm/ConfirmDialog.vue';
import { addDays, toIsoDate } from './dates';
import AppIcon from './icons/AppIcon.vue';
import { shrinkImage, UnreadableImageError } from './image-resize';
import AppLoading from './loading/AppLoading.vue';
import AppSpinner from './loading/AppSpinner.vue';
import AppModal from './modal/AppModal.vue';
import { saveLanguage, startUserLanguage } from './user-language';

beforeEach(() => {
  setActivePinia(createPinia());
  useLang('en');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setUnauthorizedHandler(null);
  document.body.innerHTML = '';
  document.body.className = '';
});

describe('api', () => {
  it('sends JSON and reads JSON back; 204 is undefined', async () => {
    const fake = fakeApi({ 'POST /api/beds': { id: 'b1' }, 'DELETE /api/beds/:id': undefined });
    expect(await api.post('/api/beds', { name: 'Herbs' })).toEqual({ id: 'b1' });
    expect(fake.calls[0]!.body).toEqual({ name: 'Herbs' });
    expect(await api.delete('/api/beds/b1')).toBeUndefined();
  });

  it('turns error answers into ApiError with the code and details', async () => {
    fakeApi({
      'DELETE /api/plants/:id': reply(409, { error: 'plant_in_garden', beds: ['Herbs'] }),
    });
    const err = await api.delete('/api/plants/p1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 409,
      code: 'plant_in_garden',
      details: { beds: ['Herbs'] },
    });
  });

  it('reports a server that does not answer as a NetworkError', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(api.get('/api/beds')).rejects.toBeInstanceOf(NetworkError);
  });

  it('calls the unauthorized handler when the session ran out, but not for /api/me', async () => {
    fakeApi({
      'GET /api/beds': reply(401, { error: 'unauthorized' }),
      'GET /api/me': reply(401, { error: 'unauthorized' }),
    });
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    await api.get('/api/me').catch(() => {});
    expect(handler).not.toHaveBeenCalled();
    await api.get('/api/beds').catch(() => {});
    expect(handler).toHaveBeenCalledOnce();
  });

  it('sends a Blob as is, with its type', async () => {
    const fake = fakeApi({ 'POST /api/plants/:id/photos/upload': { id: 'ph1' } });
    const blob = new Blob(['x'], { type: 'image/jpeg' });
    await api.post('/api/plants/p1/photos/upload', blob);
    expect(fake.calls[0]!.body).toBe(blob);
  });

  it('builds a query string from the values that are set', () => {
    expect(query({ status: 'open', until: undefined, n: 3 })).toBe('?status=open&n=3');
    expect(query({ until: null })).toBe('');
  });
});

describe('auth store', () => {
  it('asks the API once who is signed in', async () => {
    const fake = fakeApi({ 'GET /api/me': { id: 'u1', email: 'dev@samwise.local' } });
    const auth = useAuthStore();
    await Promise.all([auth.ready(), auth.ready()]);
    expect(auth.user).toEqual({ id: 'u1', email: 'dev@samwise.local' });
    expect(fake.calls).toHaveLength(1);
  });

  it('knows nobody when the session is missing', async () => {
    fakeApi({ 'GET /api/me': reply(401, { error: 'unauthorized' }) });
    const auth = useAuthStore();
    await auth.ready();
    expect(auth.user).toBeNull();
  });

  it('signs in with a password (development) and reports wrong credentials', async () => {
    const fake = fakeApi({
      'POST /api/auth/password': ({ body }) =>
        (body as { password: string }).password === 'pw'
          ? { id: 'u1', email: 'dev@samwise.local' }
          : reply(401, { error: 'wrong_email_or_password' }),
    });
    const auth = useAuthStore();
    expect(await auth.signInWithPassword('dev@samwise.local', 'wrong')).toBe(
      'wrong_email_or_password',
    );
    expect(auth.user).toBeNull();
    expect(await auth.signInWithPassword('dev@samwise.local', 'pw')).toBeNull();
    expect(auth.user?.email).toBe('dev@samwise.local');
    expect(fake.calls[1]!.body).toEqual({ email: 'dev@samwise.local', password: 'pw' });
  });

  it('signs out and forgets the user, even if the server is gone', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    const auth = useAuthStore();
    auth.user = { id: 'u1', email: 'a@example.com' };
    await auth.signOut().catch(() => {});
    expect(auth.user).toBeNull();
  });
});

describe('user language', () => {
  const languages = (list: string[]) =>
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(list);

  it('uses the browser’s language before sign-in, then the user’s saved one', async () => {
    languages(['cs-CZ']);
    fakeApi({ 'GET /api/preferences': { language: 'en' } });
    startUserLanguage();
    expect(currentLang()).toBe('cs');

    useAuthStore().user = { id: 'u1', email: 'a@example.com' };
    await settle();
    expect(currentLang()).toBe('en');
  });

  it('saves the browser’s language on a first sign-in, without overwriting one saved elsewhere', async () => {
    languages(['cs']);
    const fake = fakeApi({
      'GET /api/preferences': { language: null },
      'PUT /api/preferences': { language: 'cs' },
    });
    useAuthStore().user = { id: 'u1', email: 'a@example.com' };
    startUserLanguage();
    await settle();
    expect(fake.callsTo('PUT /api/preferences')[0]!.body).toEqual({
      language: 'cs',
      only_if_unset: true,
    });
    expect(currentLang()).toBe('cs');
  });

  it('saves a chosen language and switches to it', async () => {
    const fake = fakeApi({ 'PUT /api/preferences': { language: 'cs' } });
    await saveLanguage('cs');
    expect(fake.calls[0]!.body).toEqual({ language: 'cs' });
    expect(currentLang()).toBe('cs');
  });
});

describe('AppModal', () => {
  function host(open = true) {
    const isOpen = ref(open);
    const closed = vi.fn(() => (isOpen.value = false));
    const Host = defineComponent(() => () => [
      h('button', { id: 'opener' }, 'open'),
      h(AppModal, { open: isOpen.value, title: 'Add a bed', onClosed: closed }, () =>
        h('form', [
          h('div', { class: 'modal-body' }, [h('input', { id: 'name' })]),
          h('div', { class: 'modal-footer' }),
        ]),
      ),
    ]);
    const wrapper = mount(Host, { attachTo: document.body, global: { plugins: [i18n] } });
    return { wrapper, isOpen, closed };
  }

  it('opens with its title, focuses the first field and keeps the page behind still', async () => {
    const { wrapper, isOpen } = host(false);
    expect(wrapper.find('.modal').exists()).toBe(false);
    isOpen.value = true;
    await flushPromises();
    await nextTick();
    expect(wrapper.find('.modal-title').text()).toBe('Add a bed');
    expect(wrapper.find('.modal').attributes('aria-labelledby')).toBe(
      wrapper.find('.modal-title').attributes('id'),
    );
    expect(document.activeElement?.id).toBe('name');
    expect(document.body.classList).toContain('modal-open');
  });

  it('asks to close on ✕ and Escape, then gives the focus back', async () => {
    const { wrapper, isOpen, closed } = host(false);
    (wrapper.find('#opener').element as HTMLElement).focus();
    isOpen.value = true;
    await flushPromises();

    await wrapper.find('.btn-close').trigger('click');
    expect(closed).toHaveBeenCalledOnce();
    await flushPromises();
    expect(document.activeElement?.id).toBe('opener');
    expect(document.body.classList).not.toContain('modal-open');

    isOpen.value = true;
    await flushPromises();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(closed).toHaveBeenCalledTimes(2);
  });

  it('ignores a click outside the dialog', async () => {
    const { wrapper, closed } = host();
    await flushPromises();
    await wrapper.find('.modal').trigger('click');
    expect(closed).not.toHaveBeenCalled();
  });

  it('releases the page when removed while open (e.g. after navigating away)', async () => {
    const { wrapper } = host();
    await flushPromises();
    wrapper.unmount();
    expect(document.body.classList).not.toContain('modal-open');
  });
});

describe('ConfirmDialog', () => {
  const options = {
    title: 'Delete bed?',
    message: 'Herbs will be deleted.',
    confirmLabel: 'Delete',
    cancelLabel: 'Cancel',
    danger: true,
  };
  const mountDialog = () =>
    mount(ConfirmDialog, { attachTo: document.body, global: { plugins: [i18n] } });

  it('shows nothing until asked', () => {
    expect(mountDialog().find('.modal').exists()).toBe(false);
  });

  it('shows the question, with a red confirm button and the focus on Cancel', async () => {
    const wrapper = mountDialog();
    void useConfirm().ask(options);
    await flushPromises();
    await nextTick();
    expect(wrapper.find('#confirm-dialog-title').text()).toBe('Delete bed?');
    expect(wrapper.find('#confirm-dialog-message').text()).toBe('Herbs will be deleted.');
    expect(wrapper.find('.confirm').classes()).toContain('btn-danger');
    expect(document.activeElement?.classList).toContain('cancel');
  });

  it('answers yes on confirm and closes', async () => {
    const wrapper = mountDialog();
    const answer = useConfirm().ask(options);
    await flushPromises();
    await wrapper.find('.confirm').trigger('click');
    expect(await answer).toBe(true);
    expect(wrapper.find('.modal').exists()).toBe(false);
  });

  it('answers no on Cancel, the close button, Escape or a click outside', async () => {
    const wrapper = mountDialog();
    const confirm = useConfirm();
    for (const act of [
      () => wrapper.find('.cancel').trigger('click'),
      () => wrapper.find('.btn-close').trigger('click'),
      async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
      () => wrapper.find('.modal').trigger('click'),
    ]) {
      const answer = confirm.ask(options);
      await flushPromises();
      await act();
      expect(await answer).toBe(false);
    }
  });
});

describe('AppIcon', () => {
  it('draws the icon as SVG paths in the current text colour, at text size', () => {
    const svg = mount(AppIcon, { props: { name: 'house' } }).find('svg');
    expect(svg.attributes()).toMatchObject({
      width: '1em',
      height: '1em',
      fill: 'currentColor',
      viewBox: '0 0 16 16',
    });
    expect(svg.findAll('path').length).toBeGreaterThan(0);
  });

  it('draws a line icon with a stroke, on its 24 × 24 grid', () => {
    const svg = mount(AppIcon, { props: { name: 'seedling' } }).find('svg');
    expect(svg.attributes()).toMatchObject({
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
    });
  });

  it('keeps fill rules where the icon has them', () => {
    const path = mount(AppIcon, { props: { name: 'list-check' } }).find('path');
    expect(path.attributes('fill-rule')).toBe('evenodd');
  });

  it('is hidden from screen readers unless it has a label', () => {
    expect(
      mount(AppIcon, { props: { name: 'trash' } })
        .find('svg')
        .attributes('aria-hidden'),
    ).toBe('true');
    const labelled = mount(AppIcon, { props: { name: 'trash', label: 'Delete' } }).find('svg');
    expect(labelled.attributes()).toMatchObject({ role: 'img', 'aria-label': 'Delete' });
    expect(labelled.attributes('aria-hidden')).toBeUndefined();
  });
});

describe('AppLoading and AppSpinner', () => {
  it('tell screen readers what is loading, while the spinners stay decorative', () => {
    const loading = mount(AppLoading, { props: { text: 'Loading plants…', size: 'lg' } });
    expect(loading.attributes('role')).toBe('status');
    expect(loading.text()).toBe('Loading plants…');
    expect(loading.find('.spinner-border').attributes('aria-hidden')).toBe('true');
    expect(loading.classes()).toContain('flex-column');
    expect(mount(AppLoading, { props: { text: 'x' } }).classes()).not.toContain('flex-column');
    expect(mount(AppSpinner).find('.spinner-border').attributes('aria-hidden')).toBe('true');
  });
});

describe('dates', () => {
  it('formats the local calendar date as YYYY-MM-DD', () => {
    expect(toIsoDate(new Date(2026, 3, 5, 23, 30))).toBe('2026-04-05');
    expect(toIsoDate(new Date(2026, 11, 31, 0, 5))).toBe('2026-12-31');
  });

  it('moves by calendar days across month and year ends, whatever daylight saving does', () => {
    expect(toIsoDate(addDays(new Date(2026, 11, 30, 15), 7))).toBe('2027-01-06');
    expect(toIsoDate(addDays(new Date(2026, 2, 1), -1))).toBe('2026-02-28');
    // Europe switches to summer time on 2026-03-29.
    expect(toIsoDate(addDays(new Date(2026, 2, 28), 2))).toBe('2026-03-30');
  });
});

describe('shrinkImage', () => {
  // jsdom has no canvas drawing: fake the bitmap and the canvas, check the sizes asked for.
  function fakeCanvas(bitmap: { width: number; height: number }) {
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ ...bitmap, close: () => {} }));
    const sizes: [number, number][] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      sizes.push([this.width, this.height]);
      return {
        fillRect: () => {},
        drawImage: () => {},
        fillStyle: '',
      } as unknown as CanvasRenderingContext2D;
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) =>
      callback(new Blob(['jpeg'], { type: type ?? '' })),
    );
    return sizes;
  }

  it('scales a big photo down to 1600 px on its longer side, as JPEG', async () => {
    const sizes = fakeCanvas({ width: 3200, height: 1200 });
    const result = await shrinkImage(new Blob(['x']));
    expect(result.type).toBe('image/jpeg');
    expect(sizes).toEqual([[1600, 600]]);
  });

  it('keeps the size of a small picture', async () => {
    const sizes = fakeCanvas({ width: 400, height: 300 });
    await shrinkImage(new Blob(['x']));
    expect(sizes).toEqual([[400, 300]]);
  });

  it('refuses a file that isn’t a readable picture', async () => {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('bad image')));
    await expect(
      shrinkImage(new Blob(['not a picture'], { type: 'image/heic' })),
    ).rejects.toBeInstanceOf(UnreadableImageError);
  });
});
