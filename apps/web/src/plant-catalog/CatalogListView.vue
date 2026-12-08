<script setup lang="ts">
// The plant catalog: built-in plants and yours, searchable and filterable; a search can be
// looked up on Wikipedia to pre-fill a new plant. Ported from the Angular app's
// plant-catalog-list.component.
import type { Plant, PlantPhoto } from '@samwise/shared';
import { computed, ref, shallowRef } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { ApiError } from '../core/api';
import { useConfirm } from '../core/confirm/confirm';
import { messageOf } from '../core/errors';
import AppIcon from '../core/icons/AppIcon.vue';
import AppLoading from '../core/loading/AppLoading.vue';
import AppSpinner from '../core/loading/AppSpinner.vue';
import AppModal from '../core/modal/AppModal.vue';
import { currentLang, msg, t, text, type Message } from '../i18n';
import { catalogApi } from './catalog-api';
import {
  chipCssClass,
  filterCssClass,
  fillFromCare,
  filterPlants,
  FILTER_GROUPS,
  lookupNotes,
  MIN_LOOKUP_LENGTH,
  sortByName,
  validateNewPlantForm,
  type ActiveFilter,
  type FilterGroup,
  type FilterOption,
} from './catalog-list';
import CultivarDialog from './CultivarDialog.vue';
import { cultivarTarget } from './cultivars';
import { byPlant, cultivarsApi, type Cultivar, type CultivarInput } from './cultivars-api';
import { decidePlantDeletion, inGardenMessage } from './delete-plant';
import { plantName, SUN_REQUIREMENTS, sunKey, type SunRequirement } from './labels';
import { parseNumberInput } from '../core/number-input';
import {
  LookupError,
  lookupCare,
  lookupPlants,
  type PlantCandidate,
  type PlantCare,
} from './lookup-api';
import MonthStrip from './MonthStrip.vue';
import { photosApi } from './photos-api';
import PlantChips from './PlantChips.vue';
import PlantTraitsFields from './PlantTraitsFields.vue';
import {
  activeFilterCount as countFilters,
  catalogSeason,
  hasLifeCycle,
  matchesFilters,
  NO_FILTERS,
  SUN_ICONS,
  toggled,
  type GrowthForm,
  type LifeCycle,
  type PlantFilters,
  type PlantUse,
} from './traits';

const router = useRouter();
const confirm = useConfirm();

const plants = ref<Plant[]>([]);
const loading = ref(true);
const error = ref<Message | null>(null);
const deletingId = ref<string | null>(null);
const cloningId = ref<string | null>(null);
const savingPlant = ref(false);
/** Your cultivars' names by plant id (for the count and the search); empty if they fail. */
const cultivarNames = shallowRef<ReadonlyMap<string, string[]>>(new Map());
/** A photo for each plant, by plant id; empty until loaded (or if that fails). */
const mainPhotos = shallowRef<ReadonlyMap<string, PlantPhoto>>(new Map());
/** Thumbnails whose picture didn't load: they show the placeholder. */
const brokenThumbs = ref(new Set<string>());
const query = ref('');
/** The catalog's filters, and whether their panel is open. */
const filters = ref<PlantFilters>(NO_FILTERS);
const filtersOpen = ref(false);
const activeFilterCount = computed(() => countFilters(filters.value));
const visiblePlants = computed(() =>
  sortByName(
    filterPlants(plants.value, query.value, cultivarNames.value).filter((p) =>
      matchesFilters(p, filters.value),
    ),
    currentLang(),
  ),
);
const totalCount = computed(() => plants.value.length);

const filterGroups = computed(() =>
  FILTER_GROUPS.map((group) => ({
    key: group.key,
    label: group.label,
    options: group.values.map((value): FilterOption => ({
      value,
      labelKey: group.labelKey(value as never),
      pressed: (filters.value[group.key] as readonly string[]).includes(value),
      cssClass: filterCssClass(group.key, value),
      dot: group.key === 'lifeCycles',
      icon: group.icons?.[value] ?? null,
    })),
  })),
);

/** In the panel's order, so the chips don't jump around as filters are picked. */
const activeFilters = computed(() =>
  filterGroups.value.flatMap((group) =>
    group.options
      .filter((option) => option.pressed)
      .map((option): ActiveFilter => ({
        group: group.key,
        value: option.value,
        labelKey: option.labelKey,
        chipClass: chipCssClass(group.key, option.value),
      })),
  ),
);

