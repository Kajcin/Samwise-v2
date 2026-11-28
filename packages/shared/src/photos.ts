import { z } from 'zod';

/** Uploads are at most this big (the browser shrinks photos to about 1600 px first). */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const webAddress = z
  .string()
  .trim()
  .max(2000)
  .regex(/^https?:\/\/\S+$/i, 'must be an http(s) link');

/** Who made a Wikimedia Commons picture and under which licence (shown under it). */
export const photoCredit = z.object({
  author: z.string().max(500).nullable(),
  license: z.string().max(200),
  licenseUrl: webAddress.nullable(),
  /** The picture's page on Wikimedia Commons. */
  sourceUrl: webAddress,
});
export type PhotoCredit = z.infer<typeof photoCredit>;

export const plantPhoto = z.object({
  id: z.guid(),
  plant_id: z.guid(),
  kind: z.enum(['upload', 'link', 'wikimedia']),
  /** For links and Wikimedia pictures: where the picture is. Null for uploads. */
  url: z.string().nullable(),
  attribution: photoCredit.nullable(),
  is_main: z.boolean(),
  /** ISO timestamp */
  created_at: z.string(),
  /** Where to show it from: the link, or /api/photos/<id>/file for an upload. */
  display_url: z.string(),
});
export type PlantPhoto = z.infer<typeof plantPhoto>;

/** Adding a picture shown from its own site (nothing is copied). */
export const addPhotoBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('link'), url: webAddress }),
  z.object({ kind: z.literal('wikimedia'), url: webAddress, attribution: photoCredit }),
]);
export type AddPhoto = z.infer<typeof addPhotoBody>;
