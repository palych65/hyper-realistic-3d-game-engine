import { readdirSync } from 'node:fs';
import { defineConfig } from 'vite';

/** The starter game is index.html; every page in examples/ is built as well. */
const examples = readdirSync('examples').filter((name) => name.endsWith('.html'));

export default defineConfig({
  // relative addresses: the build also works in a folder of a web server
  base: './',
  server: { port: 5230 },
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: ['index.html', ...examples.map((name) => `examples/${name}`)] },
  },
});
