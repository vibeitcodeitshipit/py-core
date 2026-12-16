// Export / import of the persisted save (`py-core-save`) as a JSON file.

import { useGameStore } from './useGameStore';

export const SAVE_KEY = 'py-core-save';
export const SAVE_FILE = 'py-core-save.json';

/** Downloads the current save as py-core-save.json. */
export function exportSave(): void {
  const raw = localStorage.getItem(SAVE_KEY);
  // The store writes on every change; fall back to the live state if nothing is stored yet.
  const payload = raw ?? JSON.stringify({ state: useGameStore.getState(), version: 1 });
  const pretty = JSON.stringify(JSON.parse(payload), null, 2);
  const url = URL.createObjectURL(new Blob([pretty], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = SAVE_FILE;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type ImportResult = { ok: true; isk: number; xp: number; missions: number } | { ok: false; reason: string };

/** Validates a save file's text, stores it, and reloads the game state from it. */
export async function importSave(text: string): Promise<ImportResult> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'That file is not valid JSON.' };
  }
  const state = (data as { state?: Record<string, unknown> } | null)?.state;
  const pilot = state?.pilot as { isk?: unknown; xp?: unknown } | undefined;
  if (!state || typeof state.ship !== 'object' || state.ship === null || typeof pilot?.isk !== 'number' || typeof pilot?.xp !== 'number') {
    return { ok: false, reason: 'That file is not a PY-CORE save (no ship or pilot data found).' };
  }
  const version = typeof (data as { version?: unknown }).version === 'number' ? (data as { version: number }).version : 1;

  localStorage.setItem(SAVE_KEY, JSON.stringify({ state, version }));
  await useGameStore.persist.rehydrate();
  useGameStore.setState({ lastResult: null, running: false });

  const missions = Array.isArray(state.completedMissions) ? state.completedMissions.length : 0;
  return { ok: true, isk: pilot.isk, xp: pilot.xp, missions };
}
