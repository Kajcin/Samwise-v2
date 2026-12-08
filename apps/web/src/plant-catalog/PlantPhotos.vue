<script setup lang="ts">
// A plant's photos on its page, or one of its cultivars' (`cultivarId`): the one being
// viewed large (the main photo at first) with its credit, thumbnails of the others, and
// adding (upload, link, and for the plant Wikipedia), choosing the main photo and deleting.
// Photos are the signed-in user's own, also on built-in plants. Ported from the Angular
// app's plant-photos.component.
import type { PlantPhoto } from '@samwise/shared';
import { computed, ref, watch } from 'vue';
import { useConfirm } from '../core/confirm/confirm';
import { messageOf } from '../core/errors';
import AppIcon from '../core/icons/AppIcon.vue';
import type { IconName } from '../core/icons/icons.generated';
import { UnreadableImageError } from '../core/image-resize';
import AppLoading from '../core/loading/AppLoading.vue';
import AppSpinner from '../core/loading/AppSpinner.vue';
import AppModal from '../core/modal/AppModal.vue';
import { isWebAddress } from '../core/web-address';
import { currentLang, msg, t, text, type Message } from '../i18n';
import { LookupError, lookupPlants, type PlantCandidate } from './lookup-api';
import { photosApi } from './photos-api';
import { hostOf, wikipediaQuery, type PhotoSource } from './photos';

const props = withDefaults(
  defineProps<{
    plantId: string;
    /** For alt texts. */
    plantName: string;
    /** The plant's Latin name, to find its picture on Wikipedia. */
    species?: string | null;
    /** A cultivar's photos instead of the plant's own. */
    cultivarId?: string | null;
  }>(),
  { species: null, cultivarId: null },
);
/** After a photo was added, deleted or made the main one. */
const emit = defineEmits<{ changed: [] }>();

const confirm = useConfirm();

const photos = ref<PlantPhoto[]>([]);
const loading = ref(true);
const error = ref<Message | null>(null);
const busy = ref(false);
/** Photos whose picture didn't load (e.g. a link to a page that's gone). */
const broken = ref(new Set<string>());
const viewedId = ref<string | null>(null);
const viewed = computed(
  () => photos.value.find((p) => p.id === viewedId.value) ?? photos.value[0] ?? null,
);

async function load() {
  loading.value = true;
  try {
    photos.value = await photosApi.list(props.plantId, props.cultivarId);
    error.value = null;
  } catch (e) {
    error.value = msg('photos.errors.load', { detail: messageOf(e) });
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.plantId, props.cultivarId],
  () => {
    viewedId.value = null;
    void load();
  },
  { immediate: true },
);

function view(photo: PlantPhoto) {
  viewedId.value = photo.id;
}

function markBroken(photoId: string) {
  broken.value = new Set(broken.value).add(photoId);
}

async function setMain(photo: PlantPhoto) {
  await run(() => photosApi.setMain(photo.id), 'photos.errors.save');
  viewedId.value = photo.id;
}

async function deletePhoto(photo: PlantPhoto) {
  const confirmed = await confirm.ask({
    title: t('photos.deleteTitle'),
    message: t('photos.deleteMessage'),
    confirmLabel: t('plant.deleteConfirm'),
    cancelLabel: t('common.cancel'),
    danger: true,
    confirmIcon: 'trash',
  });
  if (!confirmed) return;
  await run(() => photosApi.remove(photo.id), 'photos.errors.delete');
  viewedId.value = null;
}

/** Runs a change, then reloads the photos; a failure shows under the picture. */
async function run(change: () => Promise<unknown>, errorKey: string) {
  busy.value = true;
  error.value = null;
  try {
    await change();
  } catch (e) {
    error.value = msg(errorKey, { detail: messageOf(e) });
  } finally {
    busy.value = false;
  }
  await load();
  emit('changed');
}

// --- The "add a photo" dialog --------------------------------------------------------------

const dialogOpen = ref(false);
const source = ref<PhotoSource>('upload');
const files = ref<File[]>([]);
const progress = ref<{ done: number; total: number } | null>(null);
const linkUrl = ref('');
const dialogError = ref<Message[] | null>(null);
const wikiResults = ref<PlantCandidate[] | null>(null);
const wikiLoading = ref(false);
// Not Wikipedia for a cultivar: its articles show the species, not the cultivar.
const sources = computed<{ id: PhotoSource; label: string; icon: IconName }[]>(() => [
  { id: 'upload', label: 'photos.tabUpload', icon: 'upload' },
  { id: 'link', label: 'photos.tabLink', icon: 'link-45deg' },
  ...(props.cultivarId
    ? []
    : [{ id: 'wikipedia' as const, label: 'photos.tabWikipedia', icon: 'search' as const }]),
]);

