<script setup lang="ts">
// The dialog that adds a cultivar to a plant, or edits one: name, notes, source link.
//   <CultivarDialog :open :plant-id :plant-name :cultivar @saved @closed />   edits
//   <CultivarDialog :open :plant-id :plant-name :prefill :image ... />         adds, pre-filled
// Adding from the plant lookup can bring the article's picture, which becomes the
// cultivar's first photo (only if the article is about the cultivar itself).
import { ref, watch } from 'vue';
import { ApiError } from '../core/api';
import { messageOf } from '../core/errors';
import AppSpinner from '../core/loading/AppSpinner.vue';
import AppModal from '../core/modal/AppModal.vue';
import { msg, t, text, type Message } from '../i18n';
import { cultivarInput, validateCultivarForm } from './cultivars';
import { cultivarsApi, type Cultivar, type CultivarInput } from './cultivars-api';
import { photosApi, type PlantImage } from './photos-api';

const props = withDefaults(
  defineProps<{
    open: boolean;
    plantId: string;
    /** The plant's name in the current language (title, messages). */
    plantName: string;
    /** The cultivar to edit; none to add one. */
    cultivar?: Cultivar | null;
    /** Fields to start a new cultivar with (from the plant lookup). */
    prefill?: CultivarInput | null;
    /** A picture to add as the new cultivar's photo, with its credit. */
    image?: PlantImage | null;
  }>(),
  { cultivar: null, prefill: null, image: null },
);
const emit = defineEmits<{ saved: [cultivar: Cultivar]; closed: [] }>();

const name = ref('');
const notes = ref('');
const sourceUrl = ref('');
const error = ref<Message | null>(null);
const saving = ref(false);

// The fields start fresh on each opening, from the cultivar or the pre-fill.
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    const from = props.cultivar ?? props.prefill;
    name.value = from?.name ?? '';
    notes.value = from?.notes ?? '';
    sourceUrl.value = from?.source_url ?? '';
    error.value = null;
  },
  { immediate: true },
);

async function save() {
  error.value = validateCultivarForm(name.value, sourceUrl.value);
  if (error.value) return;
  const fields = cultivarInput(name.value, notes.value, sourceUrl.value);
  saving.value = true;
  try {
    const saved = props.cultivar
      ? await cultivarsApi.update(props.cultivar.id, fields)
      : await cultivarsApi.create(props.plantId, fields);
    if (!props.cultivar && props.image) {
      await photosApi
        .addWikimedia(props.plantId, props.image, saved.id)
        .catch((e: unknown) => console.error('Could not add the photo:', messageOf(e)));
    }
    emit('saved', saved);
  } catch (e) {
    error.value =
      e instanceof ApiError && e.code === 'cultivar_exists'
        ? msg('cultivars.errors.exists', { name: fields.name, plant: props.plantName })
        : msg('cultivars.errors.save', { detail: messageOf(e) });
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppModal
    :open="open"
    :title="cultivar ? t('cultivars.editHeading') : t('cultivars.addHeading', { plant: plantName })"
    @closed="emit('closed')"
  >
    <!-- Created on each opening, so the fields start as the watch above sets them. -->
    <form v-if="open" class="cultivar-form" novalidate @submit.prevent="save">
      <div class="modal-body">
        <div
          v-if="prefill && !cultivar"
          class="alert alert-info small py-2 prefill-notice"
          role="status"
        >
          {{ t('lookup.prefilledCheck') }}
        </div>
        <div class="mb-3">
          <label class="form-label" for="cultivar-name">{{ t('common.name') }}</label>
          <input
            id="cultivar-name"
            v-model="name"
            class="form-control"
            name="name"
            :placeholder="t('cultivars.namePlaceholder')"
          />
        </div>
        <div class="mb-3">
          <label class="form-label" for="cultivar-notes">{{ t('plant.notes') }}</label>
          <textarea
            id="cultivar-notes"
            v-model="notes"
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
            v-model="sourceUrl"
            class="form-control"
            name="sourceUrl"
            type="url"
          />
        </div>
        <div v-if="error" class="alert alert-danger" role="alert">{{ text(error) }}</div>
      </div>
      <div class="modal-footer justify-content-between">
        <button
          type="button"
          class="btn btn-outline-secondary close-dialog"
          @click="emit('closed')"
        >
          {{ t('common.close') }}
        </button>
        <button type="submit" class="btn btn-primary" :disabled="saving" :aria-busy="saving">
          <AppSpinner v-if="saving" class="me-1" />
          {{ t('cultivars.save') }}
        </button>
      </div>
    </form>
  </AppModal>
</template>
