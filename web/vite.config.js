import {defineConfig} from 'vite';
import {resolve} from 'node:path';
// Relative addresses: the same build works behind FastAPI (versioned path) and on any static host.
export default defineConfig({
  base: './',
  build: {
    outDir: '../app/dist', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1300,
    // Files that every page already has are not listed again for each part that loads later. Only the map engine has others.
    modulePreload: {resolveDependencies: (file, deps, {hostType}) => hostType === 'html' || file.includes('engine') ? deps : deps.filter(d => d.endsWith('.css'))},
    rollupOptions: {input: {index: resolve(import.meta.dirname, 'index.html'), volunteer: resolve(import.meta.dirname, 'volunteer.html'), poster: resolve(import.meta.dirname, 'poster.html'), inspect: resolve(import.meta.dirname, 'inspect.html')}}
  },
  worker: {format: 'es'},
  server: {proxy: {'/api': 'http://localhost:8000', '/case': 'http://localhost:8000'}}
});
