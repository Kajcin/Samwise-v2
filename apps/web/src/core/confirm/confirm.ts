import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
import type { IconName } from '../icons/icons.generated';

export interface ConfirmOptions {
  /** Already translated, like all texts here. */
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  /** A destructive action: the confirm button is red. */
  danger?: boolean;
  confirmIcon?: IconName;
}

interface OpenDialog extends ConfirmOptions {
  resolve: (confirmed: boolean) => void;
  /** Gets the focus back when the dialog closes. */
  returnFocusTo: HTMLElement | null;
}

/**
 * Asks the user to confirm, in Samwise's own dialog (ConfirmDialog.vue, placed once in
 * App.vue):
 *
 *   if (await useConfirm().ask({ title, message, confirmLabel, cancelLabel, danger: true })) { … }
 */
export const useConfirm = defineStore('confirm', () => {
  const open = shallowRef<OpenDialog | null>(null);
  const current = computed<ConfirmOptions | null>(() => open.value);

  function ask(options: ConfirmOptions): Promise<boolean> {
    answer(false); // a dialog still open counts as cancelled
    const active = document.activeElement;
    return new Promise((resolve) => {
      open.value = {
        ...options,
        resolve,
        returnFocusTo: active instanceof HTMLElement ? active : null,
      };
    });
  }

  function answer(confirmed: boolean): void {
    const dialog = open.value;
    if (!dialog) return;
    open.value = null;
    dialog.resolve(confirmed);
    if (dialog.returnFocusTo?.isConnected) dialog.returnFocusTo.focus();
  }

  return { current, ask, answer };
});