function toggleFilter(group: FilterGroup, value: string) {
  filters.value = {
    ...filters.value,
    [group]: toggled(filters.value[group] as readonly string[], value),
  };
}

function clearFilters() {
  filters.value = NO_FILTERS;
}

// --- Loading -------------------------------------------------------------------------------

/** The catalog works without thumbnails, so a failure here is only logged. */
async function loadMainPhotos() {
  try {
    mainPhotos.value = await photosApi.mainPhotos();
  } catch (e) {
    console.error('Could not load the plant photos:', messageOf(e));
  }
}

function markThumbBroken(plantId: string) {
  brokenThumbs.value = new Set(brokenThumbs.value).add(plantId);
}

function thumbOf(plantId: string): PlantPhoto | null {
  return brokenThumbs.value.has(plantId) ? null : (mainPhotos.value.get(plantId) ?? null);
}

/** The catalog works without the cultivars too: rows then show no count. */
async function loadCultivars() {
  try {
    const all = byPlant(await cultivarsApi.listAll());
    cultivarNames.value = new Map(
      [...all].map(([plantId, list]) => [plantId, list.map((c) => c.name)]),
    );
  } catch (e) {
    console.error('Could not load the cultivars:', messageOf(e));
  }
}

void loadMainPhotos();
void loadCultivars();
catalogApi
  .list()
  .then((list) => (plants.value = list))
  .catch((e: unknown) => (error.value = msg('catalog.errors.load', { detail: messageOf(e) })))
  .finally(() => (loading.value = false));

// --- Copying and deleting ------------------------------------------------------------------

async function cloneAndEdit(plantId: string) {
  error.value = null;
  cloningId.value = plantId;
  try {
    const clone = await catalogApi.copy(plantId, currentLang());
    plants.value = [...plants.value, clone];
    await router.push(`/plants/${clone.id}`);
  } catch (e) {
    error.value = msg('catalog.errors.clone', { detail: messageOf(e) });
  } finally {
    cloningId.value = null;
  }
}

/** Your own plants only (built-in ones have no ✕); not while the plant is in a bed. */
async function deletePlant(plant: Plant) {
  error.value = null;
  deletingId.value = plant.id;
  try {
    const decision = await decidePlantDeletion(confirm, plant.id, plantName(plant, currentLang()));
    if (decision.kind === 'blocked') error.value = decision.message;
    if (decision.kind !== 'confirmed') return;
    await catalogApi.delete(plant.id);
    plants.value = plants.value.filter((p) => p.id !== plant.id);
  } catch (e) {
    error.value =
      e instanceof ApiError && e.code === 'plant_in_garden'
        ? inGardenMessage((e.details.beds as string[]) ?? [])
        : msg('plant.errors.delete', { detail: messageOf(e) });
  } finally {
    deletingId.value = null;
  }
}

// --- The web lookup ------------------------------------------------------------------------

const canLookUp = computed(() => query.value.trim().length >= MIN_LOOKUP_LENGTH);
const lookupQuery = ref('');
/** null until a lookup ran. */
const lookupResults = ref<PlantCandidate[] | null>(null);
const lookupLoading = ref(false);
const lookupError = ref<Message[] | null>(null);

/** Looks the current search up on Wikipedia (through the API's plant lookup). */
async function searchWeb() {
  const search = query.value.trim();
  if (search.length < MIN_LOOKUP_LENGTH) return;
  lookupQuery.value = search;
  lookupResults.value = null;
  lookupError.value = null;
  lookupLoading.value = true;
  try {
    const found = await lookupPlants(search, currentLang());
    lookupResults.value = found.candidates;
    careAvailable.value = found.careAvailable;
  } catch (e) {
    const unreachable = e instanceof LookupError && e.code === 'unreachable';
    lookupError.value = unreachable
      ? [
          msg('lookup.errors.unreachable'),
          ...(import.meta.env.DEV ? [msg('settings.calendar.errors.devHint')] : []),
        ]
      : [msg('lookup.errors.failed')];
  } finally {
    lookupLoading.value = false;
  }
}

function closeLookup() {
  lookupResults.value = null;
  lookupError.value = null;
}

// --- Adding a lookup result as a cultivar of a plant you have ----------------------------------

/** The plant a lookup result is a cultivar of, if it's in the catalog. */
function cultivarOf(candidate: PlantCandidate) {
  return cultivarTarget(candidate, plants.value);
}

/** The cultivar dialog, pre-filled from a lookup result; null while closed. */
const cultivarDialog = ref<{
  plantId: string;
  plantName: string;
  prefill: CultivarInput;
  image: PlantCandidate['image'];
} | null>(null);

