<script setup lang="ts">
// Settings: the account, the language, and the Google Calendar connection. Ported from the
// Angular app's settings.component; connecting now goes through the API's redirect to
// Google (it comes back here with ?calendar=connected or ?calendar_error=<code>).
import type { CalendarStatus } from '@samwise/shared';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NetworkError } from '../core/api';
import { useAuthStore } from '../core/auth';
import { useConfirm } from '../core/confirm/confirm';
import { messageOf } from '../core/errors';
import AppIcon from '../core/icons/AppIcon.vue';
import AppLoading from '../core/loading/AppLoading.vue';
import AppSpinner from '../core/loading/AppSpinner.vue';
import { saveLanguage } from '../core/user-language';
import { currentLang, LANG_NAMES, LANGS, msg, t, text, type Lang, type Message } from '../i18n';
import {
  CALENDAR_CONNECT_URL,
  calendarApi,
  connectErrorMessage,
  RECONNECT_MESSAGES,
  unreachable,
} from './calendar-api';

const props = withDefaults(
  defineProps<{
    /** Goes to Google (through the API); replaceable in tests. */
    navigate?: (url: string) => void;
  }>(),
  { navigate: (url: string) => window.location.assign(url) },
);

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const confirm = useConfirm();

// --- Language ------------------------------------------------------------------------------

const languageStatus = ref<Message | null>(null);
const languageError = ref<Message | null>(null);
const savingLanguage = ref(false);

async function changeLanguage(event: Event) {
  const lang = (event.target as HTMLSelectElement).value as Lang;
  if (!LANGS.includes(lang) || lang === currentLang()) return;
  languageStatus.value = null;
  languageError.value = null;
  savingLanguage.value = true;
  try {
    await saveLanguage(lang);
    // Event titles are in the user's language; the API queues them to be updated.
    languageStatus.value = msg(
      connection.value?.status === 'connected'
        ? 'settings.language.savedCalendar'
        : 'settings.language.saved',
    );
  } catch (e) {
    languageError.value = msg('settings.language.error', { detail: messageOf(e) });
  } finally {
    savingLanguage.value = false;
  }
}

// --- Google Calendar -----------------------------------------------------------------------

/** null while checking. */
const connection = ref<CalendarStatus | null>(null);
const reconnectMessage = computed(() => {
  const key = RECONNECT_MESSAGES[connection.value?.status ?? 'connected'];
  return key ? t(key) : '';
});
/** The calendar action running: going to Google, or disconnecting. */
const busyAction = ref<'connect' | 'disconnect' | null>(null);
const busy = computed(() => busyAction.value !== null);
const status = ref<Message[] | null>(null);
const error = ref<Message[] | null>(null);

async function refreshStatus() {
  try {
    connection.value = await calendarApi.status();
  } catch (e) {
    // After a failed disconnect, its message says more than this one would.
    error.value ??= [msg('settings.calendar.errors.check', { detail: messageOf(e) })];
  }
}

function connectCalendar() {
  status.value = null;
  error.value = null;
  busyAction.value = 'connect';
  props.navigate(CALENDAR_CONNECT_URL);
}

async function disconnectCalendar() {
  const deletesCalendar = connection.value?.status === 'connected';
  const confirmed = await confirm.ask({
    title: t('settings.calendar.disconnectTitle'),
    message: t(
      deletesCalendar
        ? 'settings.calendar.confirmDisconnect'
        : 'settings.calendar.confirmDisconnectBroken',
    ),
    confirmLabel: t('settings.calendar.disconnect'),
    cancelLabel: t('common.cancel'),
    danger: deletesCalendar,
    confirmIcon: 'calendar-x',
  });
  if (!confirmed) return;

  status.value = null;
  error.value = null;
  busyAction.value = 'disconnect';
  try {
    const result = await calendarApi.disconnect();
    status.value = [
      msg(
        result.calendar_deleted
          ? 'settings.calendar.disconnected'
          : 'settings.calendar.disconnectedKept',
      ),
    ];
  } catch (e) {
    error.value =
      e instanceof NetworkError
        ? unreachable('unreachableDisconnect')
        : [msg('settings.calendar.errors.disconnectFailed')];
  } finally {
    busyAction.value = null;
  }
  await refreshStatus();
}

async function init() {
  // Back from Google: say how it went, and drop it from the address bar.
  const connected = route.query.calendar === 'connected';
  const connectError = route.query.calendar_error;
  if (connected || typeof connectError === 'string') {
    void router.replace({ query: {} });
  }
  if (typeof connectError === 'string') error.value = connectErrorMessage(connectError);
  await refreshStatus();
  if (connected && connection.value?.status === 'connected') {
    status.value = [msg('settings.calendar.connectedStatus', { count: connection.value.pending })];
  }
}
void init();
</script>

