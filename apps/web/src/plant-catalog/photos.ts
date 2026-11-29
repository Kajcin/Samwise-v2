// The plant photos' helpers. Ported from the Angular app's plant-photos.component.ts.

export type PhotoSource = 'upload' | 'link' | 'wikipedia';

/** "Nepeta racemosa 'Walker's Low'" → "Nepeta racemosa": Wikipedia knows species, not cultivars. */
export function wikipediaQuery(species: string | null | undefined, name: string): string {
  // The cultivar comes last and may itself contain an apostrophe ('Walker's Low').
  const latin = (species ?? '')
    .replace(/\s*'.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return latin || name;
}

/** "www.loukykvet.cz" for a link's credit. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