function openDialog() {
  source.value = 'upload';
  files.value = [];
  progress.value = null;
  linkUrl.value = '';
  dialogError.value = null;
  dialogOpen.value = true;
}

function closeDialog() {
  if (progress.value) return; // let an upload finish
  dialogOpen.value = false;
}

function chooseSource(next: PhotoSource) {
  source.value = next;
  dialogError.value = null;
  if (next === 'wikipedia' && !wikiResults.value && !wikiLoading.value) void searchWikipedia();
}

function onFilesChosen(event: Event) {
  files.value = Array.from((event.target as HTMLInputElement).files ?? []);
  dialogError.value = null;
}

/** Submits the current tab: uploads the chosen files, or adds the link. */
async function submit() {
  if (source.value === 'upload') await uploadFiles();
  else if (source.value === 'link') await addLink();
}

async function uploadFiles() {
  const chosen = files.value;
  if (!chosen.length) return (dialogError.value = [msg('photos.errors.noFiles')]);
  dialogError.value = null;
  const failed: Message[] = [];
  for (const [i, file] of chosen.entries()) {
    progress.value = { done: i, total: chosen.length };
    try {
      await photosApi.upload(props.plantId, file, props.cultivarId);
    } catch (e) {
      failed.push(
        e instanceof UnreadableImageError
          ? msg('photos.errors.unreadable', { file: file.name })
          : msg('photos.errors.upload', { file: file.name, detail: messageOf(e) }),
      );
    }
  }
  progress.value = null;
  await load();
  emit('changed');
  if (failed.length) dialogError.value = failed;
  else dialogOpen.value = false;
}

async function addLink() {
  const url = linkUrl.value.trim();
  if (!isWebAddress(url)) return (dialogError.value = [msg('photos.errors.linkInvalid')]);
  try {
    await photosApi.addLink(props.plantId, url, props.cultivarId);
  } catch (e) {
    return (dialogError.value = [msg('photos.errors.save', { detail: messageOf(e) })]);
  }
  dialogOpen.value = false;
  await load();
  emit('changed');
}

async function searchWikipedia() {
  wikiLoading.value = true;
  dialogError.value = null;
  try {
    const { candidates: found } = await lookupPlants(
      wikipediaQuery(props.species, props.plantName),
      currentLang(),
    );
    wikiResults.value = found.filter((c) => c.image);
  } catch (e) {
    const unreachable = e instanceof LookupError && e.code === 'unreachable';
    dialogError.value = unreachable
      ? [
          msg('lookup.errors.unreachable'),
          ...(import.meta.env.DEV ? [msg('settings.calendar.errors.devHint')] : []),
        ]
      : [msg('lookup.errors.failed')];
  } finally {
    wikiLoading.value = false;
  }
}

async function useWikipediaImage(candidate: PlantCandidate) {
  if (!candidate.image) return;
  try {
    await photosApi.addWikimedia(props.plantId, candidate.image);
  } catch (e) {
    return (dialogError.value = [msg('photos.errors.save', { detail: messageOf(e) })]);
  }
  dialogOpen.value = false;
  await load();
  emit('changed');
}
</script>

