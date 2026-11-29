import { z } from 'zod';

/**
 * The user's Google Calendar connection:
 * - connected: tasks are synced to the "Samwise" calendar
 * - not_connected: never connected, or disconnected in Settings
 * - revoked: the user removed Samwise's access in their Google account (reconnect)
 * - calendar_deleted: the user deleted the "Samwise" calendar in Google (reconnect)
 */
export const CALENDAR_STATUSES = [
  'connected',
  'not_connected',
  'revoked',
  'calendar_deleted',
] as const;
export type CalendarStatusName = (typeof CALENDAR_STATUSES)[number];

export const calendarStatus = z.object({
  /** False when the server has no Google client configured: the calendar can't be connected. */
  available: z.boolean(),
  status: z.enum(CALENDAR_STATUSES),
  /** Task changes still waiting to reach Google Calendar. */
  pending: z.number().int(),
});
export type CalendarStatus = z.infer<typeof calendarStatus>;

export const disconnectCalendarResponse = z.object({
  /**
   * False when Samwise had no access left to delete the "Samwise" calendar with (the user
   * removed it in their Google account): it's still there for them to delete.
   */
  calendar_deleted: z.boolean(),
});
export type DisconnectCalendarResponse = z.infer<typeof disconnectCalendarResponse>;

/**
 * Why connecting failed, in `/settings?calendar_error=<code>` after Google's redirect.
 * On success the redirect carries `?calendar=connected`.
 */
export const CALENDAR_CONNECT_ERRORS = [
  'access_denied', // the user pressed Cancel at Google
  'state_mismatch', // the redirect doesn't belong to a connect this browser started
  'google_rejected_code',
  'connect_failed',
] as const;
export type CalendarConnectError = (typeof CALENDAR_CONNECT_ERRORS)[number];
