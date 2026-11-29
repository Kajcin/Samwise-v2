<script setup lang="ts">
// A Bootstrap modal (CSS only, no Bootstrap JavaScript) with a title and a ✕; the page puts
// the rest in the slot, usually a form with .modal-body and .modal-footer, so the footer's
// submit button submits it:
//
//   <AppModal :open="dialogOpen" :title="…" @closed="close">
//     <form v-if="dialogOpen" novalidate @submit.prevent="save">
//       <div class="modal-body">…</div><div class="modal-footer">…</div>
//     </form>
//   </AppModal>
//
// The slot's content belongs to the page: put v-if="open" on a form whose fields should
// start empty each time.
//
// The ✕ and Escape ask to close (`closed`); a click outside does nothing, so a stray click
// can't throw away a half-filled form. On opening, the first field gets the focus; on
// closing, it goes back to where it was.
//
// A body taller than the window scrolls while the title and the footer's buttons stay in
// view (styles.scss, "Dialogs"); an error (role=alert) appearing in it scrolls into view.
import { nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { t } from '../../i18n';

const props = withDefaults(defineProps<{ open?: boolean; title: string }>(), { open: false });
const emit = defineEmits<{ closed: [] }>();

const titleId = `modal-title-${useId()}`;
const content = ref<HTMLElement | null>(null);
let returnFocusTo: HTMLElement | null = null;
let observer: MutationObserver | null = null;

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.open) emit('closed');
}

watch(
  () => props.open,
  async (open) => {
    // Bootstrap's .modal-open stops the page behind the dialog from scrolling.
    document.body.classList.toggle('modal-open', open);
    if (open) {
      const active = document.activeElement;
      returnFocusTo = active instanceof HTMLElement ? active : null;
      await nextTick();
      content.value
        ?.querySelector<HTMLElement>('.modal-body input, .modal-body select, .modal-body textarea')
        ?.focus();
      watchAlerts();
    } else {
      observer?.disconnect();
      observer = null;
      if (returnFocusTo?.isConnected) returnFocusTo.focus();
      returnFocusTo = null;
    }
  },
  { immediate: true },
);

/** A long dialog scrolls its body, so an error appearing at its end may be out of sight. */
function watchAlerts() {
  if (!content.value) return;
  observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of Array.from(mutation.addedNodes)) {
        if (!(node instanceof HTMLElement)) continue;
        const alert = node.matches('[role=alert]')
          ? node
          : node.querySelector<HTMLElement>('[role=alert]');
        if (alert) return alert.scrollIntoView?.({ block: 'nearest' });
      }
    }
  });
  observer.observe(content.value, { childList: true, subtree: true });
}

onMounted(() => document.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown);
  observer?.disconnect();
  // Leaving the page with the dialog open (e.g. saving navigates away) mustn't keep the
  // next page from scrolling.
  if (props.open) document.body.classList.remove('modal-open');
});
</script>

<template>
  <template v-if="open">
    <div class="modal-backdrop fade show"></div>
    <div
      class="modal fade show d-block"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
    >
      <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
        <div ref="content" class="modal-content">
          <div class="modal-header">
            <h2 :id="titleId" class="modal-title h5">{{ title }}</h2>
            <button
              type="button"
              class="btn-close"
              :aria-label="t('common.close')"
              @click="emit('closed')"
            ></button>
          </div>
          <slot />
        </div>
      </div>
    </div>
  </template>
</template>
