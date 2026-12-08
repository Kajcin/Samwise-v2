// The cultivar form's logic, as pure functions.
import { MAX_CULTIVAR_NAME_LENGTH, type Plant, type PlantCandidate } from '@samwise/shared';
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

/** "Nepeta racemosa 'Walker's Low'" → species "Nepeta racemosa", cultivar "Walker's Low". */
export function splitCultivar(latinName: string): { species: string; cultivar: string | null } {
  const match = /^(.*?)\s*['‘’](.+)['‘’]\s*$/.exec(latinName.trim());
  return match
    ? { species: match[1]!.trim(), cultivar: match[2]!.trim() }
    : { species: latinName.trim(), cultivar: null };
}

/** A Latin name for comparing: lowercase, no accents, "×" as "x", single spaces. */
export function normalizeLatin(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/×/g, ' x ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A lookup result that is a cultivar (the query named one, or the article is about one)
 * of a plant already in the catalog, by Latin name: that plant (yours before a built-in
 * one) and the cultivar's name. Null otherwise. A plant that is itself a cultivar (its
 * Latin name has one in quotes) doesn't count.
 */
export function cultivarTarget<P extends Pick<Plant, 'id' | 'user_id' | 'name' | 'species'>>(
  candidate: Pick<PlantCandidate, 'latin_name' | 'cultivar' | 'rank'>,
  plants: readonly P[],
): { plant: P; cultivarName: string } | null {
  const { species, cultivar } = splitCultivar(candidate.latin_name);
  const cultivarName = candidate.cultivar ?? (candidate.rank === 'cultivar' ? cultivar : null);
  if (!cultivarName) return null;
  const wanted = normalizeLatin(species);
  const matches = plants.filter((p) => {
    if (!p.species) return false;
    const own = splitCultivar(p.species);
    return !own.cultivar && normalizeLatin(own.species) === wanted;
  });
  const plant =
    [...matches].sort(
      (a, b) => Number(!a.user_id) - Number(!b.user_id) || a.name.localeCompare(b.name),
    )[0] ?? null;
  return plant ? { plant, cultivarName } : null;
}
