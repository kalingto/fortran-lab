// Loads the preset catalog (presets/presets.json) and the Fortran source files.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PRESETS_DIR = fileURLToPath(new URL('../../presets/', import.meta.url));

const ID = /^[a-z0-9-]+$/;
const FILE = /^[a-z0-9-]+\.(f|f90)$/;

/**
 * @param {string} [dir]
 * @returns {Promise<{id:string, title:string, description:string, form:'free'|'fixed', plot:object, source:string}[]>}
 */
export async function loadPresets(dir = DEFAULT_PRESETS_DIR) {
  const catalog = JSON.parse(await readFile(path.join(dir, 'presets.json'), 'utf8'));
  if (!Array.isArray(catalog)) throw new Error('presets.json must be an array');

  const seen = new Set();
  return Promise.all(catalog.map(async (entry) => {
    const { id, file, form, title, description, plot } = entry;
    if (!ID.test(id ?? '') || seen.has(id)) throw new Error(`invalid or duplicate preset id: ${id}`);
    if (!FILE.test(file ?? '')) throw new Error(`invalid preset file name: ${file}`);
    if (form !== 'free' && form !== 'fixed') throw new Error(`invalid form for ${id}: ${form}`);
    seen.add(id);
    const source = await readFile(path.join(dir, file), 'utf8');
    return { id, title, description, form, plot, source };
  }));
}
