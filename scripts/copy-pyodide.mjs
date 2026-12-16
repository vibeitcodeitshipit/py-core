// Copies the Pyodide runtime (wasm + stdlib) from node_modules into public/pyodide
// so Python runs fully client-side with no CDN and no backend.
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'pyodide');
const dest = join(root, 'public', 'pyodide');

if (!existsSync(src)) {
  console.warn('[copy-pyodide] node_modules/pyodide not found, skipping.');
  process.exit(0);
}

mkdirSync(dest, { recursive: true });
const wanted = /\.(js|mjs|wasm|zip|json|tar)$/;
let count = 0;
for (const file of readdirSync(src)) {
  if (wanted.test(file) && !file.endsWith('.d.ts')) {
    cpSync(join(src, file), join(dest, file));
    count++;
  }
}
console.log(`[copy-pyodide] copied ${count} runtime files to public/pyodide`);
