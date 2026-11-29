<script setup lang="ts">
// All tasks, by when they're due, filterable by type, bed and status; manual tasks are added
// in a dialog. Ported from the Angular app's task-agenda.component.
import type { Bed, TaskType } from '@samwise/shared';
import { computed, ref } from 'vue';
import { toIsoDate } from '../core/dates';
import { messageOf } from '../core/errors';
import AppIcon from '../core/icons/AppIcon.vue';
import AppLoading from '../core/loading/AppLoading.vue';
import AppSpinner from '../core/loading/AppSpinner.vue';
import AppModal from '../core/modal/AppModal.vue';
import { gardenApi } from '../garden/garden-api';
import { msg, t, text, type Message } from '../i18n';
import { TASK_TYPE_ICONS, TASK_TYPES, taskTypeKey } from '../plant-catalog/labels';
import { filterTasks, isOverdue, taskApi, type Task } from './task-api';
import { filterByStatus, type StatusFilter } from './task-agenda';
import { formatDue, groupByDueDate } from './task-format';
import TaskText from './TaskText.vue';

const loading = ref(true);
const error = ref<Message | null>(null);
const tasks = ref<Task[]>([]);
const beds = ref<Bed[]>([]);

const typeFilter = ref<TaskType | ''>('');
const bedFilter = ref('');
const statusFilter = ref<StatusFilter>('todo');
const days = computed(() =>
  groupByDueDate(
    filterByStatus(
      filterTasks(tasks.value, {
        taskType: typeFilter.value || undefined,
        bedId: bedFilter.value || undefined,
      }),
      statusFilter.value,
    ),
  ),
);

const busyTaskId = ref<string | null>(null);

async function load() {
  try {
    const [taskList, bedList] = await Promise.all([taskApi.listAll(), gardenApi.listBeds()]);
    tasks.value = taskList;
    beds.value = bedList;
  } catch (e) {
    error.value = msg('tasks.errors.load', { detail: messageOf(e) });
  } finally {
    loading.value = false;
  }
}

async function refresh() {
  tasks.value = await taskApi.listAll();
}

async function toggleDone(task: Task) {
  busyTaskId.value = task.id;
  error.value = null;
  try {
    if (task.completed_at) await taskApi.markIncomplete(task.id);
    else await taskApi.markComplete(task.id);
    await refresh();
  } catch (e) {
    error.value = msg('tasks.errors.update', { detail: messageOf(e) });
  } finally {
    busyTaskId.value = null;
  }
}

// --- The "add a task" dialog ---------------------------------------------------------------

const addDialogOpen = ref(false);
const newTaskType = ref<TaskType>('fertilize');
const newTaskDue = ref(toIsoDate(new Date()));
const newTaskError = ref<Message | null>(null);
const savingTask = ref(false);

/** Opens the "Add a task" dialog with the defaults: fertilizing, due today. */
function openAddDialog() {
  newTaskType.value = 'fertilize';
  newTaskDue.value = toIsoDate(new Date());
  newTaskError.value = null;
  addDialogOpen.value = true;
}

/** Closes the dialog; what was chosen is dropped. */
function closeAddDialog() {
  addDialogOpen.value = false;
  newTaskError.value = null;
}

async function addManualTask() {
  if (!newTaskDue.value) {
    newTaskError.value = msg('tasks.errors.chooseDueDate');
    return;
  }
  newTaskError.value = null;
  savingTask.value = true;
  try {
    await taskApi.addManualTask(newTaskType.value, newTaskDue.value);
    addDialogOpen.value = false;
    await refresh();
  } catch (e) {
    newTaskError.value = msg('tasks.errors.add', { detail: messageOf(e) });
  } finally {
    savingTask.value = false;
  }
}

void load();
</script>

