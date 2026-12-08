// The cultivar form's logic, as pure functions.
import { MAX_CULTIVAR_NAME_LENGTH } from '@samwise/shared';
import { isWebAddress } from '../core/web-address';
import { msg, type Message } from '../i18n';
import type { CultivarInput } from './cultivars-api';

/** Mirrors the API's checks (cultivarFields), with messages people understand. */
export function validateCultivarForm(name: string, sourceUrl: string): Message | null {
  if (!name.trim()) return msg('cultivars.errors.nameRequired');
  if (name.trim().length > MAX_CULTIVAR_NAME_LENGTH) {
    return msg('cultivars.errors.nameTooLong', { max: MAX_CULTIVAR_NAME_LENGTH });
  }
  if (sourceUrl.trim() && !isWebAddress(sourceUrl.trim())) {
    return msg('plant.errors.sourceUrlInvalid');
  }
  return null;
}

/** The form's fields as the API takes them: trimmed, empty ones as null. */
export function cultivarInput(name: string, notes: string, sourceUrl: string): CultivarInput {
  return {
    name: name.trim(),
    notes: notes.trim() || null,
    source_url: sourceUrl.trim() || null,
  };
}

/** "Lavender ‘Hidcote’": a plant's name with its cultivar's, as gardeners write it. */
export function withCultivar(plantName: string, cultivarName: string | null | undefined): string {
  return cultivarName ? `${plantName} ‘${cultivarName}’` : plantName;
}
