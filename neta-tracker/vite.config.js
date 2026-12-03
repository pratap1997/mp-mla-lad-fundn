import { defineConfig } from 'vite'

export default defineConfig({
  root: '.',
  base: '/mp-mla-lad-fundn/',   // GitHub Pages path
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    // dist/ lives inside the project root, so a production build run while the
    // dev server is up otherwise triggers an endless HMR full-reload storm.
    watch: { ignored: ['**/dist/**'] },
  }
})
