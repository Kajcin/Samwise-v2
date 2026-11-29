import {
  CALENDAR_CONNECT_ERRORS,
  type CalendarConnectError,
  type CalendarStatus,
  type DisconnectCalendarResponse,
} from '@samwise/shared';
import { api } from '../core/api';
import { msg, type Message } from '../i18n';

/**
 * Connecting is a full-page visit: the API sends the browser to Google and back to
 * /settings?calendar=connected (or ?calendar_error=<code>).
 */
export const CALENDAR_CONNECT_URL = '/api/calendar/connect';

export const calendarApi = {
  /** The signed-in user's connection (the credentials stay on the server). */
  status: () => api.get<CalendarStatus>('/api/calendar'),
  /** Deletes the "Samwise" calendar in Google and forgets the connection. */
  disconnect: () => api.post<DisconnectCalendarResponse>('/api/calendar/disconnect'),
};

/** Shown when Samwise's server didn't answer, so nothing changed. */
export function unreachable(key: 'unreachableConnect' | 'unreachableDisconnect'): Message[] {
  const message = msg(`settings.calendar.errors.${key}`);
  return import.meta.env.DEV ? [message, msg('settings.calendar.errors.devHint')] : [message];
}

/** Codes from Google's redirect back (through the API) that have their own text. */
const CONNECT_ERRORS = new Set<string>(
  CALENDAR_CONNECT_ERRORS.filter(
    (code): code is Exclude<CalendarConnectError, 'connect_failed'> => code !== 'connect_failed',
  ),
);

export function connectErrorMessage(code: string): Message[] {
  return [
    msg(
      CONNECT_ERRORS.has(code)
        ? `settings.calendar.errors.${code}`
        : 'settings.calendar.errors.connectFailed',
    ),
  ];
}

/** Why syncing stopped, for a connection that broke on Google's side. */
export const RECONNECT_MESSAGES: Partial<Record<CalendarStatus['status'], string>> = {
  revoked: 'settings.calendar.reconnectRevoked',
  calendar_deleted: 'settings.calendar.reconnectDeleted',
};
