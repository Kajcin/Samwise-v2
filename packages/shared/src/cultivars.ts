import { z } from 'zod';

export const MAX_CULTIVAR_NAME_LENGTH = 100;

/**
 * A cultivar of a plant ("Hidcote" lavender): its owner's, also when the plant is a
 * built-in one. Everything that decides care stays on the plant.
 */
export const cultivar = z.object({
  id: z.guid(),
  plant_id: z.guid(),
  /** As typed; unique per plant, ignoring case. */
  name: z.string(),
  notes: z.string().nullable(),
  /** A page describing the cultivar (e.g. a nursery's); Samwise only links to it. */
  source_url: z.string().nullable(),
  /** ISO 8601. */
  created_at: z.string(),
});
export type Cultivar = z.infer<typeof cultivar>;

const cultivarFieldShape = {
  name: z.string().trim().min(1).max(MAX_CULTIVAR_NAME_LENGTH),
  notes: z
    .string()
    .trim()
    .max(5000)
    .nullable()
    .transform((v) => v || null),
  source_url: z
    .string()
    .trim()
    .regex(/^https?:\/\/\S+$/i, 'must be an http(s) link')
    .max(2000)
    .nullable()
    .or(z.literal('').transform(() => null)),
};

/** A new cultivar. */
export const cultivarFields = z.object({
  ...cultivarFieldShape,
  notes: cultivarFieldShape.notes.default(null),
  source_url: cultivarFieldShape.source_url.default(null),
});
export type CultivarFields = z.infer<typeof cultivarFields>;

/** PATCH: any of the fields. */
export const cultivarChanges = z.object(cultivarFieldShape).partial();
export type CultivarChanges = z.infer<typeof cultivarChanges>;

/** What deleting a cultivar would mean. */
export const cultivarDeletionCheck = z.object({
  /** The beds it's in now; while there are any, it can't be deleted. */
  active_beds: z.array(z.string()),
});
export type CultivarDeletionCheck = z.infer<typeof cultivarDeletionCheck>;
