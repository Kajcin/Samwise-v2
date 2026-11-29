import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { preferences, savePreferencesBody, type Language, type Preferences } from '@samwise/shared';
import { queueUpcomingTaskEvents } from '../calendar/outbox.js';
import { utcToday } from '../dates.js';
import type { Db } from '../db/index.js';

export async function getPreferences(db: Db, userId: string): Promise<Preferences> {
  const row = await db
    .selectFrom('user_preferences')
    .select('language')
    .where('user_id', '=', userId)
    .executeTakeFirst();
  return { language: row?.language ?? null };
}

/** Saves the user's language (or, with onlyIfUnset, only if none is saved); returns what's saved. */
export async function saveLanguage(
  db: Db,
  userId: string,
  language: Language,
  onlyIfUnset: boolean,
  today: string,
): Promise<Preferences> {
  return db.transaction().execute(async (trx) => {
    const before = await getPreferences(trx, userId);
    await trx
      .insertInto('user_preferences')
      .values({ user_id: userId, language })
      .onConflict((oc) =>
        onlyIfUnset
          ? oc.column('user_id').doNothing()
          : oc.column('user_id').doUpdateSet({ language }),
      )
      .execute();
    const after = await getPreferences(trx, userId);
    // Events are written in the user's language (English until one is saved).
    if ((before.language ?? 'en') !== (after.language ?? 'en')) {
      await queueUpcomingTaskEvents(trx, userId, today);
    }
    return after;
  });
}

export function preferenceRoutes(deps: { db: Db; now: () => Date }) {
  const { db, now } = deps;

  return async function plugin(app: FastifyInstance) {
    const api = app.withTypeProvider<ZodTypeProvider>();
    api.addHook('preHandler', app.requireUser);

    api.get('/api/preferences', { schema: { response: { 200: preferences } } }, (request) =>
      getPreferences(db, request.user!.id),
    );

    api.put(
      '/api/preferences',
      { schema: { body: savePreferencesBody, response: { 200: preferences } } },
      (request) =>
        saveLanguage(
          db,
          request.user!.id,
          request.body.language,
          request.body.only_if_unset,
          utcToday(now()),
        ),
    );
  };
}
