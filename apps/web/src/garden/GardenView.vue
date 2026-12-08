<script setup lang="ts">
// The garden: each bed as a grid of its slots. Click a slot to plant something or take it
// out; "Edit" changes the bed's name and shape. Ported from the Angular app's
// garden-layout.component.
import {
  MAX_BED_SIZE,
  type Bed,
  type Plant,
  type PlantPhoto,
  type Planting,
} from '@samwise/shared';
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../core/api';
import { useConfirm } from '../core/confirm/confirm';
import { toIsoDate } from '../core/dates';
import { messageOf } from '../core/errors';
import AppIcon from '../core/icons/AppIcon.vue';
import AppLoading from '../core/loading/AppLoading.vue';
import AppSpinner from '../core/loading/AppSpinner.vue';
import AppModal from '../core/modal/AppModal.vue';
import { parseNumberInput } from '../core/number-input';
import { currentLang, msg, t, text, type Message } from '../i18n';
import { catalogApi } from '../plant-catalog/catalog-api';
import { withCultivar } from '../plant-catalog/cultivars';
import { byPlant, cultivarsApi, type Cultivar } from '../plant-catalog/cultivars-api';
import { plantName } from '../plant-catalog/labels';
import { photosApi } from '../plant-catalog/photos-api';
import { validateBedForm } from './bed-form';
import { gardenApi, slotCount } from './garden-api';
import { buildEditGrid, buildGrid, editErrorMessage, GAP, type EditCell, type Grid } from './grid';

interface SelectedCell {
  bed: Bed;
  row: number;
  col: number;
  planting: Planting | null;
}

const route = useRoute();
const router = useRouter();
const confirm = useConfirm();

const loading = ref(true);
const error = ref<Message | null>(null);
const beds = ref<Bed[]>([]);
const grids = shallowRef<Record<string, Grid>>({});
const plants = ref<Plant[]>([]);

/** Your cultivars, to plant and to name in the grid; empty if they fail to load. */
const cultivars = ref<Cultivar[]>([]);
const cultivarsByPlant = computed(() => byPlant(cultivars.value));
const cultivarNames = computed(() => new Map(cultivars.value.map((c) => [c.id, c.name])));

/** A photo for each plant, by plant id; empty until loaded (or if that fails). */
const mainPhotos = shallowRef<ReadonlyMap<string, PlantPhoto>>(new Map());
/** Each cultivar's main photo, by cultivar id. */
const cultivarPhotos = shallowRef<ReadonlyMap<string, PlantPhoto>>(new Map());
/** Photos that didn't load (by photo id): their cells fall back to the next one, or none. */
const brokenPhotos = ref(new Set<string>());

/**
 * Plant names for the grid, in the current language; your own copies are marked so
 * they're distinguishable from built-ins.
 */
const plantLabels = computed(() => {
  const lang = currentLang();
  return new Map(
    plants.value.map((p) => {
      const name = plantName(p, lang);
      return [p.id, p.user_id ? t('garden.ownPlant', { name }) : name];
    }),
  );
});
const plantOptions = computed(() => {
  const lang = currentLang();
  return [...plants.value].sort(
    (a, b) =>
      plantName(a, lang).localeCompare(plantName(b, lang), lang) ||
      Number(!!a.user_id) - Number(!!b.user_id),
  );
});

function plantLabel(plantId: string): string {
  return plantLabels.value.get(plantId) ?? t('garden.unknownPlant');
}

/** A planting's cultivar name, if it names one. */
function cultivarName(planting: Planting): string | null {
  return planting.cultivar_id ? (cultivarNames.value.get(planting.cultivar_id) ?? null) : null;
}

/**
 * A planting's name: its plant's with its cultivar, your own copies marked after it
 * ("Levandule ‘Hidcote’ (vlastní)").
 */
function plantingLabel(planting: Planting): string {
  const cultivar = cultivarName(planting);
  if (!cultivar) return plantLabel(planting.plant_id);
  const plant = plants.value.find((p) => p.id === planting.plant_id);
  if (!plant) return withCultivar(t('garden.unknownPlant'), cultivar);
  const name = withCultivar(plantName(plant, currentLang()), cultivar);
  return plant.user_id ? t('garden.ownPlant', { name }) : name;
}

/** Your cultivars of a plant, by name. */
function cultivarsOf(plantId: string): Cultivar[] {
  return cultivarsByPlant.value.get(plantId) ?? [];
}

