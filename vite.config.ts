import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

export default defineConfig({
  base: './',
  define: {
    global: 'globalThis',
  },
  plugins: [
    react(),
    nodePolyfills({
      include: ['buffer', 'process', 'events', 'stream', 'util', 'crypto', 'path', 'os', 'assert', 'string_decoder'],
      globals: {
        Buffer: true,
        global: true,
        process: true,
      },
      protocolImports: true,
    }),
  ],
  optimizeDeps: {
    include: ['telegram', 'buffer'],
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    commonjsOptions: {
      transformMixedEsModules: true,
    },
  },
});
