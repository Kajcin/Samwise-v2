import { buildApp } from './app.js';
import { createGoogleSignIn } from './auth/google.js';
import { loadConfig } from './config.js';
import { createDb } from './db/index.js';
import { scheduleNightly } from './jobs/nightly.js';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
const google =
  config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
    ? createGoogleSignIn({
        clientId: config.GOOGLE_CLIENT_ID,
        clientSecret: config.GOOGLE_CLIENT_SECRET,
        redirectUri: config.GOOGLE_REDIRECT_URI,
      })
    : null;

const app = buildApp(
  { db, config, google },
  {
    logger: config.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : true,
    // Behind the production reverse proxy, so the client's address comes from X-Forwarded-For.
    trustProxy: config.NODE_ENV === 'production',
  },
);

if (!google) app.log.warn('GOOGLE_CLIENT_ID/SECRET not set: Google sign-in is off');
if (config.PASSWORD_LOGIN) app.log.warn('Password login is on (local development only)');

await app.listen({ host: config.HOST, port: config.PORT });

// Task top-up and session cleanup: now (the machine may have been off overnight), then
// daily at 03:00 UTC.
const stopNightly = scheduleNightly(db, app.log);

const shutdown = async () => {
  stopNightly();
  await app.close();
  await db.destroy();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