/**
 * Opens the cultivar dialog with the cultivar's name. The article's text, link and picture
 * come along only if it's about the cultivar itself: otherwise they describe the species,
 * which the plant already does.
 */
function addAsCultivar(candidate: PlantCandidate) {
  const target = cultivarOf(candidate);
  if (!target) return;
  const aboutCultivar = candidate.rank === 'cultivar';
  cultivarDialog.value = {
    plantId: target.plant.id,
    plantName: plantName(target.plant, currentLang()),
    prefill: {
      name: target.cultivarName,
      notes: aboutCultivar ? lookupNotes(candidate, t('lookup.attribution')) : null,
      source_url: aboutCultivar ? candidate.url : null,
    },
    image: aboutCultivar ? candidate.image : null,
  };
}

async function onCultivarSaved(cultivar: Cultivar) {
  cultivarDialog.value = null; // close before navigating away
  await router.push(`/plants/${cultivar.plant_id}`);
}

// --- The "add a custom plant" dialog -------------------------------------------------------

const addDialogOpen = ref(false);
const newPlantName = ref('');
const newPlantSun = ref<SunRequirement | null>(null);
const newPlantError = ref<Message | null>(null);
// Filled in from a web lookup (and then editable); empty otherwise.
const newPlantSpecies = ref('');
const newPlantNotes = ref('');
const newPlantSourceUrl = ref('');
const newPlantLifeCycle = ref<LifeCycle | null>(null);
const newPlantGrowthForm = ref<GrowthForm | null>(null);
const newPlantUses = ref<PlantUse[]>([]);
const newPlantWatering = ref<number | null>(null);
const newPlantFlowering = ref<number[]>([]);
const newPlantHarvest = ref<number[]>([]);
/** The lookup result the form was pre-filled from. */
const prefilledFrom = ref<PlantCandidate | null>(null);
/**
 * Perenual's care data for that result: null when not asked (or the server has no key),
 * else loading, found, none (Perenual hasn't the plant), failed or limit (the day's
 * requests are used up).
 */
const careState = ref<'loading' | 'found' | 'none' | 'failed' | 'limit' | null>(null);
const careFound = ref<PlantCare | null>(null);
/** Whether the server can ask Perenual (it has a key): only then is the switch shown. */
const careAvailable = ref(false);
/** The "fill from Perenual" switch: off each time, so Perenual is only asked on purpose. */
const useCare = ref(false);
/** Counts care requests, so an answer that comes after the dialog was cleared is ignored. */
let careRequest = 0;

/** Opens the "Add a custom plant" dialog empty. */
function openAddDialog() {
  resetAddForm();
  addDialogOpen.value = true;
}

/** Closes the dialog; what was typed (or pre-filled) is dropped. */
function closeAddDialog() {
  addDialogOpen.value = false;
  resetAddForm();
}

function resetAddForm() {
  newPlantName.value = '';
  newPlantSun.value = null;
  newPlantLifeCycle.value = null;
  newPlantGrowthForm.value = null;
  newPlantUses.value = [];
  newPlantError.value = null;
  clearPrefill();
}

/** Opens the dialog pre-filled from a lookup result; the user checks it, picks the sun, and saves. */
function applyCandidate(candidate: PlantCandidate) {
  resetAddForm();
  newPlantName.value = candidate.name;
  newPlantSpecies.value = candidate.latin_name;
  newPlantNotes.value = lookupNotes(candidate, t('lookup.attribution'));
  newPlantSourceUrl.value = candidate.url;
  prefilledFrom.value = candidate;
  addDialogOpen.value = true;
}

/**
 * The switch: on asks Perenual by the Latin name in the form (each time it's turned on; the
 * API caches answers); off stops waiting for an answer and keeps what was filled in.
 */
function onUseCareChange(event: Event) {
  useCare.value = (event.target as HTMLInputElement).checked;
  if (useCare.value) {
    void loadCare(newPlantSpecies.value.trim());
    return;
  }
  careRequest++;
  if (careState.value === 'loading') careState.value = null;
}

