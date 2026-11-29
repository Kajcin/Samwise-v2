/// <reference types="vitest/config" />
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  // Absolute URLs (/logo.svg) are files in public/, served as they are.
  plugins: [vue({ template: { transformAssetUrls: { includeAbsolute: false } } })],
  server: {
    port: 5173,
    // The API runs on its own port in development; in production a reverse proxy serves both.
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
  css: {
    preprocessorOptions: {
      scss: {
        // Bootstrap 5.3 still uses Sass @import and global functions; hide those warnings.
        quietDeps: true,
        silenceDeprecations: ['import', 'global-builtin', 'color-functions', 'if-function'],
      },
    },
  },
  test: {
    environment: 'jsdom',
  },
});
