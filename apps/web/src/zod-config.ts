// The production CSP allows no eval (deploy/Caddyfile). Without this, Zod tries it once while
// the shared schemas are built (and falls back), which the browser reports as a security
// error. Imported first in main.ts, so it runs before any schema is created.
import { z } from 'zod';

z.config({ jitless: true });
