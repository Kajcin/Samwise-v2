import type { PhotoCredit, PlantPhoto } from '@samwise/shared';
import { api } from '../core/api';
import { shrinkImage } from '../core/image-resize';

/** A free picture found by the plant lookup, with its credit. */
export type PlantImage = PhotoCredit & { url: string };

/**
 * Your photos of a plant: uploads (served by the API, to you only), links shown from their
 * site, and Wikimedia Commons pictures. Show each from its `display_url`.
 */
export const photosApi = {
  /** Main photo first, then the newest. */
  list: (plantId: string) => api.get<PlantPhoto[]>(`/api/plants/${plantId}/photos`),

  /** Your main photo of each plant that has one, by plant id (catalog list, garden). */
  async mainPhotos(): Promise<Map<string, PlantPhoto>> {
    const photos = await api.get<PlantPhoto[]>('/api/photos/main');
    return new Map(photos.map((p) => [p.plant_id, p]));
  },

  /**
   * Shrinks the photo in the browser (at most 1600 px, JPEG), then uploads it. `shrink` is
   * replaceable for tests.
   */
  async upload(plantId: string, file: Blob, shrink = shrinkImage): Promise<PlantPhoto> {
    const image = await shrink(file);
    return api.post<PlantPhoto>(`/api/plants/${plantId}/photos/upload`, image);
  },

  /** A picture shown from its own site; nothing is copied. */
  addLink: (plantId: string, url: string) =>
    api.post<PlantPhoto>(`/api/plants/${plantId}/photos`, { kind: 'link', url }),

  /** A Wikimedia Commons picture found by the plant lookup, with its credit. */
  addWikimedia: (plantId: string, image: PlantImage) =>
    api.post<PlantPhoto>(`/api/plants/${plantId}/photos`, {
      kind: 'wikimedia',
      url: image.url,
      attribution: {
        author: image.author,
        license: image.license,
        licenseUrl: image.licenseUrl,
        sourceUrl: image.sourceUrl,
      },
    }),

  setMain: (photoId: string) => api.put<void>(`/api/photos/${photoId}/main`),
  /** Removes the photo; an upload's file is deleted too. */
  remove: (photoId: string) => api.delete(`/api/photos/${photoId}`),
};
