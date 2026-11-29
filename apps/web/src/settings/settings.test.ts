// Settings. Port of the Angular app's settings.component.spec.ts and calendar.service.spec.ts,
// adapted to connecting through the API's redirect, with the API faked behind fetch.
import type { CalendarStatus } from '@samwise/shared';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useConfirm, type ConfirmOptions } from '../core/confirm/confirm';
import { currentLang, msg, useLang } from '../i18n';
import { fakeApi, mountPage, reply, settle, type Endpoint } from '../test-utils';
import { connectErrorMessage } from './calendar-api';
import SettingsView from './SettingsView.vue';

const status = (
  s: CalendarStatus['status'],
  extra: Partial<CalendarStatus> = {},
): CalendarStatus => ({
  available: true,
  status: s,
  pending: 0,
  ...extra,
});

async function render(
  calendar: CalendarStatus | Endpoint,
  extra: Record<string, Endpoint> = {},
  path = '/settings',
) {
  const api = fakeApi({ 'GET /api/calendar': calendar as Endpoint, ...extra });
  const navigate = vi.fn();
  const routes = [{ path: '/settings', component: SettingsView, props: { navigate } }];
  const { wrapper, router } = await mountPage(
    { template: '<RouterView />' },
    { routes, path, user: { id: 'me', email: 'dev@samwise.local' } },
  );
  const ask = vi.fn<(o: ConfirmOptions) => Promise<boolean>>().mockResolvedValue(true);
  useConfirm().ask = ask;
  await settle();
  return { wrapper, router, api, ask, navigate };
}
const calendarCard = (w: VueWrapper) => w.find('section.calendar');

afterEach(() => {
  vi.unstubAllGlobals();
  useLang('en');
  document.body.innerHTML = '';
});

describe('connectErrorMessage', () => {
  it('has its own text for the known codes, a general one for the rest', () => {
    expect(connectErrorMessage('access_denied')).toEqual([
      msg('settings.calendar.errors.access_denied'),
    ]);
    expect(connectErrorMessage('state_mismatch')).toEqual([
      msg('settings.calendar.errors.state_mismatch'),
    ]);
    expect(connectErrorMessage('google_rejected_code')).toEqual([
      msg('settings.calendar.errors.google_rejected_code'),
    ]);
    expect(connectErrorMessage('connect_failed')).toEqual([
      msg('settings.calendar.errors.connectFailed'),
    ]);
    expect(connectErrorMessage('nonsense')).toEqual([
      msg('settings.calendar.errors.connectFailed'),
    ]);
  });
});

