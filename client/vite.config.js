import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiPort = process.env.API_PORT ?? '3001';

// Pyodide's own files (WebAssembly Python + standard library) are served from /assets/pyodide/.
// Package wheels such as NumPy are loaded from the Pyodide CDN at run time (see pyodideWorker.js).
// Following https://pyodide.org/en/stable/usage/working-with-bundlers.html#vite
const pyodideDir = dirname(fileURLToPath(import.meta.resolve('pyodide')));
// Only what loadPyodide() fetches at run time
const PYODIDE_FILES = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']
  .map((f) => join(pyodideDir, f).replace(/\\/g, '/'));

export default defineConfig({
  plugins: [
    react(),
    viteStaticCopy({
      targets: [{ src: PYODIDE_FILES, dest: 'assets/pyodide', rename: { stripBase: true } }],
    }),
  ],
  optimizeDeps: { exclude: ['pyodide'] },
  worker: { format: 'es' },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': `http://127.0.0.1:${apiPort}` },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: { '/api': `http://127.0.0.1:${apiPort}` },
  },
  build: { chunkSizeWarningLimit: 4000 }, // Monaco is large by nature
});