/** Fills the fields still empty from Perenual; the dialog stays usable while it loads. */
async function loadCare(latinName: string) {
  const request = ++careRequest;
  careState.value = 'loading';
  try {
    const result = await lookupCare(latinName);
    if (request !== careRequest) return;
    if (!result.available) {
      careState.value = null;
      return;
    }
    if (!result.care) {
      careState.value = 'none';
      return;
    }
    const filled = fillFromCare(
      {
        sun: newPlantSun.value,
        wateringDays: newPlantWatering.value,
        lifeCycle: newPlantLifeCycle.value,
        growthForm: newPlantGrowthForm.value,
        uses: newPlantUses.value,
        floweringMonths: newPlantFlowering.value,
        harvestMonths: newPlantHarvest.value,
      },
      result.care,
    );
    newPlantSun.value = filled.sun;
    newPlantWatering.value = filled.wateringDays;
    newPlantLifeCycle.value = filled.lifeCycle;
    newPlantGrowthForm.value = filled.growthForm;
    newPlantUses.value = filled.uses;
    newPlantFlowering.value = filled.floweringMonths;
    newPlantHarvest.value = filled.harvestMonths;
    careFound.value = result.care;
    careState.value = 'found';
  } catch (e) {
    if (request !== careRequest) return;
    console.error('Could not get care data:', messageOf(e));
    careState.value = e instanceof LookupError && e.code === 'lookup_limit' ? 'limit' : 'failed';
  }
}

function clearPrefill() {
  newPlantSpecies.value = '';
  newPlantNotes.value = '';
  newPlantSourceUrl.value = '';
  newPlantWatering.value = null;
  newPlantFlowering.value = [];
  newPlantHarvest.value = [];
  prefilledFrom.value = null;
  useCare.value = false;
  careRequest++;
  careState.value = null;
  careFound.value = null;
}

function onWateringInput(event: Event) {
  newPlantWatering.value = parseNumberInput((event.target as HTMLInputElement).value);
}

function onSunChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  newPlantSun.value = value ? (value as SunRequirement) : null;
}

async function addCustomPlant() {
  newPlantError.value = validateNewPlantForm(
    newPlantName.value,
    newPlantSun.value,
    newPlantSourceUrl.value,
    newPlantWatering.value,
  );
  if (newPlantError.value) return;
  savingPlant.value = true;
  try {
    const plant = await catalogApi.create({
      name: newPlantName.value.trim(),
      species: newPlantSpecies.value.trim() || null,
      sun_requirements: newPlantSun.value,
      watering_frequency_days: newPlantWatering.value,
      notes: newPlantNotes.value.trim() || null,
      source_url: newPlantSourceUrl.value.trim() || null,
      life_cycle: hasLifeCycle(newPlantGrowthForm.value) ? newPlantLifeCycle.value : null,
      growth_form: newPlantGrowthForm.value,
      uses: newPlantUses.value,
      flowering_months: newPlantFlowering.value,
      harvest_months: newPlantHarvest.value,
    });
    // From a lookup: the article's picture (with its credit) becomes the plant's photo.
    const image = prefilledFrom.value?.image;
    if (image) {
      await photosApi
        .addWikimedia(plant.id, image)
        .catch((e: unknown) => console.error('Could not add the photo:', messageOf(e)));
    }
    plants.value = [...plants.value, plant];
    addDialogOpen.value = false;
    await router.push(`/plants/${plant.id}`);
  } catch (e) {
    newPlantError.value = msg('catalog.errors.save', { detail: messageOf(e) });
  } finally {
    savingPlant.value = false;
  }
}
</script>

