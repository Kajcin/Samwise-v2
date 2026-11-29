import type { Preferences } from '@samwise/shared';
import { watch } from 'vue';
import { browserLanguage, useLang, type Lang } from '../i18n';
import { api } from './api';
import { useAuthStore } from './auth';

/**
 * Which language the app speaks:
 *  - before sign-in, the browser's language;
 *  - once signed in, the user's saved language;
 *  - on a user's first sign-in, the browser's language, saved as theirs (without
 *    overwriting one saved meanwhile on another device).
 * Started once at app start-up (main.ts).
 */
export function startUserLanguage(): void {
  const auth = useAuthStore();
  useLang(browserLanguage());
  watch(
    () => auth.user?.id ?? null,
    (userId) => {
      if (userId) void applySaved();
    },
    { immediate: true },
  );
}

async function applySaved(): Promise<void> {
  try {
    const saved = await api.get<Preferences>('/api/preferences');
    if (saved.language) {
      useLang(saved.language);
      return;
    }
    // First sign-in: keep the browser's language, and remember it for the user's other devices.
    const stored = await api.put<Preferences>('/api/preferences', {
      language: browserLanguage(),
      only_if_unset: true,
    });
    useLang(stored.language ?? browserLanguage());
  } catch (err) {
    console.error('Could not load the language setting:', err);
  }
}

/** Saves the signed-in user's language and switches to it. */
export async function saveLanguage(lang: Lang): Promise<void> {
  await api.put<Preferences>('/api/preferences', { language: lang });
  useLang(lang);
}