// --- Planting and taking out ---------------------------------------------------------------

const selected = shallowRef<SelectedCell | null>(null);
const newPlantId = ref('');
/** Optional: one of the chosen plant's cultivars. */
const newCultivarId = ref('');
watch(newPlantId, () => (newCultivarId.value = ''));
const newPlantedDate = ref(toIsoDate(new Date()));
const cellError = ref<Message | null>(null);
const busy = ref(false);

function isSelected(bed: Bed, row: number, col: number): boolean {
  const s = selected.value;
  return !!s && s.bed.id === bed.id && s.row === row && s.col === col;
}

function selectCell(bed: Bed, row: number, col: number, planting: Planting | null) {
  selected.value = { bed, row, col, planting };
  newPlantId.value = '';
  newCultivarId.value = '';
  newPlantedDate.value = toIsoDate(new Date());
  cellError.value = null;
}

function closePanel() {
  selected.value = null;
  cellError.value = null;
}

async function assign() {
  const cell = selected.value;
  if (!cell) return;
  if (!newPlantId.value) return (cellError.value = msg('garden.errors.choosePlant'));
  if (!newPlantedDate.value) return (cellError.value = msg('garden.errors.choosePlantingDate'));
  await runOnCell(cell, () =>
    gardenApi.plant(cell.bed.id, {
      row: cell.row,
      col: cell.col,
      plant_id: newPlantId.value,
      planted_date: newPlantedDate.value,
      cultivar_id: newCultivarId.value || null,
    }),
  );
}

/** Sets which of its plant's cultivars a planted cell is, or none. */
async function changeCultivar(event: Event) {
  const cell = selected.value;
  if (!cell?.planting) return;
  const plantingId = cell.planting.id;
  const cultivarId = (event.target as HTMLSelectElement).value || null;
  await runOnCell(cell, () => gardenApi.setCultivar(plantingId, cultivarId));
}

async function remove() {
  const cell = selected.value;
  if (!cell?.planting) return;
  const plantingId = cell.planting.id;
  await runOnCell(cell, () => gardenApi.removePlanting(plantingId));
}

/** Runs a cell change, then refreshes the bed; on failure keeps the panel open with the error. */
async function runOnCell(cell: SelectedCell, change: () => Promise<unknown>) {
  busy.value = true;
  cellError.value = null;
  try {
    await change();
    selected.value = null;
  } catch (e) {
    cellError.value =
      e instanceof ApiError && e.code === 'cell_occupied'
        ? msg('garden.errors.cellOccupied')
        : msg('garden.errors.action', { detail: messageOf(e) });
  } finally {
    busy.value = false;
  }
  // Refresh either way: after a conflict the grid may be stale.
  await refreshBed(cell.bed).catch((e: unknown) => {
    error.value = msg('garden.errors.refresh', { bed: cell.bed.name, detail: messageOf(e) });
  });
}

// --- Loading -------------------------------------------------------------------------------

/** The garden works without photos, so a failure here is only logged. */
function loadMainPhotos() {
  photosApi
    .mainPhotos()
    .then((photos) => (mainPhotos.value = photos))
    .catch((e: unknown) => console.error('Could not load the plant photos:', messageOf(e)));
  cultivarsApi
    .mainPhotos()
    .then((photos) => (cultivarPhotos.value = photos))
    .catch((e: unknown) => console.error('Could not load the cultivar photos:', messageOf(e)));
}

/** The garden works without cultivar names too: cells then show just the plant. */
async function loadCultivars(): Promise<Cultivar[]> {
  try {
    return await cultivarsApi.listAll();
  } catch (e) {
    console.error('Could not load the cultivars:', messageOf(e));
    return [];
  }
}

/** A planted cell's photo: its cultivar's if it has one, else its plant's; none that failed. */
function cellPhoto(planting: Planting): PlantPhoto | null {
  const candidates = [
    planting.cultivar_id ? cultivarPhotos.value.get(planting.cultivar_id) : undefined,
    mainPhotos.value.get(planting.plant_id),
  ];
  return candidates.find((p) => p && !brokenPhotos.value.has(p.id)) ?? null;
}

function markPhotoBroken(photoId: string) {
  brokenPhotos.value = new Set(brokenPhotos.value).add(photoId);
}

