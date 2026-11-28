import { z } from 'zod';

export const LANGUAGES = ['en', 'cs'] as const;
export type Language = (typeof LANGUAGES)[number];

/** The user's settings; language is null until it's first saved. */
export const preferences = z.object({
  language: z.enum(LANGUAGES).nullable(),
});
export type Preferences = z.infer<typeof preferences>;

export const savePreferencesBody = z.object({
  language: z.enum(LANGUAGES),
  /**
   * Save only if no language is saved yet: the first sign-in remembers the browser's
   * language for the user's other devices without overwriting a choice made elsewhere.
   */
  only_if_unset: z.boolean().default(false),
});