describe('SettingsView', () => {
  it('shows the account and a Connect button when not connected', async () => {
    const { wrapper } = await render(status('not_connected'));
    expect(wrapper.text()).toContain('dev@samwise.local');
    expect(calendarCard(wrapper).text()).toContain('Not connected');
    expect(wrapper.find('button.connect').exists()).toBe(true);
    expect(wrapper.find('button.disconnect').exists()).toBe(false);
  });

  it('says when the server has no Google Calendar set up, offering no Connect button', async () => {
    const { wrapper } = await render(status('not_connected', { available: false }));
    expect(wrapper.find('.unavailable').exists()).toBe(true);
    expect(wrapper.find('button.connect').exists()).toBe(false);
  });

  describe('language', () => {
    it('offers English and Czech, showing the current language', async () => {
      const { wrapper } = await render(status('not_connected'));
      const options = wrapper.findAll('#language option');
      expect(options.map((o) => [o.attributes('value'), o.text()])).toEqual([
        ['en', 'English'],
        ['cs', 'Čeština'],
      ]);
      expect((wrapper.find('#language').element as HTMLSelectElement).value).toBe('en');
    });

    it('switches to Czech: saves it for the account and translates the page', async () => {
      const { wrapper, api } = await render(status('not_connected'), {
        'PUT /api/preferences': { language: 'cs' },
      });
      await wrapper.find('#language').setValue('cs');
      await settle();
      expect(api.callsTo('PUT /api/preferences')[0]!.body).toEqual({ language: 'cs' });
      expect(currentLang()).toBe('cs');
      expect(wrapper.find('h1').text()).toBe('Nastavení');
      expect(wrapper.find('.language [role=status]').text()).toBe('Jazyk byl uložen.');
    });

    it('mentions the calendar when a connected user changes language', async () => {
      const { wrapper } = await render(status('connected'), {
        'PUT /api/preferences': { language: 'cs' },
      });
      await wrapper.find('#language').setValue('cs');
      await settle();
      expect(wrapper.find('.language [role=status]').text()).toContain('kalendáři');
    });

    it('shows an error when the language could not be saved', async () => {
      const { wrapper } = await render(status('not_connected'), {
        'PUT /api/preferences': reply(500, { error: 'internal_error' }),
      });
      await wrapper.find('#language').setValue('cs');
      await settle();
      expect(wrapper.find('.language [role=alert]').text()).toContain('Couldn’t save the language');
      expect(currentLang()).toBe('en');
    });
  });

  describe('Google Calendar', () => {
    it('shows the connection, changes still on their way, and a Disconnect button when connected', async () => {
      const { wrapper } = await render(status('connected', { pending: 3 }));
      expect(calendarCard(wrapper).text()).toContain('Connected');
      expect(wrapper.find('.pending').text()).toBe(
        '3 changes are still on the way to Google Calendar.',
      );
      expect(wrapper.find('button.disconnect').exists()).toBe(true);
      expect(wrapper.find('button.connect').exists()).toBe(false);
    });

    it('explains a revoked connection, or a deleted calendar, and offers to reconnect', async () => {
      let { wrapper } = await render(status('revoked'));
      expect(wrapper.find('.reconnect').text()).toContain(
        'access to your Google Calendar was removed',
      );
      expect(wrapper.find('button.connect').text()).toContain('Reconnect');

      ({ wrapper } = await render(status('calendar_deleted')));
      expect(wrapper.find('.reconnect').text()).toContain('calendar was deleted');
      expect(wrapper.find('button.disconnect').exists()).toBe(true);
    });

    it('goes to Google through the API to connect', async () => {
      const { wrapper, navigate } = await render(status('not_connected'));
      await wrapper.find('button.connect').trigger('click');
      expect(navigate).toHaveBeenCalledWith('/api/calendar/connect');
      expect(wrapper.find('button.connect').attributes('aria-busy')).toBe('true');
    });

    it('says how many tasks are on their way after coming back connected, then cleans the address', async () => {
      const { wrapper, router } = await render(
        status('connected', { pending: 12 }),
        {},
        '/settings?calendar=connected',
      );
      expect(calendarCard(wrapper).find('[role=status]').text()).toBe(
        'Google Calendar connected. 12 upcoming tasks are being added to your “Samwise” calendar.',
      );
      expect(router.currentRoute.value.fullPath).toBe('/settings');
    });

    it('explains when the user declined in Google, or the connect failed', async () => {
      let { wrapper, router } = await render(
        status('not_connected'),
        {},
        '/settings?calendar_error=access_denied',
      );
      expect(calendarCard(wrapper).find('[role=alert]').text()).toContain(
        'didn’t allow calendar access',
      );
      expect(router.currentRoute.value.fullPath).toBe('/settings');

      ({ wrapper } = await render(
        status('not_connected'),
        {},
        '/settings?calendar_error=state_mismatch',
      ));
      expect(calendarCard(wrapper).find('[role=alert]').text()).toContain(
        'didn’t match this browser',
      );

      ({ wrapper } = await render(
        status('not_connected'),
        {},
        '/settings?calendar_error=connect_failed',
      ));
      expect(calendarCard(wrapper).find('[role=alert]').text()).toContain('Couldn’t connect');
    });

    it('disconnects after confirmation and shows the result', async () => {
      let state = status('connected');
      const { wrapper, api, ask } = await render(() => state, {
        'POST /api/calendar/disconnect': () => {
          state = status('not_connected');
          return { calendar_deleted: true };
        },
      });
      await wrapper.find('button.disconnect').trigger('click');
      await settle();
      expect(ask.mock.calls[0]![0]).toMatchObject({ danger: true });
      expect(ask.mock.calls[0]![0].message).toContain('deletes your “Samwise” calendar');
      expect(api.callsTo('POST /api/calendar/disconnect')).toHaveLength(1);
      expect(calendarCard(wrapper).find('[role=status]').text()).toContain('was deleted');
      expect(wrapper.find('button.connect').exists()).toBe(true);
    });

    it('says so when the calendar could not be deleted (access already removed)', async () => {
      const { wrapper } = await render(status('revoked'), {
        'POST /api/calendar/disconnect': { calendar_deleted: false },
      });
      await wrapper.find('button.disconnect').trigger('click');
      await settle();
      expect(calendarCard(wrapper).find('[role=status]').text()).toContain(
        'delete it in Google Calendar',
      );
    });

    it('does nothing when the confirmation is cancelled', async () => {
      const { wrapper, api, ask } = await render(status('connected'));
      ask.mockResolvedValue(false);
      await wrapper.find('button.disconnect').trigger('click');
      await settle();
      expect(api.callsTo('POST /api/calendar/disconnect')).toHaveLength(0);
    });

    it('shows an error when disconnecting fails, and stays connected', async () => {
      const { wrapper } = await render(status('connected'), {
        'POST /api/calendar/disconnect': reply(502, { error: 'disconnect_failed' }),
      });
      await wrapper.find('button.disconnect').trigger('click');
      await settle();
      expect(calendarCard(wrapper).find('[role=alert]').text()).toContain('Couldn’t disconnect');
      expect(wrapper.find('button.disconnect').exists()).toBe(true);
    });

    it("says when Samwise's server can't be reached while disconnecting", async () => {
      const { wrapper } = await render(status('connected'));
      vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
      await wrapper.find('button.disconnect').trigger('click');
      await settle();
      expect(calendarCard(wrapper).find('[role=alert]').text()).toContain('couldn’t be reached');
    });

    it('shows an error when the status can’t be checked', async () => {
      const { wrapper } = await render(reply(500, { error: 'internal_error' }));
      expect(calendarCard(wrapper).find('[role=alert]').text()).toContain('Couldn’t check');
    });
  });
});