async function load() {
  loadMainPhotos();
  try {
    const [bedList, plantList, cultivarList] = await Promise.all([
      gardenApi.listBeds(),
      catalogApi.list(),
      loadCultivars(),
    ]);
    plants.value = plantList;
    cultivars.value = cultivarList;
    beds.value = bedList;
    await Promise.all(bedList.map((bed) => refreshBed(bed)));
  } catch (e) {
    error.value = msg('garden.errors.load', { detail: messageOf(e) });
  } finally {
    loading.value = false;
  }
}

async function refreshBed(bed: Bed) {
  const plantings = await gardenApi.listActivePlantings(bed.id);
  grids.value = { ...grids.value, [bed.id]: buildGrid(bed.rows, bed.cols, plantings, bed.gaps) };
}

// --- Editing a bed -------------------------------------------------------------------------

const editingBedId = ref<string | null>(null);
const editName = ref('');
/** The running edit: 'add:r:c', 'remove:r:c', 'delete' or 'rename'. */
const editBusy = ref<string | null>(null);
const editError = ref<Message | null>(null);

function editGrid(bed: Bed): EditCell[][] {
  return buildEditGrid(bed, grids.value[bed.id] ?? [], MAX_BED_SIZE);
}

function startEditing(bed: Bed) {
  selected.value = null;
  editingBedId.value = bed.id;
  editName.value = bed.name;
  editError.value = null;
}

/** Saves the name if it changed, and leaves edit mode. */
async function finishEditing(bed: Bed) {
  const name = editName.value.trim();
  if (!name) return (editError.value = msg('bedEditor.errors.nameRequired'));
  if (name !== bed.name) {
    const renamed = await runEdit('rename', () => gardenApi.renameBed(bed.id, name));
    if (!renamed) return;
    replaceBed(renamed);
  }
  editingBedId.value = null;
  editError.value = null;
}

async function addSlot(bed: Bed, cell: EditCell) {
  const updated = await runEdit(`add:${cell.row}:${cell.col}`, () =>
    gardenApi.addSlot(bed.id, cell.row, cell.col),
  );
  if (updated) await afterShapeChange(updated);
}

/** A slot with a plant asks first: the plant comes out with it. */
async function removeSlot(bed: Bed, cell: EditCell) {
  if (cell.planting) {
    const confirmed = await confirm.ask({
      title: t('garden.removeSlotTitle'),
      message: t('garden.removeSlotMessage', { plant: plantingLabel(cell.planting) }),
      confirmLabel: t('garden.removeSlotConfirm'),
      cancelLabel: t('common.cancel'),
      danger: true,
      confirmIcon: 'trash',
    });
    if (!confirmed) return;
  }
  const updated = await runEdit(`remove:${cell.row}:${cell.col}`, () =>
    gardenApi.removeSlot(bed.id, cell.row, cell.col),
  );
  if (updated) await afterShapeChange(updated);
}

/** Only an empty bed: the plants come out first (in the garden, or by removing their slots). */
async function deleteBed(bed: Bed) {
  const grid = grids.value[bed.id] ?? [];
  if (grid.some((row) => row.some((cell) => !!cell && cell !== GAP))) {
    return (editError.value = msg('garden.errors.bedNotEmpty'));
  }
  const confirmed = await confirm.ask({
    title: t('garden.deleteBedTitle'),
    message: t('garden.deleteBedMessage', { name: bed.name }),
    confirmLabel: t('garden.deleteBedConfirm'),
    cancelLabel: t('common.cancel'),
    danger: true,
    confirmIcon: 'trash',
  });
  if (!confirmed) return;
  const deleted = await runEdit('delete', () => gardenApi.deleteBed(bed.id).then(() => true));
  if (!deleted) return;
  beds.value = beds.value.filter((b) => b.id !== bed.id);
  const { [bed.id]: _gone, ...rest } = grids.value;
  grids.value = rest;
  editingBedId.value = null;
}

/** Runs one edit; on failure shows why and resolves to null. */
async function runEdit<T>(key: string, change: () => Promise<T>): Promise<T | null> {
  editBusy.value = key;
  editError.value = null;
  try {
    return await change();
  } catch (e) {
    editError.value = editErrorMessage(e);
    return null;
  } finally {
    editBusy.value = null;
  }
}

function replaceBed(updated: Bed) {
  beds.value = beds.value.map((b) => (b.id === updated.id ? updated : b));
}

