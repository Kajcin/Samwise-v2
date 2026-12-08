import type { PhotoCredit, PlantPhoto } from '@samwise/shared';
import { api } from '../core/api';
import { shrinkImage } from '../core/image-resize';

/** The cultivar a photo is of, sent only for a cultivar's photo. */
const ofCultivar = (cultivarId: string | null) => (cultivarId ? { cultivar_id: cultivarId } : {});

/** A free picture found by the plant lookup, with its credit. */
export type PlantImage = PhotoCredit & { url: string };

/**
 * Your photos of a plant: uploads (served by the API, to you only), links shown from their
 * site, and Wikimedia Commons pictures. Show each from its `display_url`.
 */
export const photosApi = {
  /**
   * The plant's own photos, or (`cultivarId`) one of its cultivars': the main one first,
   * then the newest. The API sends both kinds; each says whose it is.
   */
  async list(plantId: string, cultivarId: string | null = null): Promise<PlantPhoto[]> {
    const photos = await api.get<PlantPhoto[]>(`/api/plants/${plantId}/photos`);
    return photos.filter((p) => (p.cultivar_id ?? null) === cultivarId);
  },

  /**
   * A photo for each plant you have photos of, by plant id (catalog list, garden): its main
   * photo, or if only its cultivars have photos, one of theirs.
   */
  async mainPhotos(): Promise<Map<string, PlantPhoto>> {
    const photos = await api.get<PlantPhoto[]>('/api/photos/main');
    return new Map(photos.map((p) => [p.plant_id, p]));
  },

  /**
   * Shrinks the photo in the browser (at most 1600 px, JPEG), then uploads it, to the plant
   * or (`cultivarId`) one of its cultivars. `shrink` is replaceable for tests.
   */
  async upload(
    plantId: string,
    file: Blob,
    cultivarId: string | null = null,
    shrink = shrinkImage,
  ): Promise<PlantPhoto> {
    const image = await shrink(file);
    const query = cultivarId ? `?cultivar_id=${encodeURIComponent(cultivarId)}` : '';
    return api.post<PlantPhoto>(`/api/plants/${plantId}/photos/upload${query}`, image);
  },

  /** A picture shown from its own site; nothing is copied. */
  addLink: (plantId: string, url: string, cultivarId: string | null = null) =>
    api.post<PlantPhoto>(`/api/plants/${plantId}/photos`, {
      kind: 'link',
      url,
      ...ofCultivar(cultivarId),
    }),

  /** A Wikimedia Commons picture found by the plant lookup, with its credit. */
  addWikimedia: (plantId: string, image: PlantImage, cultivarId: string | null = null) =>
    api.post<PlantPhoto>(`/api/plants/${plantId}/photos`, {
      kind: 'wikimedia',
      url: image.url,
      attribution: {
        author: image.author,
        license: image.license,
        licenseUrl: image.licenseUrl,
        sourceUrl: image.sourceUrl,
      },
      ...ofCultivar(cultivarId),
    }),

  setMain: (photoId: string) => api.put<void>(`/api/photos/${photoId}/main`),
  /** Removes the photo; an upload's file is deleted too. */
  remove: (photoId: string) => api.delete(`/api/photos/${photoId}`),
};