<template>
  <main class="container pb-5">
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
      <h1 class="mb-0">{{ t('catalog.heading') }}</h1>
      <button type="button" class="btn btn-primary add-plant" @click="openAddDialog">
        <AppIcon name="plus-lg" class="me-1" />{{ t('catalog.add') }}
      </button>
    </div>

    <div class="row g-4">
      <div class="col-12">
        <label class="visually-hidden" for="plant-search">{{ t('catalog.search') }}</label>
        <div class="d-flex gap-2 mb-3">
          <input
            id="plant-search"
            v-model="query"
            class="form-control"
            type="search"
            :placeholder="t('catalog.searchPlaceholder')"
            @keydown.enter="searchWeb"
          />
          <button
            type="button"
            class="btn btn-outline-primary d-inline-flex align-items-center gap-2 flex-shrink-0 filters-toggle"
            :class="{ active: filtersOpen }"
            :aria-expanded="filtersOpen"
            aria-controls="catalog-filters"
            @click="filtersOpen = !filtersOpen"
          >
            <AppIcon name="funnel" />{{ t('catalog.filters') }}
            <span
              v-if="activeFilterCount"
              class="badge rounded-pill filter-count"
              :class="filtersOpen ? 'text-bg-light' : 'text-bg-primary'"
            >
              {{ activeFilterCount
              }}<span class="visually-hidden">
                {{ t('catalog.filtersOn', { count: activeFilterCount }) }}</span
              >
            </span>
          </button>
        </div>

        <section
          v-if="filtersOpen"
          id="catalog-filters"
          class="card card-body mb-3 filters-panel"
          :aria-label="t('catalog.filters')"
        >
          <fieldset v-for="group in filterGroups" :key="group.key" class="mb-3">
            <legend class="fs-6 fw-semibold text-body-secondary mb-2">{{ t(group.label) }}</legend>
            <div class="d-flex flex-wrap gap-2">
              <button
                v-for="option in group.options"
                :key="option.value"
                type="button"
                :class="['filter-pill', option.cssClass]"
                :aria-pressed="option.pressed"
                @click="toggleFilter(group.key, option.value)"
              >
                <span v-if="option.dot" class="filter-dot" aria-hidden="true"></span>
                <AppIcon v-if="option.icon" :name="option.icon" class="filter-icon" />
                <AppIcon name="check-lg" class="filter-check" />{{ t(option.labelKey) }}
              </button>
            </div>
          </fieldset>
          <div class="d-flex justify-content-between gap-2 border-top pt-3">
            <button
              type="button"
              class="btn btn-outline-secondary clear-filters"
              :disabled="!activeFilterCount"
              @click="clearFilters"
            >
              {{ t('catalog.clearFilters') }}
            </button>
            <button
              type="button"
              class="btn btn-primary close-filters"
              @click="filtersOpen = false"
            >
              {{ t('catalog.filtersDone') }}
            </button>
          </div>
        </section>

        <div
          v-if="activeFilters.length"
          class="d-flex flex-wrap align-items-center gap-2 mb-3 active-filters"
        >
          <span class="small text-body-secondary me-1 shown-count">
            {{ t('catalog.shownOf', { shown: visiblePlants.length, total: totalCount }) }}
          </span>
          <button
            v-for="filter in activeFilters"
            :key="filter.group + filter.value"
            type="button"
            :class="['plant-chip', 'filter-chip', filter.chipClass]"
            :aria-label="t('catalog.removeFilter', { name: t(filter.labelKey) })"
            @click="toggleFilter(filter.group, filter.value)"
          >
            {{ t(filter.labelKey) }}<AppIcon name="x-lg" />
          </button>
        </div>

        <button
          v-if="canLookUp"
          type="button"
          class="btn btn-sm btn-outline-primary mb-3 lookup"
          :disabled="lookupLoading"
          :aria-busy="lookupLoading"
          @click="searchWeb"
        >
          <AppSpinner v-if="lookupLoading" class="me-1" />
          <AppIcon v-else name="search" class="me-1" />
          {{ t('lookup.button', { query: query.trim() }) }}
        </button>
        <AppLoading
          v-if="lookupLoading"
          class="mb-3 lookup-loading"
          size="lg"
          :text="t('lookup.searching')"
        />
        <div v-if="lookupError" class="alert alert-danger lookup-error" role="alert">
          {{ text(lookupError) }}
        </div>
        <section v-if="lookupResults" class="card mb-3 lookup-results">
          <div class="card-header d-flex justify-content-between align-items-center">
            <h2 class="h6 mb-0">{{ t('lookup.heading', { query: lookupQuery }) }}</h2>
            <button
              type="button"
              class="btn-close"
              :aria-label="t('common.close')"
              @click="closeLookup"
            ></button>
          </div>
          <ul class="list-group list-group-flush">
            <li
              v-for="candidate in lookupResults"
              :key="candidate.wikidata_id"
              class="list-group-item candidate"
            >
              <div class="d-flex justify-content-between align-items-start gap-3">
                <img
                  v-if="candidate.image"
                  class="lookup-thumb flex-shrink-0"
                  :src="candidate.image.url"
                  :alt="t('photos.alt', { plant: candidate.article_title })"
                  referrerpolicy="no-referrer"
                />
                <div class="flex-grow-1">
                  <strong>{{ candidate.name }}</strong>
                  <i class="text-body-secondary ms-1">{{ candidate.latin_name }}</i>
                  <span v-if="candidate.rank" class="badge text-bg-light border ms-1">{{
                    t('lookup.rank.' + candidate.rank)
                  }}</span>
                  <p class="small mb-1 mt-1">{{ candidate.description }}</p>
                  <p v-if="candidate.cultivar" class="small text-body-secondary mb-1 cultivar-note">
                    {{
                      t('lookup.cultivarNote', {
                        cultivar: candidate.cultivar,
                        plant: candidate.article_title,
                      })
                    }}
                  </p>
                  <a class="small" :href="candidate.url" target="_blank" rel="noopener noreferrer">
                    <AppIcon name="box-arrow-up-right" class="me-1" />{{
                      t('lookup.source', { title: candidate.article_title })
                    }}
                  </a>
                  <div v-if="cultivarOf(candidate)" class="mt-2">
                    <button
                      type="button"
                      class="btn btn-sm btn-outline-primary add-as-cultivar"
                      @click="addAsCultivar(candidate)"
                    >
                      <AppIcon name="plus-lg" class="me-1" />{{
                        t('lookup.addAsCultivar', {
                          plant: plantName(cultivarOf(candidate)!.plant, currentLang()),
                        })
                      }}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  class="btn btn-sm btn-primary use flex-shrink-0"
                  @click="applyCandidate(candidate)"
                >
                  {{ t('lookup.use') }}
                </button>
              </div>
            </li>
            <li
              v-if="lookupResults.length === 0"
              class="list-group-item text-body-secondary no-results"
            >
              {{ t('lookup.none', { query: lookupQuery }) }}
            </li>
          </ul>
          <div class="card-footer small text-body-secondary">
            {{ t('lookup.license') }}
            <a
              href="https://creativecommons.org/licenses/by-sa/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              >CC BY-SA 4.0</a
            >
          </div>
        </section>

        <div v-if="error" class="alert alert-danger" role="alert">{{ text(error) }}</div>

        <AppLoading v-if="loading" size="lg" :text="t('catalog.loading')" />
        <template v-else>
          <ul v-if="visiblePlants.length" class="list-group">
            <li
              v-for="plant in visiblePlants"
              :key="plant.id"
              class="list-group-item d-flex flex-wrap align-items-center column-gap-3 row-gap-2"
            >
              <div class="d-flex align-items-center gap-2 plant-main">
                <span class="catalog-thumb" aria-hidden="true">
                  <img
                    v-if="thumbOf(plant.id)"
                    :src="thumbOf(plant.id)!.display_url"
                    alt=""
                    loading="lazy"
                    referrerpolicy="no-referrer"
                    @error="markThumbBroken(plant.id)"
                  />
                  <AppIcon v-else name="flower2" />
                </span>
                <div class="d-flex flex-column gap-1">
                  <RouterLink :to="`/plants/${plant.id}`">{{
                    plantName(plant, currentLang())
                  }}</RouterLink>
                  <div class="d-flex flex-wrap align-items-center column-gap-2">
                    <PlantChips :plant="plant" compact />
                    <span
                      v-if="cultivarNames.get(plant.id)?.length"
                      class="small text-body-secondary cultivar-count"
                      :title="cultivarNames.get(plant.id)!.join(', ')"
                      >{{
                        t('catalog.cultivarCount', { count: cultivarNames.get(plant.id)!.length })
                      }}</span
                    >
                  </div>
                </div>
              </div>
              <div class="d-flex align-items-center gap-3 small text-body-secondary plant-facts">
                <span
                  class="fact-sun"
                  :title="plant.sun_requirements ? t(sunKey(plant.sun_requirements)) : ''"
                >
                  <AppIcon
                    v-if="plant.sun_requirements"
                    :name="SUN_ICONS[plant.sun_requirements]"
                    :class="`sun-${plant.sun_requirements}`"
                    :label="t(sunKey(plant.sun_requirements))"
                  />
                </span>
                <span
                  class="fact-water"
                  :title="
                    plant.watering_frequency_days
                      ? t('plant.watering') +
                        ': ' +
                        t('rules.everyDays', { days: plant.watering_frequency_days })
                      : ''
                  "
                >
                  <template v-if="plant.watering_frequency_days">
                    <AppIcon name="droplet" class="water-icon" />
                    <span aria-hidden="true">{{
                      t('catalog.wateringShort', { days: plant.watering_frequency_days })
                    }}</span>
                    <span class="visually-hidden"
                      >{{ t('plant.watering') }}:
                      {{ t('rules.everyDays', { days: plant.watering_frequency_days }) }}</span
                    >
                  </template>
                </span>
                <MonthStrip
                  :kind="catalogSeason(plant).kind"
                  :months="catalogSeason(plant).months"
                />
              </div>
              <div class="d-flex align-items-center gap-2 plant-actions">
                <span v-if="plant.user_id" class="badge text-bg-success">{{
                  t('catalog.yours')
                }}</span>
                <button
                  v-else
                  type="button"
                  class="btn btn-sm btn-outline-secondary clone"
                  :disabled="cloningId === plant.id"
                  :aria-busy="cloningId === plant.id"
                  @click="cloneAndEdit(plant.id)"
                >
                  <AppSpinner v-if="cloningId === plant.id" class="me-1" />
                  <AppIcon v-else name="copy" class="me-1" />
                  {{ t('common.cloneToCustomize') }}
                </button>
                <!-- Same width on every row, so the buttons and badges above line up. -->
                <span class="delete-slot">
                  <button
                    v-if="plant.user_id"
                    type="button"
                    class="btn btn-link p-0 text-danger delete-plant"
                    :disabled="deletingId === plant.id"
                    :aria-label="
                      t('catalog.deleteLabel', { name: plantName(plant, currentLang()) })
                    "
                    :title="t('catalog.deleteLabel', { name: plantName(plant, currentLang()) })"
                    @click="deletePlant(plant)"
                  >
                    <AppSpinner v-if="deletingId === plant.id" />
                    <AppIcon v-else name="x-circle" />
                  </button>
                </span>
              </div>
            </li>
          </ul>
          <template v-else>
            <!-- Not while the web search runs: its spinner says what's happening instead. -->
            <template v-if="query.trim()">
              <p v-if="!lookupLoading" class="text-body-secondary no-matches">
                {{ t('catalog.noMatches', { query }) }}
              </p>
            </template>
            <p v-else class="text-body-secondary no-filter-matches">
              {{ t('catalog.noFilterMatches') }}
            </p>
          </template>
        </template>
      </div>
    </div>

    <CultivarDialog
      :open="!!cultivarDialog"
      :plant-id="cultivarDialog?.plantId ?? ''"
      :plant-name="cultivarDialog?.plantName ?? ''"
      :prefill="cultivarDialog?.prefill ?? null"
      :image="cultivarDialog?.image ?? null"
      @saved="onCultivarSaved"
      @closed="cultivarDialog = null"
    />

    <AppModal :open="addDialogOpen" :title="t('catalog.addHeading')" @closed="closeAddDialog">
      <!-- Created on each opening, so the fields start as set by openAddDialog() / applyCandidate(). -->
      <form v-if="addDialogOpen" class="add-plant-form" novalidate @submit.prevent="addCustomPlant">
        <div class="modal-body">
          <div class="mb-3">
            <label class="form-label" for="new-plant-name">{{ t('common.name') }}</label>
            <input id="new-plant-name" v-model="newPlantName" class="form-control" name="name" />
          </div>
          <div class="mb-3">
            <label class="form-label" for="new-plant-sun">{{ t('catalog.sun') }}</label>
            <select id="new-plant-sun" class="form-select" name="sun" @change="onSunChange">
              <option value="" :selected="!newPlantSun">{{ t('catalog.selectSun') }}</option>
              <option
                v-for="sun in SUN_REQUIREMENTS"
                :key="sun"
                :value="sun"
                :selected="newPlantSun === sun"
              >
                {{ t(sunKey(sun)) }}
              </option>
            </select>
          </div>
          <PlantTraitsFields
            v-model:life-cycle="newPlantLifeCycle"
            v-model:growth-form="newPlantGrowthForm"
            v-model:uses="newPlantUses"
            class="d-block mb-3"
            id-prefix="new-plant"
          />
          <template v-if="prefilledFrom">
            <div class="alert alert-info small py-2 prefill-notice" role="status">
              {{ t(newPlantSun ? 'lookup.prefilledCheck' : 'lookup.prefilled') }}
              <button
                type="button"
                class="btn btn-link btn-sm p-0 align-baseline"
                @click="clearPrefill"
              >
                {{ t('lookup.clearPrefill') }}
              </button>
            </div>
            <div class="mb-3">
              <label class="form-label" for="new-plant-species">{{ t('plant.latinName') }}</label>
              <input
                id="new-plant-species"
                v-model="newPlantSpecies"
                class="form-control fst-italic"
                name="species"
              />
            </div>
            <div v-if="careAvailable" class="mb-3">
              <div class="form-check form-switch">
                <input
                  id="new-plant-use-care"
                  class="form-check-input use-care"
                  type="checkbox"
                  role="switch"
                  :checked="useCare"
                  :disabled="!newPlantSpecies.trim()"
                  @change="onUseCareChange"
                />
                <label class="form-check-label" for="new-plant-use-care">{{
                  t('lookup.care.use')
                }}</label>
              </div>
              <div class="form-text">{{ t('lookup.care.useHint') }}</div>
            </div>
            <!-- Small: the fields are usable while it loads, and a large spinner would make the dialog jump. -->
            <AppLoading
              v-if="careState === 'loading'"
              class="d-block mb-3 care-loading"
              :text="t('lookup.care.loading')"
            />
            <div
              v-else-if="careState === 'found' && careFound"
              class="alert alert-info small py-2 care-found"
              role="status"
            >
              {{
                t(careFound.matched_cultivar ? 'lookup.care.found' : 'lookup.care.foundSpecies', {
                  name: careFound.scientific_name,
                })
              }}
              <a href="https://perenual.com" target="_blank" rel="noopener noreferrer"
                >perenual.com</a
              >
            </div>
            <p v-else-if="careState === 'none'" class="small text-body-secondary care-none">
              {{ t('lookup.care.none') }}
            </p>
            <div
              v-else-if="careState === 'failed' || careState === 'limit'"
              class="alert alert-warning small py-2 care-error"
              role="alert"
            >
              {{ t(careState === 'limit' ? 'lookup.care.limit' : 'lookup.care.failed') }}
            </div>
            <div class="mb-3">
              <label class="form-label" for="new-plant-watering">{{
                t('plant.wateringEvery')
              }}</label>
              <input
                id="new-plant-watering"
                class="form-control"
                name="watering"
                type="number"
                min="1"
                max="365"
                step="1"
                :value="newPlantWatering ?? ''"
                @input="onWateringInput"
              />
            </div>
            <div class="row mb-3">
              <fieldset class="col-md-6">
                <legend class="form-label fs-6 mb-2">{{ t('plant.flowering') }}</legend>
                <MonthStrip
                  v-model:months="newPlantFlowering"
                  class="d-block flowering-picker"
                  kind="flowering"
                  size="lg"
                  editable
                />
              </fieldset>
              <fieldset class="col-md-6">
                <legend class="form-label fs-6 mb-2">{{ t('plant.harvest') }}</legend>
                <MonthStrip
                  v-model:months="newPlantHarvest"
                  class="d-block harvest-picker"
                  kind="harvest"
                  size="lg"
                  editable
                />
              </fieldset>
              <div class="col-12 form-text mt-1">{{ t('plant.pickMonths') }}</div>
            </div>
            <div class="mb-3">
              <label class="form-label" for="new-plant-notes">{{ t('plant.notes') }}</label>
              <textarea
                id="new-plant-notes"
                v-model="newPlantNotes"
                class="form-control"
                name="notes"
                rows="4"
              ></textarea>
            </div>
            <div class="mb-3">
              <label class="form-label" for="new-plant-source">{{ t('plant.sourceUrl') }}</label>
              <input
                id="new-plant-source"
                v-model="newPlantSourceUrl"
                class="form-control"
                name="sourceUrl"
                type="url"
              />
            </div>
          </template>
          <div v-if="newPlantError" class="alert alert-danger" role="alert">
            {{ text(newPlantError) }}
          </div>
        </div>
        <div class="modal-footer justify-content-between">
          <button
            type="button"
            class="btn btn-outline-secondary close-dialog"
            @click="closeAddDialog"
          >
            {{ t('common.close') }}
          </button>
          <button
            type="submit"
            class="btn btn-primary"
            :disabled="savingPlant"
            :aria-busy="savingPlant"
          >
            <AppSpinner v-if="savingPlant" class="me-1" />
            {{ t('catalog.save') }}
          </button>
        </div>
      </form>
    </AppModal>
  </main>
</template>

<style scoped>
.lookup-thumb {
  width: 4.5rem;
  height: 4.5rem;
  object-fit: cover;
  border-radius: 0.4rem;
}
.catalog-thumb {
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
.catalog-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.plant-main {
  flex: 1 1 16rem;
  min-width: 0;
}
.fact-sun {
  display: inline-flex;
  width: 1.25rem;
  font-size: 1.15rem;
}
.fact-water {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  width: 3.25rem;
}
/* Same width on every row (md and up), so the facts before it line up. */
@media (min-width: 768px) {
  .plant-actions {
    min-width: 15.5rem;
    justify-content: flex-end;
  }
}
.delete-slot {
  display: inline-flex;
  justify-content: center;
  width: 1.5rem;
  flex-shrink: 0;
  font-size: 1.15rem;
}
</style>