<template>
  <div class="plant-photos-wrapper">
    <figure class="card plant-photos mb-0">
      <div class="ratio ratio-4x3 rounded-top overflow-hidden photo-placeholder">
        <template v-if="viewed">
          <img
            v-if="!broken.has(viewed.id)"
            class="w-100 h-100 object-fit-cover main-photo"
            :src="viewed.display_url"
            :alt="t('photos.alt', { plant: plantName })"
            referrerpolicy="no-referrer"
            @error="markBroken(viewed.id)"
          />
          <div
            v-else
            class="d-flex flex-column align-items-center justify-content-center text-body-secondary p-3 text-center"
          >
            <AppIcon name="exclamation-triangle" class="fs-3 mb-2" />
            <span class="small broken-note">{{ t('photos.broken') }}</span>
          </div>
        </template>
        <AppLoading
          v-else-if="loading"
          class="h-100 photos-loading"
          size="lg"
          :text="t('common.loading')"
        />
        <div
          v-else
          class="d-flex flex-column align-items-center justify-content-center text-primary"
        >
          <AppIcon name="flower2" class="photo-placeholder-icon" />
          <span class="small text-body-secondary mt-2 no-photo">{{ t('plant.noPhoto') }}</span>
        </div>
      </div>

      <div class="card-body p-2">
        <figcaption v-if="viewed" class="small text-body-secondary mb-2 credit">
          <span v-if="viewed.is_main" class="badge text-bg-light border me-1">{{
            t('photos.main')
          }}</span>
          <template v-if="viewed.kind === 'wikimedia'">
            {{ t('photos.creditLabel') }}
            <template v-if="viewed.attribution?.author">{{ viewed.attribution.author }}, </template>
            <template v-if="viewed.attribution?.licenseUrl"
              ><a :href="viewed.attribution.licenseUrl" target="_blank" rel="noopener noreferrer">{{
                viewed.attribution.license
              }}</a
              >,
            </template>
            <template v-else>{{ viewed.attribution?.license }}, </template>
            <a :href="viewed.attribution?.sourceUrl" target="_blank" rel="noopener noreferrer"
              >Wikimedia Commons</a
            >
          </template>
          <template v-else-if="viewed.kind === 'link'">
            {{ t('photos.source') }}
            <a :href="viewed.url ?? undefined" target="_blank" rel="noopener noreferrer">{{
              hostOf(viewed.url ?? '')
            }}</a>
          </template>
          <template v-else>{{ t('photos.yourPhoto') }}</template>
        </figcaption>

        <div
          v-if="photos.length > 1"
          class="d-flex flex-wrap gap-1 mb-2 thumbs"
          role="group"
          :aria-label="t('photos.all')"
        >
          <button
            v-for="(photo, n) in photos"
            :key="photo.id"
            type="button"
            class="thumb btn"
            :aria-pressed="viewed?.id === photo.id"
            :aria-label="t('photos.thumbLabel', { n: n + 1 })"
            @click="view(photo)"
          >
            <img :src="photo.display_url" alt="" referrerpolicy="no-referrer" />
            <AppIcon v-if="photo.is_main" name="star-fill" class="main-star" />
          </button>
        </div>

        <div v-if="error" class="alert alert-danger small py-2 mb-2" role="alert">
          {{ text(error) }}
        </div>

        <div class="d-flex flex-wrap gap-2">
          <button
            type="button"
            class="btn btn-sm btn-outline-primary add-photo"
            :disabled="busy"
            @click="openDialog"
          >
            <AppIcon name="plus-lg" class="me-1" />{{ t('photos.add') }}
          </button>
          <template v-if="viewed">
            <button
              v-if="!viewed.is_main"
              type="button"
              class="btn btn-sm btn-outline-secondary set-main"
              :disabled="busy"
              @click="setMain(viewed)"
            >
              <AppIcon name="star-fill" class="me-1" />{{ t('photos.setMain') }}
            </button>
            <button
              type="button"
              class="btn btn-sm btn-outline-danger ms-auto delete-photo"
              :disabled="busy"
              :aria-label="t('photos.delete')"
              :title="t('photos.delete')"
              @click="deletePhoto(viewed)"
            >
              <AppIcon name="trash" />
            </button>
          </template>
        </div>
      </div>
    </figure>

    <AppModal :open="dialogOpen" :title="t('photos.dialogTitle')" @closed="closeDialog">
      <form v-if="dialogOpen" class="photo-form" novalidate @submit.prevent="submit">
        <div class="modal-body">
          <div class="btn-group w-100 mb-3" role="group" :aria-label="t('photos.dialogTitle')">
            <template v-for="s in sources" :key="s.id">
              <input
                :id="'photo-source-' + s.id"
                type="radio"
                class="btn-check"
                name="photoSource"
                :value="s.id"
                :checked="source === s.id"
                @change="chooseSource(s.id)"
              />
              <label class="btn btn-outline-primary btn-sm" :for="'photo-source-' + s.id">
                <AppIcon :name="s.icon" class="me-1" />{{ t(s.label) }}
              </label>
            </template>
          </div>

          <template v-if="source === 'upload'">
            <label class="form-label" for="photo-files">{{ t('photos.chooseFiles') }}</label>
            <input
              id="photo-files"
              class="form-control"
              name="files"
              type="file"
              accept="image/*"
              multiple
              :disabled="!!progress"
              @change="onFilesChosen"
            />
            <div class="form-text">{{ t('photos.uploadHint') }}</div>
            <div v-if="progress" class="mt-3 upload-progress">
              <div
                class="progress"
                role="progressbar"
                :aria-label="
                  t('photos.uploading', { done: progress.done + 1, total: progress.total })
                "
                :aria-valuenow="progress.done"
                aria-valuemin="0"
                :aria-valuemax="progress.total"
              >
                <div
                  class="progress-bar progress-bar-striped progress-bar-animated"
                  :style="{ width: `${((progress.done + 0.5) / progress.total) * 100}%` }"
                ></div>
              </div>
              <p class="mt-1 mb-0 small text-body-secondary" role="status">
                {{ t('photos.uploading', { done: progress.done + 1, total: progress.total }) }}
              </p>
            </div>
          </template>
          <template v-else-if="source === 'link'">
            <label class="form-label" for="photo-link">{{ t('photos.linkLabel') }}</label>
            <input
              id="photo-link"
              v-model="linkUrl"
              class="form-control"
              name="link"
              type="url"
              inputmode="url"
              placeholder="https://"
            />
            <div class="form-text">{{ t('photos.linkHint') }}</div>
          </template>
          <template v-else>
            <AppLoading
              v-if="wikiLoading"
              class="wiki-loading"
              size="lg"
              :text="t('photos.wikipediaSearching')"
            />
            <ul v-else-if="wikiResults" class="list-unstyled mb-0 wiki-results">
              <li
                v-for="candidate in wikiResults"
                :key="candidate.wikidata_id"
                class="d-flex align-items-center gap-2 mb-2 wiki-candidate"
              >
                <img
                  class="candidate-image"
                  :src="candidate.image!.url"
                  alt=""
                  referrerpolicy="no-referrer"
                />
                <div class="flex-grow-1 small">
                  <strong>{{ candidate.article_title }}</strong>
                  <i class="d-block text-body-secondary">{{ candidate.latin_name }}</i>
                  <span class="text-body-secondary">
                    {{ candidate.image!.author ? candidate.image!.author + ', ' : ''
                    }}{{ candidate.image!.license }}
                  </span>
                </div>
                <button
                  type="button"
                  class="btn btn-sm btn-primary use"
                  @click="useWikipediaImage(candidate)"
                >
                  {{ t('lookup.use') }}
                </button>
              </li>
              <li v-if="wikiResults.length === 0" class="text-body-secondary wiki-none">
                {{ t('photos.wikipediaNone') }}
              </li>
            </ul>
          </template>

          <div v-if="dialogError" class="alert alert-danger mt-3 mb-0" role="alert">
            {{ text(dialogError) }}
          </div>
        </div>
        <div class="modal-footer justify-content-between">
          <button
            type="button"
            class="btn btn-outline-secondary close-dialog"
            :disabled="!!progress"
            @click="closeDialog"
          >
            {{ t('common.close') }}
          </button>
          <button
            v-if="source !== 'wikipedia'"
            type="submit"
            class="btn btn-primary"
            :disabled="!!progress || busy"
            :aria-busy="!!progress || busy"
          >
            <AppSpinner v-if="progress || busy" class="me-1" />
            <AppIcon v-else name="plus-lg" class="me-1" />
            {{ t(source === 'upload' ? 'photos.upload' : 'photos.addLink') }}
          </button>
        </div>
      </form>
    </AppModal>
  </div>
</template>

<style scoped>
.photo-placeholder {
  background: linear-gradient(160deg, #f4f7ec, #e2ecd2);
}
.photo-placeholder :deep(.photo-placeholder-icon) {
  font-size: 4.5rem;
  opacity: 0.6;
}
.thumb {
  width: 3.5rem;
  height: 3.5rem;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 0.4rem;
  overflow: hidden;
  position: relative;
}
.thumb[aria-pressed='true'] {
  border-color: var(--bs-primary);
}
.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.thumb :deep(.main-star) {
  position: absolute;
  right: 2px;
  bottom: 0;
  color: #fff;
  text-shadow: 0 0 2px #000;
  font-size: 0.8rem;
}
.candidate-image {
  width: 6rem;
  height: 4.5rem;
  object-fit: cover;
  border-radius: 0.4rem;
}
</style>
