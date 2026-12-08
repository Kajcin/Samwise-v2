<script setup lang="ts">
// A plant's cultivars on its page ("Hidcote", "Munstead"): yours, also of a built-in plant.
// Each row opens to show the cultivar's photos and the beds it's in; cultivars are added
// and edited in a dialog, and deleted after confirmation unless they're in a bed. They
// share the plant's care, so they have no care fields.
import type { PlantPhoto } from '@samwise/shared';
import { ref, shallowRef, watch } from 'vue';
import { ApiError } from '../core/api';
import { useConfirm } from '../core/confirm/confirm';
import { messageOf } from '../core/errors';
import AppIcon from '../core/icons/AppIcon.vue';
import AppLoading from '../core/loading/AppLoading.vue';
import AppSpinner from '../core/loading/AppSpinner.vue';
import AppModal from '../core/modal/AppModal.vue';
import { msg, t, text, type Message } from '../i18n';
import { cultivarInput, validateCultivarForm, withCultivar } from './cultivars';
import { cultivarsApi, type Cultivar } from './cultivars-api';
import { linkHost } from './plant-detail';
import PlantPhotos from './PlantPhotos.vue';

const props = defineProps<{
  plantId: string;
  /** The plant's name in the current language (for texts and alt texts). */
  plantName: string;
}>();

const confirm = useConfirm();

const cultivars = ref<Cultivar[]>([]);
const loading = ref(true);
const error = ref<Message | null>(null);
/** Each cultivar's main photo, by cultivar id; empty until loaded (or if that fails). */
const thumbs = shallowRef<ReadonlyMap<string, PlantPhoto>>(new Map());
const brokenThumbs = ref(new Set<string>());
const deletingId = ref<string | null>(null);
/** The cultivar whose row is open (its photos and beds), if any. */
const openId = ref<string | null>(null);
/** The beds the open cultivar is in; null while loading (or if that failed). */
const openBeds = ref<string[] | null>(null);

async function load() {
  loading.value = true;
  error.value = null;
  try {
    cultivars.value = await cultivarsApi.list(props.plantId);
  } catch (e) {
    error.value = msg('cultivars.errors.load', { detail: messageOf(e) });
  } finally {
    loading.value = false;
  }
  void loadThumbs();
}

/** The list works without its thumbnails, so a failure is only logged. */
async function loadThumbs() {
  try {
    thumbs.value = await cultivarsApi.mainPhotos();
    brokenThumbs.value = new Set();
  } catch (e) {
    console.error('Could not load the cultivar photos:', messageOf(e));
  }
}

function thumbOf(cultivarId: string): PlantPhoto | null {
  return brokenThumbs.value.has(cultivarId) ? null : (thumbs.value.get(cultivarId) ?? null);
}

function markThumbBroken(cultivarId: string) {
  brokenThumbs.value = new Set(brokenThumbs.value).add(cultivarId);
}

watch(
  () => props.plantId,
  () => {
    openId.value = null;
    void load();
  },
  { immediate: true },
);

// --- A cultivar opened: its photos and beds ------------------------------------------------

async function toggle(cultivar: Cultivar) {
  if (openId.value === cultivar.id) {
    openId.value = null;
    return;
  }
  openId.value = cultivar.id;
  openBeds.value = null;
  try {
    const check = await cultivarsApi.deletionCheck(cultivar.id);
    if (openId.value === cultivar.id) openBeds.value = check.active_beds;
  } catch (e) {
    console.error('Could not load the cultivar’s beds:', messageOf(e));
  }
}

// --- Adding and editing --------------------------------------------------------------------

const dialogOpen = ref(false);
/** The cultivar being edited; null when adding. */
const editing = ref<Cultivar | null>(null);
const formName = ref('');
const formNotes = ref('');
const formSourceUrl = ref('');
const formError = ref<Message | null>(null);
const saving = ref(false);

function openDialog(cultivar: Cultivar | null) {
  editing.value = cultivar;
  formName.value = cultivar?.name ?? '';
  formNotes.value = cultivar?.notes ?? '';
  formSourceUrl.value = cultivar?.source_url ?? '';
  formError.value = null;
  dialogOpen.value = true;
}

function closeDialog() {
  dialogOpen.value = false;
}