/** After a slot came or went: the box may have changed and the plants may have moved. */
async function afterShapeChange(updated: Bed) {
  replaceBed(updated);
  await refreshBed(updated).catch((e: unknown) => {
    error.value = msg('garden.errors.refresh', { bed: updated.name, detail: messageOf(e) });
  });
}

// --- The new-bed dialog --------------------------------------------------------------------

const bedDialogOpen = ref(false);
const newBedName = ref('');
const newBedRows = ref<number | null>(3);
const newBedCols = ref<number | null>(3);
const bedError = ref<Message | null>(null);
const savingBed = ref(false);

function openBedDialog() {
  newBedName.value = '';
  newBedRows.value = 3;
  newBedCols.value = 3;
  bedError.value = null;
  bedDialogOpen.value = true;
}

/** Closes the dialog; what was typed is dropped. */
function closeBedDialog() {
  bedDialogOpen.value = false;
  bedError.value = null;
}

async function saveBed() {
  const rows = newBedRows.value;
  const cols = newBedCols.value;
  bedError.value = validateBedForm(newBedName.value, rows, cols);
  if (bedError.value) return;
  savingBed.value = true;
  try {
    const bed = await gardenApi.createBed(newBedName.value.trim(), rows!, cols!);
    beds.value = [...beds.value, bed].sort((a, b) => a.name.localeCompare(b.name, currentLang()));
    grids.value = { ...grids.value, [bed.id]: buildGrid(bed.rows, bed.cols, []) };
    bedDialogOpen.value = false;
  } catch (e) {
    bedError.value = msg('bedEditor.errors.save', { detail: messageOf(e) });
  } finally {
    savingBed.value = false;
  }
}

// /garden?newBed=1 (e.g. the dashboard's "create your first bed") opens the dialog.
if ('newBed' in route.query) {
  openBedDialog();
  void router.replace({ query: {} });
}
void load();
</script>

