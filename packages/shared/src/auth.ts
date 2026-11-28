import { z } from 'zod';

/** GET /api/me: the signed-in user. */
export const meResponse = z.object({
  id: z.guid(),
  email: z.string(),
});
export type Me = z.infer<typeof meResponse>;

/** POST /api/auth/password: the local development login. */
export const passwordLoginBody = z.object({
  email: z.string().trim().min(1),
  password: z.string().min(1),
});
export type PasswordLogin = z.infer<typeof passwordLoginBody>;

/** Error responses: a machine-readable code the web app translates. */
export const errorResponse = z.object({
  error: z.string(),
});
export type ErrorResponse = z.infer<typeof errorResponse>;

/**
 * Why a Google sign-in failed, passed to the web app as /login?error=<code>.
 * - state: the sign-in took too long or was started in another browser
 * - google: Google refused or didn't answer
 * - email_unverified: the Google account's email isn't verified
 * - not_allowed: new accounts are limited to SIGNUP_ALLOWED_EMAILS
 * - account_conflict: the email belongs to an account linked to another Google account
 */
export const signInErrors = [
  'state',
  'google',
  'email_unverified',
  'not_allowed',
  'account_conflict',
] as const;
export type SignInError = (typeof signInErrors)[number];