async function save() {
  formError.value = validateCultivarForm(formName.value, formSourceUrl.value);
  if (formError.value) return;
  const fields = cultivarInput(formName.value, formNotes.value, formSourceUrl.value);
  saving.value = true;
  try {
    const saved = editing.value
      ? await cultivarsApi.update(editing.value.id, fields)
      : await cultivarsApi.create(props.plantId, fields);
    const others = cultivars.value.filter((c) => c.id !== saved.id);
    cultivars.value = [...others, saved].sort((a, b) => a.name.localeCompare(b.name));
    dialogOpen.value = false;
  } catch (e) {
    formError.value =
      e instanceof ApiError && e.code === 'cultivar_exists'
        ? msg('cultivars.errors.exists', { name: fields.name, plant: props.plantName })
        : msg('cultivars.errors.save', { detail: messageOf(e) });
  } finally {
    saving.value = false;
  }
}

// --- Deleting ------------------------------------------------------------------------------

/** A cultivar in a bed can't be deleted (the message says where); otherwise it's confirmed. */
async function deleteCultivar(cultivar: Cultivar) {
  error.value = null;
  deletingId.value = cultivar.id;
  try {
    const check = await cultivarsApi.deletionCheck(cultivar.id);
    if (check.active_beds.length) {
      error.value = msg('cultivars.errors.inGarden', {
        name: cultivar.name,
        count: check.active_beds.length,
        beds: check.active_beds.join(', '),
      });
      return;
    }
    const confirmed = await confirm.ask({
      title: t('cultivars.deleteTitle'),
      message: t('cultivars.deleteMessage', { name: cultivar.name }),
      confirmLabel: t('plant.deleteConfirm'),
      cancelLabel: t('common.cancel'),
      danger: true,
      confirmIcon: 'trash',
    });
    if (!confirmed) return;
    await cultivarsApi.remove(cultivar.id);
    cultivars.value = cultivars.value.filter((c) => c.id !== cultivar.id);
    if (openId.value === cultivar.id) openId.value = null;
  } catch (e) {
    error.value = msg('cultivars.errors.delete', { detail: messageOf(e) });
  } finally {
    deletingId.value = null;
  }
}
</script>