<template>
  <main class="container pb-5">
    <h1 class="mb-4">{{ t('settings.heading') }}</h1>

    <div class="row g-4">
      <div class="col-lg-8">
        <section class="card mb-4">
          <div class="card-body">
            <h2 class="h5 card-title">{{ t('settings.account') }}</h2>
            <p class="mb-0">
              {{ t('settings.signedInAs') }} <strong>{{ auth.user?.email }}</strong>
            </p>
          </div>
        </section>

        <section class="card mb-4 language">
          <div class="card-body">
            <h2 class="h5 card-title">{{ t('settings.language.heading') }}</h2>
            <label class="form-label visually-hidden" for="language">{{
              t('settings.language.label')
            }}</label>
            <select
              id="language"
              class="form-select"
              name="language"
              :disabled="savingLanguage"
              @change="changeLanguage"
            >
              <option
                v-for="lang in LANGS"
                :key="lang"
                :value="lang"
                :selected="currentLang() === lang"
                :lang="lang"
              >
                {{ LANG_NAMES[lang] }}
              </option>
            </select>
            <p class="form-text mb-0">{{ t('settings.language.hint') }}</p>
            <div v-if="languageStatus" class="alert alert-success mt-3 mb-0" role="status">
              {{ text(languageStatus) }}
            </div>
            <div v-if="languageError" class="alert alert-danger mt-3 mb-0" role="alert">
              {{ text(languageError) }}
            </div>
          </div>
        </section>

        <section class="card calendar">
          <div class="card-body">
            <h2 class="h5 card-title">
              <AppIcon name="calendar-check" class="text-primary me-2" />{{
                t('settings.calendar.heading')
              }}
            </h2>
            <p class="text-body-secondary">{{ t('settings.calendar.intro') }}</p>

            <div v-if="status" class="alert alert-success" role="status">{{ text(status) }}</div>
            <div v-if="error" class="alert alert-danger" role="alert">{{ text(error) }}</div>

            <AppLoading
              v-if="busyAction === 'disconnect'"
              class="mb-3 calendar-busy"
              size="lg"
              :text="t('settings.calendar.disconnecting')"
            />

            <!-- Small on purpose: a quick check on one line; a large one would make the card jump. -->
            <AppLoading v-if="connection === null" :text="t('settings.calendar.checking')" />
            <template v-else-if="connection.status === 'connected'">
              <p>
                <span class="badge text-bg-success me-1">{{
                  t('settings.calendar.connected')
                }}</span>
                {{ t('settings.calendar.connectedText') }}
              </p>
              <p v-if="connection.pending" class="small text-body-secondary pending">
                {{ t('settings.calendar.pending', { count: connection.pending }) }}
              </p>
              <button
                type="button"
                class="btn btn-outline-danger disconnect"
                :disabled="busy"
                :aria-busy="busyAction === 'disconnect'"
                @click="disconnectCalendar"
              >
                <AppSpinner v-if="busyAction === 'disconnect'" class="me-1" />
                <AppIcon v-else name="calendar-x" class="me-1" />{{
                  t('settings.calendar.disconnect')
                }}
              </button>
              <p class="form-text mb-0">{{ t('settings.calendar.disconnectHint') }}</p>
            </template>
            <template v-else-if="connection.status === 'not_connected'">
              <p>
                <span class="badge text-bg-secondary">{{
                  t('settings.calendar.notConnected')
                }}</span>
              </p>
              <p v-if="!connection.available" class="text-body-secondary unavailable">
                {{ t('settings.calendar.unavailable') }}
              </p>
              <button
                v-else
                type="button"
                class="btn btn-primary connect"
                :disabled="busy"
                :aria-busy="busyAction === 'connect'"
                @click="connectCalendar"
              >
                <AppSpinner v-if="busyAction === 'connect'" class="me-1" />
                <AppIcon v-else name="calendar-plus" class="me-1" />{{
                  t('settings.calendar.connect')
                }}
              </button>
            </template>
            <template v-else>
              <div class="alert alert-warning reconnect" role="alert">
                <AppIcon name="exclamation-triangle" class="me-1" /><strong>{{
                  t('settings.calendar.syncStopped')
                }}</strong>
                {{ reconnectMessage }}
              </div>
              <div class="d-flex flex-wrap gap-2">
                <button
                  v-if="connection.available"
                  type="button"
                  class="btn btn-primary connect"
                  :disabled="busy"
                  :aria-busy="busyAction === 'connect'"
                  @click="connectCalendar"
                >
                  <AppSpinner v-if="busyAction === 'connect'" class="me-1" />
                  <AppIcon v-else name="arrow-repeat" class="me-1" />{{
                    t('settings.calendar.reconnect')
                  }}
                </button>
                <button
                  type="button"
                  class="btn btn-outline-danger disconnect"
                  :disabled="busy"
                  :aria-busy="busyAction === 'disconnect'"
                  @click="disconnectCalendar"
                >
                  <AppSpinner v-if="busyAction === 'disconnect'" class="me-1" />
                  <AppIcon v-else name="calendar-x" class="me-1" />{{
                    t('settings.calendar.disconnect')
                  }}
                </button>
              </div>
            </template>
          </div>
        </section>
      </div>
    </div>
  </main>
</template>