<template>
  <main class="container pb-5">
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
      <h1 class="mb-0">{{ t('tasks.heading') }}</h1>
      <button type="button" class="btn btn-primary add-task-button" @click="openAddDialog">
        <AppIcon name="plus-lg" class="me-1" />{{ t('tasks.add') }}
      </button>
    </div>

    <form class="filters row g-2 mb-4" @submit.prevent>
      <div class="col-sm-4">
        <label class="form-label small text-body-secondary mb-1" for="filter-type">{{
          t('tasks.filterType')
        }}</label>
        <select id="filter-type" v-model="typeFilter" class="form-select" name="type">
          <option value="">{{ t('tasks.allTypes') }}</option>
          <option v-for="type in TASK_TYPES" :key="type" :value="type">
            {{ t(taskTypeKey(type)) }}
          </option>
        </select>
      </div>
      <div class="col-sm-4">
        <label class="form-label small text-body-secondary mb-1" for="filter-bed">{{
          t('tasks.filterBed')
        }}</label>
        <select id="filter-bed" v-model="bedFilter" class="form-select" name="bed">
          <option value="">{{ t('tasks.allBeds') }}</option>
          <option v-for="bed in beds" :key="bed.id" :value="bed.id">{{ bed.name }}</option>
        </select>
      </div>
      <div class="col-sm-4">
        <label class="form-label small text-body-secondary mb-1" for="filter-status">{{
          t('tasks.filterShow')
        }}</label>
        <select id="filter-status" v-model="statusFilter" class="form-select" name="status">
          <option value="todo">{{ t('tasks.showTodo') }}</option>
          <option value="done">{{ t('tasks.showDone') }}</option>
          <option value="all">{{ t('tasks.showAll') }}</option>
        </select>
      </div>
    </form>

    <div v-if="error" class="alert alert-danger" role="alert">{{ text(error) }}</div>

    <div class="row g-4">
      <div class="col-12">
        <AppLoading v-if="loading" size="lg" :text="t('tasks.loading')" />
        <template v-else>
          <section v-for="day in days" :key="day.date + (day.until ?? '')" class="day card mb-3">
            <h2 class="card-header h6 mb-0">{{ formatDue(day.date, day.until) }}</h2>
            <ul class="list-group list-group-flush">
              <li
                v-for="task in day.tasks"
                :key="task.id"
                class="task list-group-item d-flex align-items-center gap-3"
                :data-id="task.id"
              >
                <div class="flex-grow-1">
                  <AppIcon
                    :name="TASK_TYPE_ICONS[task.task_type]"
                    class="me-1"
                    :class="task.completed_at ? 'text-body-secondary' : 'text-primary'"
                  />
                  <TaskText :task="task" :done="!!task.completed_at" />
                  <span v-if="isOverdue(task)" class="badge text-bg-danger ms-1"
                    ><AppIcon name="exclamation-triangle" class="me-1" />{{
                      t('common.overdue')
                    }}</span
                  >
                </div>
                <button
                  type="button"
                  class="btn btn-sm flex-shrink-0"
                  :class="task.completed_at ? 'btn-outline-secondary' : 'btn-outline-primary'"
                  :disabled="busyTaskId === task.id"
                  :aria-busy="busyTaskId === task.id"
                  @click="toggleDone(task)"
                >
                  <AppSpinner v-if="busyTaskId === task.id" class="me-1" />
                  <AppIcon
                    v-else
                    :name="task.completed_at ? 'arrow-counterclockwise' : 'check-lg'"
                    class="me-1"
                  />
                  {{ t(task.completed_at ? 'common.undo' : 'common.done') }}
                </button>
              </li>
            </ul>
          </section>
          <p v-if="days.length === 0" class="text-body-secondary">{{ t('tasks.noMatches') }}</p>
        </template>
      </div>
    </div>

    <AppModal :open="addDialogOpen" :title="t('tasks.addHeading')" @closed="closeAddDialog">
      <!-- Created on each opening, so the fields start fresh. -->
      <form v-if="addDialogOpen" class="add-task" novalidate @submit.prevent="addManualTask">
        <div class="modal-body">
          <div class="mb-3">
            <label class="form-label" for="new-task-type">{{ t('tasks.type') }}</label>
            <select id="new-task-type" v-model="newTaskType" class="form-select" name="newType">
              <option v-for="type in TASK_TYPES" :key="type" :value="type">
                {{ t(taskTypeKey(type)) }}
              </option>
            </select>
          </div>
          <div class="mb-3">
            <label class="form-label" for="new-task-due">{{ t('tasks.due') }}</label>
            <input
              id="new-task-due"
              v-model="newTaskDue"
              class="form-control"
              name="newDue"
              type="date"
            />
          </div>
          <div v-if="newTaskError" class="alert alert-danger" role="alert">
            {{ text(newTaskError) }}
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
            :disabled="savingTask"
            :aria-busy="savingTask"
          >
            <AppSpinner v-if="savingTask" class="me-1" />
            {{ t('tasks.save') }}
          </button>
        </div>
      </form>
    </AppModal>
  </main>
</template>