<template>
  <main class="container pb-5">
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
      <h1 class="mb-0">{{ t('garden.heading') }}</h1>
      <button type="button" class="btn btn-primary new-bed" @click="openBedDialog">
        <AppIcon name="plus-lg" class="me-1" />{{ t('garden.newBed') }}
      </button>
    </div>

    <div v-if="error" class="alert alert-danger" role="alert">{{ text(error) }}</div>

    <AppLoading v-if="loading" size="lg" :text="t('garden.loading')" />
    <template v-else>
      <section v-for="bed in beds" :key="bed.id" class="card mb-4">
        <div class="card-body">
          <template v-if="editingBedId === bed.id">
            <form
              class="d-flex flex-wrap align-items-center gap-2 mb-2 bed-edit-header"
              novalidate
              @submit.prevent="finishEditing(bed)"
            >
              <label class="visually-hidden" :for="'bed-name-' + bed.id">{{
                t('garden.bedName')
              }}</label>
              <input
                :id="'bed-name-' + bed.id"
                v-model="editName"
                class="form-control bed-name-input"
                name="bedName"
              />
              <div class="ms-auto d-flex gap-2">
                <button
                  type="button"
                  class="btn btn-sm btn-outline-danger delete-bed"
                  :disabled="!!editBusy"
                  :aria-busy="editBusy === 'delete'"
                  :aria-label="t('garden.deleteBed')"
                  :title="t('garden.deleteBed')"
                  @click="deleteBed(bed)"
                >
                  <AppSpinner v-if="editBusy === 'delete'" />
                  <AppIcon v-else name="trash" />
                </button>
                <button
                  type="submit"
                  class="btn btn-sm btn-primary done-editing"
                  :disabled="!!editBusy"
                  :aria-busy="editBusy === 'rename'"
                >
                  <AppSpinner v-if="editBusy === 'rename'" class="me-1" />
                  <AppIcon v-else name="check-lg" class="me-1" />
                  {{ t('garden.done') }}
                </button>
              </div>
            </form>
            <p class="small text-body-secondary">{{ t('garden.editHint') }}</p>
            <div v-if="editError" class="alert alert-danger edit-error" role="alert">
              {{ text(editError) }}
            </div>

            <div class="table-responsive mb-3">
              <table class="bed-grid bed-edit-grid">
                <tbody>
                  <tr v-for="(row, ri) in editGrid(bed)" :key="ri">
                    <td v-for="cell in row" :key="cell.col">
                      <button
                        v-if="cell.kind === 'slot'"
                        type="button"
                        class="remove-slot"
                        :class="{ planted: !!cell.planting }"
                        :disabled="!!editBusy || slotCount(bed) <= 1"
                        :title="
                          slotCount(bed) <= 1 ? t('garden.errors.lastSlot') : t('garden.removeSlot')
                        "
                        :aria-label="
                          t('garden.removeSlotLabel', {
                            row: cell.row + 1,
                            col: cell.col + 1,
                            content: cell.planting
                              ? plantingLabel(cell.planting)
                              : t('garden.empty'),
                          })
                        "
                        @click="removeSlot(bed, cell)"
                      >
                        <AppSpinner v-if="editBusy === `remove:${cell.row}:${cell.col}`" />
                        <template v-else>
                          {{ cell.planting ? plantingLabel(cell.planting) : '' }}
                          <AppIcon name="x-lg" class="remove-mark" />
                        </template>
                      </button>
                      <button
                        v-else-if="cell.kind === 'add'"
                        type="button"
                        class="add-slot"
                        :disabled="!!editBusy"
                        :title="t('garden.addSlot')"
                        :aria-label="
                          t('garden.addSlotLabel', { row: cell.row + 1, col: cell.col + 1 })
                        "
                        @click="addSlot(bed, cell)"
                      >
                        <AppSpinner v-if="editBusy === `add:${cell.row}:${cell.col}`" />
                        <AppIcon v-else name="plus-lg" />
                      </button>
                      <span v-else class="cell-spacer" aria-hidden="true"></span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>

          <template v-else>
            <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
              <h2 class="h5 card-title mb-0">
                {{ bed.name }}
                <small class="text-body-secondary fw-normal"
                  >({{ t('garden.slotCount', { count: slotCount(bed) }) }})</small
                >
              </h2>
              <button
                type="button"
                class="btn btn-sm btn-outline-primary edit-bed flex-shrink-0"
                :disabled="!!editingBedId"
                @click="startEditing(bed)"
              >
                <AppIcon name="pencil" class="me-1" />{{ t('garden.edit') }}
              </button>
            </div>
            <p class="small text-body-secondary">{{ t('garden.hint') }}</p>

            <!-- Wide beds scroll sideways on phones instead of squashing the cells. -->
            <div class="table-responsive mb-3">
              <table class="bed-grid">
                <tbody>
                  <tr v-for="(row, r) in grids[bed.id] ?? []" :key="r">
                    <td v-for="(cell, c) in row" :key="c">
                      <span v-if="cell === GAP" class="cell-spacer" aria-hidden="true"></span>
                      <button
                        v-else
                        type="button"
                        :class="{
                          planted: !!cell,
                          'with-photo': !!cell && !!cellPhoto(cell),
                          selected: isSelected(bed, r, c),
                        }"
                        :title="cell ? plantingLabel(cell) : ''"
                        :aria-label="
                          t('garden.cellLabel', {
                            row: r + 1,
                            col: c + 1,
                            content: cell ? plantingLabel(cell) : t('garden.empty'),
                          })
                        "
                        @click="selectCell(bed, r, c, cell)"
                      >
                        <template v-if="cell && cellPhoto(cell)">
                          <img
                            :src="cellPhoto(cell)!.display_url"
                            alt=""
                            loading="lazy"
                            referrerpolicy="no-referrer"
                            @error="markPhotoBroken(cellPhoto(cell)!.id)"
                          />
                          <span v-if="cultivarName(cell)" class="cell-cultivar">{{
                            cultivarName(cell)
                          }}</span>
                          <span class="cell-name">{{ plantLabel(cell.plant_id) }}</span>
                        </template>
                        <template v-else-if="cell">
                          <span v-if="cultivarName(cell)" class="d-block cell-cultivar-line">{{
                            cultivarName(cell)
                          }}</span>
                          {{ plantLabel(cell.plant_id) }}
                        </template>
                        <template v-else>+</template>
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div
              v-if="selected && selected.bed.id === bed.id"
              class="cell-panel border rounded p-3"
            >
              <div class="d-flex justify-content-between align-items-start mb-2">
                <h3 class="h6 mb-0">
                  {{ t('garden.cellHeading', { row: selected.row + 1, col: selected.col + 1 }) }}
                </h3>
                <button
                  type="button"
                  class="btn-close"
                  :aria-label="t('common.close')"
                  @click="closePanel"
                ></button>
              </div>
              <template v-if="selected.planting">
                <p>
                  {{
                    t('garden.plantedOn', {
                      plant: plantingLabel(selected.planting),
                      date: selected.planting.planted_date,
                    })
                  }}
                </p>
                <div
                  v-if="cultivarsOf(selected.planting.plant_id).length"
                  class="mb-3 planted-cultivar"
                >
                  <label class="form-label small mb-1" :for="'planted-cultivar-' + bed.id">{{
                    t('garden.cultivar')
                  }}</label>
                  <select
                    :id="'planted-cultivar-' + bed.id"
                    class="form-select"
                    name="plantedCultivar"
                    :disabled="busy"
                    @change="changeCultivar"
                  >
                    <option value="" :selected="!selected.planting.cultivar_id">
                      {{ t('plant.notSet') }}
                    </option>
                    <option
                      v-for="cultivar in cultivarsOf(selected.planting.plant_id)"
                      :key="cultivar.id"
                      :value="cultivar.id"
                      :selected="selected.planting.cultivar_id === cultivar.id"
                    >
                      {{ cultivar.name }}
                    </option>
                  </select>
                </div>
                <button
                  type="button"
                  class="btn btn-outline-danger btn-sm"
                  :disabled="busy"
                  :aria-busy="busy"
                  @click="remove"
                >
                  <AppSpinner v-if="busy" class="me-1" />
                  <AppIcon v-else name="trash" class="me-1" />
                  {{ t('garden.remove') }}
                </button>
              </template>
              <form v-else class="row g-2 align-items-end" novalidate @submit.prevent="assign">
                <div class="col-sm-6 col-lg">
                  <label class="form-label small mb-1" :for="'plant-' + bed.id">{{
                    t('garden.plant')
                  }}</label>
                  <select
                    :id="'plant-' + bed.id"
                    v-model="newPlantId"
                    class="form-select"
                    name="plant"
                  >
                    <option value="">{{ t('garden.choosePlant') }}</option>
                    <option v-for="plant in plantOptions" :key="plant.id" :value="plant.id">
                      {{ plantLabel(plant.id) }}
                    </option>
                  </select>
                </div>
                <div v-if="cultivarsOf(newPlantId).length" class="col-sm-6 col-lg">
                  <label class="form-label small mb-1" :for="'cultivar-' + bed.id">{{
                    t('garden.cultivar')
                  }}</label>
                  <select
                    :id="'cultivar-' + bed.id"
                    v-model="newCultivarId"
                    class="form-select"
                    name="cultivar"
                  >
                    <option value="">{{ t('plant.notSet') }}</option>
                    <option
                      v-for="cultivar in cultivarsOf(newPlantId)"
                      :key="cultivar.id"
                      :value="cultivar.id"
                    >
                      {{ cultivar.name }}
                    </option>
                  </select>
                </div>
                <div class="col-sm-4 col-lg-3">
                  <label class="form-label small mb-1" :for="'planted-' + bed.id">{{
                    t('garden.planted')
                  }}</label>
                  <input
                    :id="'planted-' + bed.id"
                    v-model="newPlantedDate"
                    class="form-control"
                    name="planted"
                    type="date"
                  />
                </div>
                <div class="col-sm-2 d-grid">
                  <button type="submit" class="btn btn-primary" :disabled="busy" :aria-busy="busy">
                    <AppSpinner v-if="busy" class="me-1" />
                    <AppIcon v-else name="flower1" class="me-1" />
                    {{ t('garden.plantButton') }}
                  </button>
                </div>
              </form>
              <div v-if="cellError" class="alert alert-danger mt-3 mb-0" role="alert">
                {{ text(cellError) }}
              </div>
            </div>
          </template>
        </div>
      </section>
      <p v-if="beds.length === 0">
        {{ t('dashboard.noBeds') }}
        <button
          type="button"
          class="btn btn-link p-0 align-baseline first-bed"
          @click="openBedDialog"
        >
          {{ t('dashboard.createFirstBed') }}</button>.
      </p>
    </template>

    <AppModal :open="bedDialogOpen" :title="t('bedEditor.heading')" @closed="closeBedDialog">
      <!-- Created on each opening, so the fields start fresh. -->
      <form v-if="bedDialogOpen" class="bed-form" novalidate @submit.prevent="saveBed">
        <div class="modal-body">
          <div class="mb-3">
            <label class="form-label" for="bed-name">{{ t('common.name') }}</label>
            <input
              id="bed-name"
              v-model="newBedName"
              class="form-control"
              name="name"
              :placeholder="t('bedEditor.namePlaceholder')"
            />
          </div>
          <div class="row g-3">
            <div class="col-6">
              <label class="form-label" for="bed-rows">{{ t('bedEditor.rows') }}</label>
              <input
                id="bed-rows"
                class="form-control"
                name="rows"
                type="number"
                min="1"
                :max="MAX_BED_SIZE"
                step="1"
                :value="newBedRows ?? ''"
                @input="newBedRows = parseNumberInput(($event.target as HTMLInputElement).value)"
              />
            </div>
            <div class="col-6">
              <label class="form-label" for="bed-cols">{{ t('bedEditor.cols') }}</label>
              <input
                id="bed-cols"
                class="form-control"
                name="cols"
                type="number"
                min="1"
                :max="MAX_BED_SIZE"
                step="1"
                :value="newBedCols ?? ''"
                @input="newBedCols = parseNumberInput(($event.target as HTMLInputElement).value)"
              />
            </div>
          </div>
          <div class="form-text">{{ t('bedEditor.sizeHint', { max: MAX_BED_SIZE }) }}</div>
          <div v-if="bedError" class="alert alert-danger mt-3 mb-0" role="alert">
            {{ text(bedError) }}
          </div>
        </div>
        <div class="modal-footer justify-content-between">
          <button
            type="button"
            class="btn btn-outline-secondary close-dialog"
            @click="closeBedDialog"
          >
            {{ t('common.close') }}
          </button>
          <button
            type="submit"
            class="btn btn-primary"
            :disabled="savingBed"
            :aria-busy="savingBed"
          >
            <AppSpinner v-if="savingBed" class="me-1" />
            {{ t('bedEditor.save') }}
          </button>
        </div>
      </form>
    </AppModal>
  </main>