<template>
  <div class="plant-cultivars-wrapper">
    <section class="card cultivars">
      <div class="card-header d-flex justify-content-between align-items-center">
        <h2 class="h5 mb-0">{{ t('cultivars.heading') }}</h2>
        <button
          type="button"
          class="btn btn-sm btn-outline-primary add-cultivar"
          :aria-label="t('cultivars.add')"
          :title="t('cultivars.add')"
          @click="openDialog(null)"
        >
          <AppIcon name="plus-lg" class="me-1" />{{ t('common.add') }}
        </button>
      </div>

      <div v-if="error" class="alert alert-danger m-3 mb-0" role="alert">{{ text(error) }}</div>

      <AppLoading v-if="loading" class="py-4" size="lg" :text="t('cultivars.loading')" />
      <ul v-else class="list-group list-group-flush">
        <li v-for="cultivar in cultivars" :key="cultivar.id" class="list-group-item cultivar">
          <div class="d-flex align-items-center gap-2">
            <span class="cultivar-thumb" aria-hidden="true">
              <img
                v-if="thumbOf(cultivar.id)"
                :src="thumbOf(cultivar.id)!.display_url"
                alt=""
                loading="lazy"
                referrerpolicy="no-referrer"
                @error="markThumbBroken(cultivar.id)"
              />
              <AppIcon v-else name="flower2" />
            </span>
            <button
              type="button"
              class="btn btn-link p-0 text-start flex-grow-1 cultivar-toggle"
              :aria-expanded="openId === cultivar.id"
              :aria-controls="'cultivar-panel-' + cultivar.id"
              @click="toggle(cultivar)"
            >
              <AppIcon
                :name="openId === cultivar.id ? 'chevron-down' : 'chevron-right'"
                class="me-1"
              /><strong class="cultivar-name">{{ cultivar.name }}</strong>
            </button>
            <button
              type="button"
              class="btn btn-link p-0 edit-cultivar"
              :aria-label="t('cultivars.editLabel', { name: cultivar.name })"
              :title="t('cultivars.editLabel', { name: cultivar.name })"
              @click="openDialog(cultivar)"
            >
              <AppIcon name="pencil" />
            </button>
            <button
              type="button"
              class="btn btn-link p-0 text-danger delete-cultivar"
              :disabled="deletingId === cultivar.id"
              :aria-busy="deletingId === cultivar.id"
              :aria-label="t('cultivars.deleteLabel', { name: cultivar.name })"
              :title="t('cultivars.deleteLabel', { name: cultivar.name })"
              @click="deleteCultivar(cultivar)"
            >
              <AppSpinner v-if="deletingId === cultivar.id" />
              <AppIcon v-else name="x-circle" />
            </button>
          </div>
          <p v-if="cultivar.notes" class="small mb-0 mt-1 cultivar-notes">{{ cultivar.notes }}</p>
          <a
            v-if="cultivar.source_url"
            class="small"
            :href="cultivar.source_url"
            target="_blank"
            rel="noopener noreferrer"
          >
            <AppIcon name="box-arrow-up-right" class="me-1" />{{ linkHost(cultivar.source_url) }}
          </a>

          <div
            v-if="openId === cultivar.id"
            :id="'cultivar-panel-' + cultivar.id"
            class="row g-3 mt-1 cultivar-panel"
          >
            <div class="col-md-6">
              <PlantPhotos
                class="d-block"
                :plant-id="plantId"
                :plant-name="withCultivar(plantName, cultivar.name)"
                :cultivar-id="cultivar.id"
                @changed="loadThumbs"
              />
            </div>
            <div class="col-md-6 small cultivar-beds">
              <!-- Small: a line under the photos, where a large spinner would make the row jump. -->
              <AppLoading v-if="openBeds === null" :text="t('common.loading')" />
              <template v-else-if="openBeds.length">
                {{ t('cultivars.inBeds', { count: openBeds.length, beds: openBeds.join(', ') }) }}
              </template>
              <span v-else class="text-body-secondary">{{ t('cultivars.notPlanted') }}</span>
            </div>
          </div>
        </li>
        <li v-if="cultivars.length === 0" class="list-group-item text-body-secondary no-cultivars">
          {{ t('cultivars.none', { plant: plantName }) }}
          <button
            type="button"
            class="btn btn-link p-0 align-baseline first-cultivar"
            @click="openDialog(null)"
          >
            {{ t('cultivars.addFirst') }}</button>.
        </li>
      </ul>
      <div class="card-footer small text-body-secondary">{{ t('cultivars.note') }}</div>
    </section>

    <AppModal
      :open="dialogOpen"
      :title="
        editing ? t('cultivars.editHeading') : t('cultivars.addHeading', { plant: plantName })
      "
      @closed="closeDialog"
    >
      <!-- Created on each opening, so the fields start as set by openDialog(). -->
      <form v-if="dialogOpen" class="cultivar-form" novalidate @submit.prevent="save">
        <div class="modal-body">
          <div class="mb-3">
            <label class="form-label" for="cultivar-name">{{ t('common.name') }}</label>
            <input
              id="cultivar-name"
              v-model="formName"
              class="form-control"
              name="name"
              :placeholder="t('cultivars.namePlaceholder')"
            />
          </div>
          <div class="mb-3">
            <label class="form-label" for="cultivar-notes">{{ t('plant.notes') }}</label>
            <textarea
              id="cultivar-notes"
              v-model="formNotes"
              class="form-control"
              name="notes"
              rows="3"
            ></textarea>
            <div class="form-text">{{ t('cultivars.notesHint') }}</div>
          </div>
          <div class="mb-3">
            <label class="form-label" for="cultivar-source">{{ t('plant.sourceUrl') }}</label>
            <input
              id="cultivar-source"
              v-model="formSourceUrl"
              class="form-control"
              name="sourceUrl"
              type="url"
            />
          </div>
          <div v-if="formError" class="alert alert-danger" role="alert">{{ text(formError) }}</div>
        </div>
        <div class="modal-footer justify-content-between">
          <button type="button" class="btn btn-outline-secondary close-dialog" @click="closeDialog">
            {{ t('common.close') }}
          </button>
          <button type="submit" class="btn btn-primary" :disabled="saving" :aria-busy="saving">
            <AppSpinner v-if="saving" class="me-1" />
            {{ t('cultivars.save') }}
          </button>
        </div>
      </form>
    </AppModal>
  </div>
</template>

<style scoped>
.cultivar-thumb {
  width: 2.75rem;
  height: 2.75rem;
  flex-shrink: 0;
  border-radius: 0.4rem;
  overflow: hidden;
  background: linear-gradient(160deg, #f4f7ec, #e2ecd2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--bs-primary);
  opacity: 0.9;
}
.cultivar-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cultivar-toggle {
  text-decoration: none;
}
/* Touch targets about 40 px high (DESIGN.md). */
.edit-cultivar,
.delete-cultivar {
  min-width: 2.5rem;
  min-height: 2.5rem;
  font-size: 1.15rem;
}
</style>
