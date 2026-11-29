<script setup lang="ts">
// The overview: the coming week's tasks (and overdue ones), and the beds. Ported from the
// Angular app's dashboard.component.
import { ref } from 'vue';
import { RouterLink } from 'vue-router';
import { messageOf } from '../core/errors';
import AppIcon from '../core/icons/AppIcon.vue';
import AppLoading from '../core/loading/AppLoading.vue';
import AppSpinner from '../core/loading/AppSpinner.vue';
import { gardenApi, slotCount } from '../garden/garden-api';
import { msg, t, text, type Message } from '../i18n';
import { TASK_TYPE_ICONS } from '../plant-catalog/labels';
import { groupByBedSummary, type BedSummary } from './task-agenda';
import { isOverdue, taskApi, type Task } from './task-api';
import { formatDue } from './task-format';
import TaskText from './TaskText.vue';

/** Days ahead the dashboard looks (overdue unfinished tasks are always included). */
const UPCOMING_DAYS = 7;

const loading = ref(true);
const error = ref<Message | null>(null);
const upcoming = ref<Task[]>([]);
const bedSummaries = ref<BedSummary[]>([]);
const busyTaskId = ref<string | null>(null);

async function load() {
  try {
    await Promise.all([loadTasks(), loadBeds()]);
  } catch (e) {
    error.value = msg('dashboard.errors.load', { detail: messageOf(e) });
  } finally {
    loading.value = false;
  }
}

async function loadTasks() {
  upcoming.value = await taskApi.listUpcoming(UPCOMING_DAYS);
}

async function loadBeds() {
  const beds = await gardenApi.listBeds();
  const counts = await Promise.all(
    beds.map(
      async (bed) => [bed.id, (await gardenApi.listActivePlantings(bed.id)).length] as const,
    ),
  );
  bedSummaries.value = groupByBedSummary(beds, new Map(counts));
}

async function markDone(task: Task) {
  busyTaskId.value = task.id;
  error.value = null;
  try {
    await taskApi.markComplete(task.id);
    await loadTasks();
  } catch (e) {
    error.value = msg('tasks.errors.update', { detail: messageOf(e) });
  } finally {
    busyTaskId.value = null;
  }
}

void load();
</script>

<template>
  <main class="container pb-5">
    <h1 class="mb-4">{{ t('dashboard.heading') }}</h1>

    <div v-if="error" class="alert alert-danger" role="alert">{{ text(error) }}</div>

    <AppLoading v-if="loading" size="lg" :text="t('common.loading')" />
    <div v-else class="row g-4">
      <section class="col-lg-8">
        <div class="card h-100">
          <div class="card-header d-flex justify-content-between align-items-center">
            <h2 class="h5 mb-0">
              {{ t('dashboard.comingUp') }}
              <span class="text-body-secondary fw-normal">{{
                t('dashboard.nextDays', { days: UPCOMING_DAYS })
              }}</span>
            </h2>
            <RouterLink class="small" to="/tasks">{{ t('dashboard.allTasks') }}</RouterLink>
          </div>
          <ul class="list-group list-group-flush">
            <li
              v-for="task in upcoming"
              :key="task.id"
              class="task list-group-item d-flex align-items-center gap-3"
            >
              <div class="flex-grow-1">
                <div>
                  <strong>{{ formatDue(task.due_date, task.due_until) }}</strong>
                  <span v-if="isOverdue(task)" class="badge text-bg-danger ms-1"
                    ><AppIcon name="exclamation-triangle" class="me-1" />{{
                      t('common.overdue')
                    }}</span
                  >
                </div>
                <div>
                  <AppIcon :name="TASK_TYPE_ICONS[task.task_type]" class="text-primary me-1" />
                  <TaskText :task="task" />
                </div>
              </div>
              <button
                type="button"
                class="btn btn-sm btn-outline-primary flex-shrink-0"
                :disabled="busyTaskId === task.id"
                :aria-busy="busyTaskId === task.id"
                @click="markDone(task)"
              >
                <AppSpinner v-if="busyTaskId === task.id" class="me-1" />
                <AppIcon v-else name="check-lg" class="me-1" />
                {{ t('common.done') }}
              </button>
            </li>
            <li v-if="upcoming.length === 0" class="list-group-item text-body-secondary">
              {{ t('dashboard.nothingToDo', { days: UPCOMING_DAYS }) }}
            </li>
          </ul>
        </div>
      </section>

      <section class="col-lg-4">
        <div class="card h-100">
          <div class="card-header">
            <h2 class="h5 mb-0">{{ t('dashboard.beds') }}</h2>
          </div>
          <ul class="list-group list-group-flush">
            <li v-for="summary in bedSummaries" :key="summary.bed.id" class="bed list-group-item">
              <RouterLink to="/garden">{{ summary.bed.name }}</RouterLink>
              <div class="small text-body-secondary">
                {{
                  t('dashboard.cellsPlanted', {
                    planted: summary.plantingCount,
                    cells: slotCount(summary.bed),
                  })
                }}
              </div>
            </li>
            <li v-if="bedSummaries.length === 0" class="list-group-item">
              {{ t('dashboard.noBeds') }}
              <RouterLink :to="{ path: '/garden', query: { newBed: '1' } }">{{
                t('dashboard.createFirstBed')
              }}</RouterLink>.
            </li>
          </ul>
        </div>
      </section>
    </div>
  </main>
</template>