</template>

<style scoped>
.bed-grid {
  border-collapse: separate;
  border-spacing: 4px;
}
.bed-grid td {
  padding: 0;
}
.bed-grid button {
  width: 5.5rem;
  height: 3.5rem;
  padding: 0.25rem;
  border: 1px solid #b5c79a;
  border-radius: 0.5rem;
  background: #f4f7ec;
  color: #6c7a5a;
  font-size: 0.85rem;
  line-height: 1.1;
  overflow: hidden;
  cursor: pointer;
}
.bed-grid button:hover {
  border-color: #3b6e22;
}
.bed-grid button.planted {
  background: #cfe3b0;
  color: #2f5a1b;
  font-weight: 600;
}
/* A cultivar's name: in a cell without a photo, its first line. */
.bed-grid button .cell-cultivar-line {
  font-style: italic;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* With a photo: the picture fills the cell, the name sits on a dark band at the bottom
   (a cultivar's on one at the top). */
.bed-grid button.with-photo {
  position: relative;
  padding: 0;
  color: #fff;
}
.bed-grid button.with-photo img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.bed-grid button.with-photo .cell-cultivar {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  padding: 0.1rem 0.2rem;
  background: linear-gradient(rgba(0, 0, 0, 0.6), transparent);
  font-size: 0.7rem;
  font-style: italic;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
}
.bed-grid button.with-photo .cell-name {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 0.1rem 0.2rem;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.65));
  font-size: 0.75rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
}
.bed-grid .cell-spacer {
  display: block;
  width: 5.5rem;
  height: 3.5rem;
}
/* Editing: "+" adds a slot; a slot shows a ✕ and is removed when clicked. */
.bed-grid button.add-slot {
  border-style: dashed;
  background: transparent;
  color: #3b6e22;
  font-size: 1.1rem;
}
.bed-grid button.add-slot:hover {
  background: #f4f7ec;
}
.bed-grid button.remove-slot {
  position: relative;
}
.bed-grid button.remove-slot :deep(.remove-mark) {
  position: absolute;
  top: 0.15rem;
  right: 0.2rem;
  color: #b02a37;
  font-size: 0.85rem;
  line-height: 1;
}
.bed-grid button.remove-slot:hover {
  border-color: #b02a37;
}
.bed-grid button.remove-slot:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
.bed-name-input {
  max-width: 20rem;
}
.bed-grid button.selected {
  outline: 3px solid #3b6e22;
  outline-offset: 1px;
}
.bed-grid button:focus-visible {
  outline: 3px solid #3b6e22;
  outline-offset: 1px;
}
</style>
