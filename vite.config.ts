import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Pyodide is loaded from /public/pyodide at runtime; keep Vite from pre-bundling it.
  optimizeDeps: { exclude: ['pyodide'] },
  // The Python worker is an ES module worker (it dynamically imports Pyodide).
  worker: { format: 'es' },
});
