<script setup lang="ts">
// A task as one line of text, the plant in bold and each bed in italics:
//   Sklizeň — **Bazalka** (_bylinková spirála_: řádek 2, sloupec 2)
//   Sklizeň — **Bazalka** (3×: _okrasné bylinky_: řádek 1, sloupec 2; řádek 3, sloupec 2; _stinný záhonek_: …)
// Each bed is named once, before its cells. `done` strikes the task out (not its places).
import type { Task } from '@samwise/shared';
import { computed } from 'vue';
import { taskText } from './task-format';

const props = withDefaults(defineProps<{ task: Task; done?: boolean }>(), { done: false });
const parts = computed(() => taskText(props.task));
</script>

<template>
  <span class="task-text">
    <s v-if="done" class="text-body-secondary"
      >{{ parts.type
      }}<template v-if="parts.plant">
        — <strong class="task-plant">{{ parts.plant }}</strong></template
      ></s
    >
    <template v-else
      >{{ parts.type
      }}<template v-if="parts.plant">
        — <strong class="task-plant">{{ parts.plant }}</strong></template
      ></template
    >
    <template v-if="parts.count">
      {{ ' '
      }}<small class="task-places text-body-secondary"
        >({{ parts.count > 1 ? parts.count + '×: ' : ''
        }}<template v-for="(bed, i) in parts.beds" :key="i"
          ><template v-if="i > 0">; </template><em class="task-bed">{{ bed.bed }}</em
          >: {{ bed.cells.join('; ') }}</template
        >)</small
      >
    </template>
  </span>
</template>
