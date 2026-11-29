<script setup lang="ts">
// The dialog behind useConfirm(), as a Bootstrap modal (CSS only, no Bootstrap
// JavaScript). Cancel has the focus at first, so Enter never deletes by accident; Escape,
// the close button and a click outside all cancel.
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { t } from '../../i18n';
import AppIcon from '../icons/AppIcon.vue';
import { useConfirm } from './confirm';

const dialog = useConfirm();
const cancelButton = ref<HTMLButtonElement | null>(null);

watch(
  () => dialog.current,
  async (current) => {
    // Bootstrap's .modal-open stops the page behind the dialog from scrolling.
    document.body.classList.toggle('modal-open', !!current);
    if (current) {
      await nextTick();
      cancelButton.value?.focus();
    }
  },
);

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') dialog.answer(false);
}
onMounted(() => document.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown));

/** A click on the dimmed area around the dialog (not inside it) cancels. */
function onBackdropClick(event: MouseEvent) {
  if (event.target === event.currentTarget) dialog.answer(false);
}
</script>

<template>
  <template v-if="dialog.current">
    <div class="modal-backdrop fade show"></div>
    <div
      class="modal fade show d-block"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-message"
      @click="onBackdropClick"
    >
      <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <h2 id="confirm-dialog-title" class="modal-title h5">{{ dialog.current.title }}</h2>
            <button
              type="button"
              class="btn-close"
              :aria-label="t('common.close')"
              @click="dialog.answer(false)"
            ></button>
          </div>
          <div class="modal-body">
            <p id="confirm-dialog-message" class="mb-0">{{ dialog.current.message }}</p>
          </div>
          <div class="modal-footer">
            <button
              ref="cancelButton"
              type="button"
              class="btn btn-outline-secondary cancel"
              @click="dialog.answer(false)"
            >
              {{ dialog.current.cancelLabel }}
            </button>
            <button
              type="button"
              class="btn confirm"
              :class="dialog.current.danger ? 'btn-danger' : 'btn-primary'"
              @click="dialog.answer(true)"
            >
              <AppIcon
                v-if="dialog.current.confirmIcon"
                :name="dialog.current.confirmIcon"
                class="me-1"
              />
              {{ dialog.current.confirmLabel }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </template>
</template>
