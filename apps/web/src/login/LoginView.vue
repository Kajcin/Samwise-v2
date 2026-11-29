<script setup lang="ts">
import { signInErrors, type SignInError } from '@samwise/shared';
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { GOOGLE_SIGN_IN_URL, useAuthStore } from '../core/auth';
import AppIcon from '../core/icons/AppIcon.vue';
import { t } from '../i18n';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();

// Local development only: email/password login for the user created by `pnpm dev:user`.
const devEmailLogin = import.meta.env.DEV;
const email = ref('dev@samwise.local');
const password = ref('');
const devError = ref<string | null>(null);

/** Why a Google sign-in came back here (/login?error=<code>). */
const googleError = computed(() => {
  const code = route.query.error;
  if (typeof code !== 'string') return null;
  return signInErrors.includes(code as SignInError)
    ? `login.errors.${code}`
    : 'login.errors.google';
});

onMounted(async () => {
  // Already signed in (e.g. opened /login directly): go to the app.
  await auth.ready();
  if (auth.user) await router.replace('/');
});

async function devSignIn() {
  const error = await auth.signInWithPassword(email.value, password.value);
  devError.value =
    error === null
      ? null
      : error === 'wrong_email_or_password'
        ? 'login.errors.wrong_email_or_password'
        : 'login.errors.failed';
  if (!error) await router.push('/');
}
</script>

<template>
  <main class="container py-5">
    <div class="row justify-content-center">
      <div class="col-sm-10 col-md-7 col-lg-5">
        <div class="card shadow-sm">
          <div class="card-body p-4 text-center">
            <img class="login-logo mb-2" src="/logo.svg" width="120" height="120" alt="" />
            <h1 class="wordmark mb-2">Samwise</h1>
            <p class="text-body-secondary mb-4">{{ t('login.tagline') }}</p>
            <div v-if="googleError" class="alert alert-danger text-start" role="alert">
              {{ t(googleError) }}
            </div>
            <!-- A link, not a button: the API answers with a redirect to Google. -->
            <a class="btn btn-primary btn-lg w-100 google-sign-in" :href="GOOGLE_SIGN_IN_URL">
              <AppIcon name="google" class="me-2" />{{ t('login.google') }}
            </a>
          </div>
        </div>

        <div v-if="devEmailLogin" class="card mt-4 border-warning-subtle">
          <div class="card-body p-4">
            <form novalidate @submit.prevent="devSignIn">
              <h2 class="h6 text-body-secondary mb-3">{{ t('login.devTitle') }}</h2>
              <div class="mb-3">
                <label class="form-label" for="dev-email">{{ t('login.email') }}</label>
                <input
                  id="dev-email"
                  v-model="email"
                  class="form-control"
                  type="email"
                  autocomplete="username"
                />
              </div>
              <div class="mb-3">
                <label class="form-label" for="dev-password">{{ t('login.password') }}</label>
                <input
                  id="dev-password"
                  v-model="password"
                  class="form-control"
                  type="password"
                  autocomplete="current-password"
                />
              </div>
              <button type="submit" class="btn btn-outline-secondary">
                {{ t('login.signIn') }}
              </button>
              <div v-if="devError" class="alert alert-danger mt-3 mb-0" role="alert">
                {{ t(devError) }}
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  </main>
</template>
