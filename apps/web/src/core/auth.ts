import type { Me } from '@samwise/shared';
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api, ApiError } from './api';

/** Starts Google sign-in: the API redirects to Google and back (failures: /login?error=…). */
export const GOOGLE_SIGN_IN_URL = '/api/auth/google';

/**
 * Who is signed in. The session is an httpOnly cookie the browser holds; `ready()` asks
 * the API once who it belongs to, and the router waits for that before deciding.
 */
export const useAuthStore = defineStore('auth', () => {
  const user = ref<Me | null>(null);
  let loading: Promise<void> | null = null;

  /** Resolves once the current session is known (asked once, then remembered). */
  function ready(): Promise<void> {
    loading ??= api
      .get<Me>('/api/me')
      .then((me) => {
        user.value = me;
      })
      .catch((err: unknown) => {
        if (!(err instanceof ApiError && err.status === 401)) {
          console.error('Could not check the session:', err);
        }
        user.value = null;
      });
    return loading;
  }

  /**
   * Local development only (the API refuses it in production). Returns null on success,
   * or the error code.
   */
  async function signInWithPassword(email: string, password: string): Promise<string | null> {
    try {
      user.value = await api.post<Me>('/api/auth/password', { email, password });
      loading = Promise.resolve();
      return null;
    } catch (err) {
      return err instanceof ApiError ? err.code : 'network';
    }
  }

  async function signOut(): Promise<void> {
    try {
      await api.post('/api/auth/logout');
    } finally {
      signedOut();
    }
  }

  /** Forget the user (signed out, or the session ran out). */
  function signedOut(): void {
    user.value = null;
    loading = Promise.resolve();
  }

  return { user, ready, signInWithPassword, signOut, signedOut };
});
