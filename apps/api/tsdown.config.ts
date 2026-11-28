import { defineConfig } from 'tsdown';

// Bundles the server and the shared workspace package into dist/; npm dependencies stay external.
export default defineConfig({
  entry: { server: 'src/server.ts', migrate: 'src/db/migrate-cli.ts' },
  platform: 'node',
  format: 'esm',
  deps: { alwaysBundle: [/^@samwise\//] },
});
