<script setup lang="ts">
// A plant's page: what it is, its care rules, your cultivars of it and photos. Your own
// plants can be edited; built-in ones can be copied to customize. Ported from the Angular app's
// plant-detail.component.
import type { CareRule, Plant, TaskType } from '@samwise/shared';
import { computed, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { ApiError } from '../core/api';
import { useConfirm } from '../core/confirm/confirm';
import { messageOf } from '../core/errors';
import AppIcon from '../core/icons/AppIcon.vue';
import AppLoading from '../core/loading/AppLoading.vue';
import AppSpinner from '../core/loading/AppSpinner.vue';
import AppModal from '../core/modal/AppModal.vue';
import { parseNumberInput } from '../core/number-input';
import { currentLang, msg, t, text, type Message } from '../i18n';
import { catalogApi } from './catalog-api';
import { decidePlantDeletion, inGardenMessage } from './delete-plant';
import {
  describeRuleTiming,
  monthKey,
  plantName,
  plantNotes,
  ruleNotes,
  SUN_REQUIREMENTS,
  sunKey,
  TASK_TYPE_ICONS,
  TASK_TYPES,
  taskTypeKey,
  type SunRequirement,
} from './labels';
import MonthStrip from './MonthStrip.vue';
import PlantChips from './PlantChips.vue';
import PlantCultivars from './PlantCultivars.vue';
import {
  formToChanges,
  linkHost,
  MONTHS,
  plantToForm,
  ruleOrder,
  ruleWithNotes,
  validateCareRuleForm,
  validatePlantForm,
  type MonthPart,
  type PlantForm,
  type TimingType,
} from './plant-detail';
import PlantPhotos from './PlantPhotos.vue';
import PlantTraitsFields from './PlantTraitsFields.vue';
import { describeMonths as describe, SUN_ICONS, type Season } from './traits';

const props = defineProps<{ id: string }>();
const router = useRouter();
const confirm = useConfirm();

/** "květen až září", "duben až červen, září až říjen". */
const describeMonths = (months: readonly number[]) => describe(months, t);

/** The edit form's draft; null when not editing. */
const draft = ref<PlantForm | null>(null);
const saving = ref(false);
const deleting = ref(false);
const cloning = ref(false);
const savingRule = ref(false);
/** While the plant and its rules load. */
const loading = ref(true);
const editError = ref<Message | null>(null);

const plant = ref<Plant | null>(null);
/** Only the owner's custom plants are editable; built-in plants (user_id null) are read-only. */
const isEditable = computed(() => !!plant.value?.user_id);
const rules = ref<CareRule[]>([]);
const careRules = computed(() => [...rules.value].sort(ruleOrder));
const error = ref<Message | null>(null);

async function load() {
  error.value = null;
  plant.value = null;
  draft.value = null;
  rules.value = [];
  loading.value = true;
  try {
    const [found, foundRules] = await Promise.all([
      catalogApi.get(props.id),
      catalogApi.listCareRules(props.id),
    ]);
    plant.value = found;
    rules.value = foundRules;
  } catch (e) {
    error.value = msg('plant.errors.load', { detail: messageOf(e) });
  } finally {
    loading.value = false;
  }
}
watch(() => props.id, load, { immediate: true });

async function refreshCareRules() {
  rules.value = await catalogApi.listCareRules(props.id);
}

async function cloneAndEdit() {
  error.value = null;
  cloning.value = true;
  try {
    const clone = await catalogApi.copy(props.id, currentLang());
    await router.push(`/plants/${clone.id}`);
  } catch (e) {
    error.value = msg('plant.errors.clone', { detail: messageOf(e) });
  } finally {
    cloning.value = false;
  }
}

// --- Editing the plant ---------------------------------------------------------------------

function startEditing() {
  if (!plant.value || !isEditable.value) return;
  draft.value = plantToForm(plant.value);
  editError.value = null;
}

function cancelEditing() {
  draft.value = null;
  editError.value = null;
}

/** Updates one field of the draft (the form's inputs call this). */
function setDraft<K extends keyof PlantForm>(field: K, value: PlantForm[K]) {
  if (draft.value) draft.value = { ...draft.value, [field]: value };
}

const inputValue = (event: Event) => (event.target as HTMLInputElement).value;

async function savePlant() {
  const form = draft.value;
  if (!form) return;
  editError.value = validatePlantForm(form);
  if (editError.value) return;
  saving.value = true;
  try {
    plant.value = await catalogApi.update(props.id, formToChanges(form));
    draft.value = null;
  } catch (e) {
    editError.value = msg('plant.errors.save', { detail: messageOf(e) });
  } finally {
    saving.value = false;
  }
}

/** Not while the plant is in a bed: the page then says where. */
async function deletePlant() {
  if (!plant.value) return;
  deleting.value = true;
  error.value = null;
  try {
    const decision = await decidePlantDeletion(confirm, props.id, plant.value.name);
    if (decision.kind === 'blocked') error.value = decision.message;
    if (decision.kind !== 'confirmed') return;
    await catalogApi.delete(props.id);
    await router.push('/plants');
  } catch (e) {
    error.value =
      e instanceof ApiError && e.code === 'plant_in_garden'
        ? inGardenMessage((e.details.beds as string[]) ?? [])
        : msg('plant.errors.delete', { detail: messageOf(e) });
  } finally {
    deleting.value = false;
  }
}

// --- Care rules ----------------------------------------------------------------------------

async function deleteCareRule(ruleId: string) {
  error.value = null;
  try {
    await catalogApi.deleteCareRule(ruleId);
    await refreshCareRules();
  } catch (e) {
    error.value = msg('plant.errors.deleteRule', { detail: messageOf(e) });
  }
}

async function updateRuleNotes(rule: CareRule, notes: string) {
  error.value = null;
  try {
    await catalogApi.replaceCareRule(rule.id, ruleWithNotes(rule, notes.trim() || null));
    await refreshCareRules();
  } catch (e) {
    error.value = msg('plant.errors.saveNotes', { detail: messageOf(e) });
  }
}

const ruleDialogOpen = ref(false);
const newRuleTaskType = ref<TaskType>('seed_start');
const newRuleTimingType = ref<TimingType>('offset_from_planting');
const newRuleOffsetDays = ref<number | null>(null);
const newRuleRecurrenceDays = ref<number | null>(null);
const newRuleMonth = ref<number | null>(null);
/** null = the whole month. */
const newRuleMonthPart = ref<MonthPart | null>(null);
/** Repeating rules: the months they keep to (none = all year), or a season of the plant. */
const newRuleMonths = ref<readonly number[]>([]);
const newRuleSeason = ref<Season | null>(null);
const newRuleError = ref<Message | null>(null);
const monthParts: { id: string; value: MonthPart | null; label: string }[] = [
  { id: 'whole', value: null, label: 'plant.monthWhole' },
  { id: 'early', value: 'early', label: 'plant.monthEarly' },
  { id: 'late', value: 'late', label: 'plant.monthLate' },
];

function seasonMonths(season: Season): readonly number[] {
  return (season === 'harvest' ? plant.value?.harvest_months : plant.value?.flowering_months) ?? [];
}
/** The seasons a repeating rule can follow: those the plant has months for. */
const ruleSeasons = computed(() =>
  (['harvest', 'flowering'] as const).filter((season) => seasonMonths(season).length),
);

function openRuleDialog() {
  resetRuleForm();
  ruleDialogOpen.value = true;
}

/** Closes the dialog; what was typed is dropped. */
function closeRuleDialog() {
  ruleDialogOpen.value = false;
  resetRuleForm();
}

function resetRuleForm() {
  newRuleTaskType.value = 'seed_start';
  newRuleTimingType.value = 'offset_from_planting';
  newRuleOffsetDays.value = null;
  newRuleRecurrenceDays.value = null;
  newRuleMonth.value = null;
  newRuleMonthPart.value = null;
  newRuleMonths.value = [];
  newRuleSeason.value = null;
  newRuleError.value = null;
}

/** Follows the plant's season instead of months picked by hand, or stops following it. */
function toggleRuleSeason(season: Season) {
  newRuleSeason.value = newRuleSeason.value === season ? null : season;
  newRuleMonths.value = [];
}

function onTimingChange(event: Event) {
  newRuleTimingType.value = inputValue(event) as TimingType;
  newRuleError.value = null;
}

async function addCareRule() {
  const timing = newRuleTimingType.value;
  const offset = timing === 'offset_from_planting' ? newRuleOffsetDays.value : null;
  const recurrence = timing === 'recurring' ? newRuleRecurrenceDays.value : null;
  const month = timing === 'yearly' ? newRuleMonth.value : null;
  newRuleError.value = validateCareRuleForm(timing, offset, recurrence, month);
  if (newRuleError.value) return;
  savingRule.value = true;
  try {
    await catalogApi.addCareRule(props.id, {
      task_type: newRuleTaskType.value,
      timing_type: timing,
      offset_days: offset,
      recurrence_days: recurrence,
      month,
      month_part: timing === 'yearly' ? newRuleMonthPart.value : null,
      months: timing === 'recurring' && !newRuleSeason.value ? [...newRuleMonths.value] : [],
      season: timing === 'recurring' ? newRuleSeason.value : null,
      notes: null,
    });
    closeRuleDialog();
    await refreshCareRules();
  } catch (e) {
    newRuleError.value = msg('plant.errors.saveRule', { detail: messageOf(e) });
  } finally {
    savingRule.value = false;
  }
}
</script>

<template>
  <main class="container pb-5">
    <p>
      <RouterLink to="/plants">{{ t('plant.back') }}</RouterLink>
    </p>

    <div v-if="error" class="alert alert-danger" role="alert">{{ text(error) }}</div>

    <AppLoading v-if="loading" size="lg" :text="t('plant.loading')" />

    <template v-if="plant">
      <div class="d-flex justify-content-between align-items-start gap-3">
        <div class="d-flex flex-wrap align-items-center column-gap-3 row-gap-2 mb-1">
          <h1 class="mb-0">{{ plantName(plant, currentLang()) }}</h1>
          <PlantChips :plant="plant" />
        </div>
        <button
          v-if="isEditable"
          type="button"
          class="btn btn-outline-danger delete-plant"
          :disabled="deleting"
          :aria-busy="deleting"
          :aria-label="t('plant.deletePlant')"
          :title="t('plant.deletePlant')"
          @click="deletePlant"
        >
          <AppSpinner v-if="deleting" />
          <AppIcon v-else name="trash" />
        </button>
        <button
          v-else
          type="button"
          class="btn btn-outline-primary clone"
          :disabled="cloning"
          :aria-busy="cloning"
          @click="cloneAndEdit"
        >
          <AppSpinner v-if="cloning" class="me-1" />
          <AppIcon v-else name="copy" class="me-1" />
          {{ t('common.cloneToCustomize') }}
        </button>
      </div>
      <p v-if="plant.species" class="text-body-secondary">
        <i>{{ plant.species }}</i>
      </p>

      <div class="row g-4 mt-1">
        <div class="col-lg-8">
          <section class="card mb-4 about">
            <form v-if="draft" class="card-body plant-form" novalidate @submit.prevent="savePlant">
              <h2 class="h5 card-title">{{ t('plant.editHeading') }}</h2>
              <div class="row g-3">
                <div class="col-md-6">
                  <label class="form-label" for="plant-name">{{ t('common.name') }}</label>
                  <input
                    id="plant-name"
                    class="form-control"
                    name="name"
                    :value="draft.name"
                    @input="setDraft('name', inputValue($event))"
                  />
                </div>
                <div class="col-md-6">
                  <label class="form-label" for="plant-species">{{ t('plant.latinName') }}</label>
                  <input
                    id="plant-species"
                    class="form-control fst-italic"
                    name="species"
                    :value="draft.species"
                    @input="setDraft('species', inputValue($event))"
                  />
                </div>
                <PlantTraitsFields
                  class="col-12"
                  id-prefix="plant"
                  :life-cycle="draft.lifeCycle"
                  :growth-form="draft.growthForm"
                  :uses="draft.uses"
                  @update:life-cycle="setDraft('lifeCycle', $event)"
                  @update:growth-form="setDraft('growthForm', $event)"
                  @update:uses="setDraft('uses', $event)"
                />
                <div class="col-md-6">
                  <label class="form-label" for="plant-sun">{{ t('plant.sun') }}</label>
                  <select
                    id="plant-sun"
                    class="form-select"
                    name="sun"
                    @change="setDraft('sun', inputValue($event) as SunRequirement)"
                  >
                    <option
                      v-for="sun in SUN_REQUIREMENTS"
                      :key="sun"
                      :value="sun"
                      :selected="draft.sun === sun"
                    >
                      {{ t(sunKey(sun)) }}
                    </option>
                  </select>
                </div>
                <div class="col-md-6">
                  <label class="form-label" for="plant-watering">{{
                    t('plant.wateringEvery')
                  }}</label>
                  <input
                    id="plant-watering"
                    class="form-control"
                    name="watering"
                    type="number"
                    min="1"
                    max="365"
                    step="1"
                    :value="draft.wateringDays ?? ''"
                    @input="setDraft('wateringDays', parseNumberInput(inputValue($event)))"
                  />
                </div>
                <fieldset class="col-md-6">
                  <legend class="form-label fs-6 mb-2">{{ t('plant.flowering') }}</legend>
                  <MonthStrip
                    class="d-block flowering-picker"
                    kind="flowering"
                    size="lg"
                    editable
                    :months="draft.floweringMonths"
                    @update:months="setDraft('floweringMonths', $event)"
                  />
                </fieldset>
                <fieldset class="col-md-6">
                  <legend class="form-label fs-6 mb-2">{{ t('plant.harvest') }}</legend>
                  <MonthStrip
                    class="d-block harvest-picker"
                    kind="harvest"
                    size="lg"
                    editable
                    :months="draft.harvestMonths"
                    @update:months="setDraft('harvestMonths', $event)"
                  />
                </fieldset>
                <div class="col-12 form-text mt-1">{{ t('plant.pickMonths') }}</div>
                <div class="col-12">
                  <label class="form-label" for="plant-source">{{ t('plant.sourceUrl') }}</label>
                  <input
                    id="plant-source"
                    class="form-control"
                    name="sourceUrl"
                    type="url"
                    inputmode="url"
                    placeholder="https://"
                    :value="draft.sourceUrl"
                    @input="setDraft('sourceUrl', inputValue($event))"
                  />
                  <div class="form-text">{{ t('plant.sourceUrlHint') }}</div>
                </div>
                <div class="col-12">
                  <label class="form-label" for="plant-notes">{{ t('plant.notes') }}</label>
                  <textarea
                    id="plant-notes"
                    class="form-control"
                    name="notes"
                    rows="3"
                    :value="draft.notes"
                    @input="setDraft('notes', inputValue($event))"
                  ></textarea>
                </div>
              </div>
              <div v-if="editError" class="alert alert-danger mt-3 mb-0" role="alert">
                {{ text(editError) }}
              </div>
              <div class="d-flex flex-wrap gap-2 mt-3">
                <button
                  type="submit"
                  class="btn btn-primary save"
                  :disabled="saving"
                  :aria-busy="saving"
                >
                  <AppSpinner v-if="saving" class="me-1" />
                  <AppIcon v-else name="check-lg" class="me-1" />
                  {{ t('plant.save') }}
                </button>
                <button
                  type="button"
                  class="btn btn-outline-secondary cancel"
                  :disabled="saving"
                  @click="cancelEditing"
                >
                  {{ t('plant.cancel') }}
                </button>
              </div>
            </form>
            <div v-else class="card-body">
              <div class="d-flex justify-content-between align-items-start">
                <h2 class="h5 card-title">{{ t('plant.about') }}</h2>
                <button
                  v-if="isEditable"
                  type="button"
                  class="btn btn-sm btn-outline-primary edit"
                  @click="startEditing"
                >
                  <AppIcon name="pencil" class="me-1" />{{ t('plant.edit') }}
                </button>
              </div>
              <dl class="row mb-0">
                <template v-if="plant.sun_requirements">
                  <dt class="col-sm-4">
                    <AppIcon
                      :name="SUN_ICONS[plant.sun_requirements]"
                      :class="`sun-${plant.sun_requirements} me-1`"
                    />{{ t('plant.sun') }}
                  </dt>
                  <dd class="col-sm-8">{{ t(sunKey(plant.sun_requirements)) }}</dd>
                </template>
                <template v-if="plant.watering_frequency_days">
                  <dt class="col-sm-4">
                    <AppIcon name="droplet" class="water-icon me-1" />{{ t('plant.watering') }}
                  </dt>
                  <dd class="col-sm-8">
                    {{ t('rules.everyDays', { days: plant.watering_frequency_days }) }}
                  </dd>
                </template>
                <template v-if="plant.flowering_months.length">
                  <dt class="col-sm-4">
                    <AppIcon name="flower1" class="flowering-icon me-1" />{{ t('plant.flowering') }}
                  </dt>
                  <dd class="col-sm-8 flowering">
                    <div class="mb-1">{{ describeMonths(plant.flowering_months) }}</div>
                    <MonthStrip
                      class="d-block"
                      kind="flowering"
                      size="lg"
                      :months="plant.flowering_months"
                    />
                  </dd>
                </template>
                <template v-if="plant.harvest_months.length">
                  <dt class="col-sm-4">
                    <AppIcon name="basket" class="harvest-icon me-1" />{{ t('plant.harvest') }}
                  </dt>
                  <dd class="col-sm-8 harvest">
                    <div class="mb-1">{{ describeMonths(plant.harvest_months) }}</div>
                    <MonthStrip
                      class="d-block"
                      kind="harvest"
                      size="lg"
                      :months="plant.harvest_months"
                    />
                  </dd>
                </template>
                <template v-if="plant.source_url">
                  <dt class="col-sm-4">
                    <AppIcon name="box-arrow-up-right" class="text-primary me-1" />{{
                      t('plant.source')
                    }}
                  </dt>
                  <dd class="col-sm-8">
                    <a
                      class="source-link"
                      :href="plant.source_url"
                      target="_blank"
                      rel="noopener noreferrer"
                      >{{ linkHost(plant.source_url) }}</a
                    >
                  </dd>
                </template>
              </dl>
              <p v-if="plantNotes(plant, currentLang())" class="mt-3 mb-0 plant-notes">
                {{ plantNotes(plant, currentLang()) }}
              </p>
            </div>
          </section>

          <section class="card care-rules">
            <div class="card-header d-flex justify-content-between align-items-center">
              <h2 class="h5 mb-0">{{ t('plant.careRules') }}</h2>
              <button
                v-if="isEditable"
                type="button"
                class="btn btn-sm btn-outline-primary add-rule"
                :aria-label="t('plant.addRule')"
                :title="t('plant.addRule')"
                @click="openRuleDialog"
              >
                <AppIcon name="plus-lg" class="me-1" />{{ t('common.add') }}
              </button>
            </div>
            <ul class="list-group list-group-flush">
              <li v-for="rule in careRules" :key="rule.id" class="list-group-item">
                <button
                  v-if="isEditable"
                  type="button"
                  class="btn btn-sm btn-link text-danger float-end p-0 delete-rule"
                  :aria-label="t('plant.deleteRule')"
                  :title="t('plant.deleteRule')"
                  @click="deleteCareRule(rule.id)"
                >
                  <AppIcon name="trash" />
                </button>
                <AppIcon :name="TASK_TYPE_ICONS[rule.task_type]" class="text-primary me-1" />
                {{
                  t('plant.rule', {
                    type: t(taskTypeKey(rule.task_type)),
                    timing: text(describeRuleTiming(rule)),
                  })
                }}
                <input
                  v-if="isEditable"
                  class="form-control form-control-sm mt-2"
                  :aria-label="t('plant.notesLabel', { type: t(taskTypeKey(rule.task_type)) })"
                  :value="rule.notes ?? ''"
                  :placeholder="t('plant.notes')"
                  @change="updateRuleNotes(rule, inputValue($event))"
                />
                <small v-else-if="ruleNotes(rule, currentLang())" class="text-body-secondary"
                  >({{ ruleNotes(rule, currentLang()) }})</small
                >
              </li>
              <li v-if="careRules.length === 0" class="list-group-item text-body-secondary mb-0">
                {{ t('plant.noRules') }}
              </li>
            </ul>
            <div class="card-footer small text-body-secondary">
              {{ t(isEditable ? 'plant.rulesNote' : 'plant.readOnly') }}
            </div>
          </section>

          <PlantCultivars
            class="d-block mt-4"
            :plant-id="plant.id"
            :plant-name="plantName(plant, currentLang())"
          />
        </div>

        <div class="col-lg-4 order-first order-lg-last">
          <PlantPhotos
            class="plant-image d-block"
            :plant-id="plant.id"
            :plant-name="plantName(plant, currentLang())"
            :species="plant.species"
          />
        </div>
      </div>

      <AppModal
        v-if="isEditable"
        :open="ruleDialogOpen"
        :title="t('plant.addRuleHeading')"
        @closed="closeRuleDialog"
      >
        <!-- Created on each opening, so the fields always start empty. -->
        <form v-if="ruleDialogOpen" class="rule-form" novalidate @submit.prevent="addCareRule">
          <div class="modal-body">
            <div class="mb-3">
              <label class="form-label" for="rule-task">{{ t('plant.task') }}</label>
              <select
                id="rule-task"
                class="form-select"
                name="task"
                @change="newRuleTaskType = inputValue($event) as TaskType"
              >
                <option
                  v-for="type in TASK_TYPES"
                  :key="type"
                  :value="type"
                  :selected="newRuleTaskType === type"
                >
                  {{ t(taskTypeKey(type)) }}
                </option>
              </select>
            </div>
            <div class="mb-3">
              <label class="form-label" for="rule-timing">{{ t('plant.when') }}</label>
              <select id="rule-timing" class="form-select" name="timing" @change="onTimingChange">
                <option
                  value="offset_from_planting"
                  :selected="newRuleTimingType === 'offset_from_planting'"
                >
                  {{ t('plant.timingOffset') }}
                </option>
                <option value="recurring" :selected="newRuleTimingType === 'recurring'">
                  {{ t('plant.timingRecurring') }}
                </option>
                <option value="yearly" :selected="newRuleTimingType === 'yearly'">
                  {{ t('plant.timingYearly') }}
                </option>
              </select>
            </div>
            <div v-if="newRuleTimingType === 'offset_from_planting'" class="mb-3">
              <label class="form-label" for="rule-offset">{{ t('plant.offsetDays') }}</label>
              <input
                id="rule-offset"
                class="form-control"
                name="offset"
                type="number"
                min="0"
                step="1"
                :value="newRuleOffsetDays ?? ''"
                @input="newRuleOffsetDays = parseNumberInput(inputValue($event))"
              />
            </div>
            <template v-else-if="newRuleTimingType === 'yearly'">
              <div class="mb-3">
                <label class="form-label" for="rule-month">{{ t('plant.month') }}</label>
                <select
                  id="rule-month"
                  class="form-select"
                  name="month"
                  @change="newRuleMonth = parseNumberInput(inputValue($event))"
                >
                  <option value="" :selected="newRuleMonth == null">{{ t('plant.notSet') }}</option>
                  <option
                    v-for="month in MONTHS"
                    :key="month"
                    :value="month"
                    :selected="newRuleMonth === month"
                  >
                    {{ t(monthKey(month)) }}
                  </option>
                </select>
              </div>
              <div class="mb-3">
                <span id="rule-month-part-label" class="form-label d-block">{{
                  t('plant.monthPart')
                }}</span>
                <div class="btn-group w-100" role="group" aria-labelledby="rule-month-part-label">
                  <template v-for="part in monthParts" :key="part.id">
                    <input
                      :id="'month-part-' + part.id"
                      type="radio"
                      class="btn-check"
                      name="monthPart"
                      :value="part.id"
                      :checked="newRuleMonthPart === part.value"
                      @change="newRuleMonthPart = part.value"
                    />
                    <label class="btn btn-outline-primary btn-sm" :for="'month-part-' + part.id">{{
                      t(part.label)
                    }}</label>
                  </template>
                </div>
                <div class="form-text">{{ t('plant.monthPartHint') }}</div>
              </div>
            </template>
            <template v-else>
              <div class="mb-3">
                <label class="form-label" for="rule-recurrence">{{
                  t('plant.recurrenceDays')
                }}</label>
                <input
                  id="rule-recurrence"
                  class="form-control"
                  name="recurrence"
                  type="number"
                  min="1"
                  step="1"
                  :value="newRuleRecurrenceDays ?? ''"
                  @input="newRuleRecurrenceDays = parseNumberInput(inputValue($event))"
                />
              </div>
              <fieldset class="mb-3 rule-months">
                <legend class="form-label fs-6 mb-2">{{ t('plant.ruleMonths') }}</legend>
                <div v-if="ruleSeasons.length" class="d-flex flex-wrap gap-2 mb-2">
                  <button
                    v-for="season in ruleSeasons"
                    :key="season"
                    type="button"
                    :class="[
                      'btn btn-outline-primary btn-sm rule-season',
                      `rule-season-${season}`,
                      { active: newRuleSeason === season },
                    ]"
                    :aria-pressed="newRuleSeason === season"
                    @click="toggleRuleSeason(season)"
                  >
                    <AppIcon :name="season === 'harvest' ? 'basket' : 'flower1'" class="me-1" />{{
                      t('plant.ruleSeason.' + season)
                    }}
                  </button>
                </div>
                <template v-if="newRuleSeason">
                  <MonthStrip
                    class="d-block"
                    :kind="newRuleSeason"
                    size="lg"
                    :months="seasonMonths(newRuleSeason)"
                  />
                  <div class="form-text">{{ t('plant.ruleSeasonHint') }}</div>
                </template>
                <template v-else>
                  <MonthStrip
                    v-model:months="newRuleMonths"
                    class="d-block rule-months-picker"
                    kind="rule"
                    size="lg"
                    editable
                    :label="t('plant.ruleMonths')"
                  />
                  <div class="form-text">{{ t('plant.ruleMonthsHint') }}</div>
                </template>
              </fieldset>
            </template>
            <div v-if="newRuleError" class="alert alert-danger" role="alert">
              {{ text(newRuleError) }}
            </div>
          </div>
          <div class="modal-footer justify-content-between">
            <button
              type="button"
              class="btn btn-outline-secondary close-dialog"
              @click="closeRuleDialog"
            >
              {{ t('common.close') }}
            </button>
            <button
              type="submit"
              class="btn btn-primary"
              :disabled="savingRule"
              :aria-busy="savingRule"
            >
              <AppSpinner v-if="savingRule" class="me-1" />
              {{ t('plant.saveRule') }}
            </button>
          </div>
        </form>
      </AppModal>
    </template>
  </main>
</template>
