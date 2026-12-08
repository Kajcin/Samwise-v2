import { z } from 'zod';

const optional = z
  .string()
  .trim()
  .transform((v) => v || undefined)
  .optional();

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.url(),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().positive().default(3000),

    /** Where the web app is served; sign-in redirects there and mutating requests must come from it. */
    APP_ORIGIN: z.url().default('http://localhost:5173'),
    /** Signs the short-lived cookie that carries the Google sign-in state. */
    SESSION_SECRET: z
      .string()
      .min(32, 'must be at least 32 characters (e.g. openssl rand -hex 32)'),

    /** Google OAuth client (the same one the old app used). Without it, Google sign-in is off. */
    GOOGLE_CLIENT_ID: optional,
    GOOGLE_CLIENT_SECRET: optional,
    /** Defaults to <APP_ORIGIN>/api/auth/google/callback; register it in the Google Cloud console. */
    GOOGLE_REDIRECT_URI: z.url().optional(),
    /** Google Calendar connect; defaults to <APP_ORIGIN>/api/calendar/callback. Register it too. */
    GOOGLE_CALENDAR_REDIRECT_URI: z.url().optional(),

    /** Sent to Wikipedia/Wikidata by the plant lookup; Wikimedia asks for contact details in it. */
    WIKIMEDIA_USER_AGENT: optional,
    /** Perenual API key (perenual.com/user/developer): care data in the plant lookup. Without it, that part is off. */
    PERENUAL_API_KEY: optional,

    /** Email/password login for local development. On by default in development, never in production. */
    PASSWORD_LOGIN: z.stringbool().optional(),
    /** Comma-separated emails that may create a new account with Google. Empty: anyone may. */
    SIGNUP_ALLOWED_EMAILS: optional,

    /** Folder for uploaded plant photos (relative to the working directory, or absolute). */
    PHOTO_DIR: z.string().default('storage/photos'),
  })
  .transform((env) => ({
    ...env,
    APP_ORIGIN: new URL(env.APP_ORIGIN).origin,
    GOOGLE_REDIRECT_URI:
      env.GOOGLE_REDIRECT_URI ?? `${new URL(env.APP_ORIGIN).origin}/api/auth/google/callback`,
    GOOGLE_CALENDAR_REDIRECT_URI:
      env.GOOGLE_CALENDAR_REDIRECT_URI ?? `${new URL(env.APP_ORIGIN).origin}/api/calendar/callback`,
    PASSWORD_LOGIN: env.PASSWORD_LOGIN ?? env.NODE_ENV === 'development',
    SIGNUP_ALLOWED_EMAILS: env.SIGNUP_ALLOWED_EMAILS
      ? env.SIGNUP_ALLOWED_EMAILS.split(',')
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean)
      : [],
  }))
  .refine((env) => !(env.NODE_ENV === 'production' && env.PASSWORD_LOGIN), {
    message: 'password login is for local development only',
    path: ['PASSWORD_LOGIN'],
  })
  // A server open to the internet: without the list, any Google account could sign up.
  .refine((env) => !(env.NODE_ENV === 'production' && env.SIGNUP_ALLOWED_EMAILS.length === 0), {
    message: 'list who may create an account (comma-separated emails)',
    path: ['SIGNUP_ALLOWED_EMAILS'],
  })
  .refine((env) => !env.GOOGLE_CLIENT_ID === !env.GOOGLE_CLIENT_SECRET, {
    message: 'set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither',
    path: ['GOOGLE_CLIENT_SECRET'],
  });

export type Config = z.infer<typeof envSchema>;

/** Reads and validates the environment; fails fast with every problem listed. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment:\n${problems.join('\n')}`);
  }
  return result.data;
}
