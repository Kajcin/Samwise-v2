import { MAX_BED_SIZE } from '@samwise/shared';
import { msg, type Message } from '../i18n';

export { MAX_BED_SIZE };

/** The new-bed form's problem, or null (the API checks the same: createBedBody). */
export function validateBedForm(
  name: string,
  rows: number | null,
  cols: number | null,
): Message | null {
  if (!name.trim()) return msg('bedEditor.errors.nameRequired');
  if (rows == null || cols == null || rows < 1 || cols < 1) {
    return msg('bedEditor.errors.sizeAtLeastOne');
  }
  if (!Number.isInteger(rows) || !Number.isInteger(cols)) return msg('bedEditor.errors.sizeWhole');
  if (rows > MAX_BED_SIZE || cols > MAX_BED_SIZE) {
    return msg('bedEditor.errors.sizeAtMost', { max: MAX_BED_SIZE });
  }
  return null;
}
