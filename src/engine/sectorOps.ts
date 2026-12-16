// Sector Ops: repeatable non-combat runs.
//   Mining run  (15 capacitor): the player's refine_ore(yield_list) refines a 3-node asteroid sweep.
//   Salvage scan (10 capacitor): scan a derelict for scrap; cleaner and faster with HUD+.

import { formatPy } from './missionValidator';
import { explainPythonError, runPython } from './pythonRunner';
import type { CallResult, ShipState } from '../types/game';

export const MINING_COST = 15;
export const SALVAGE_COST = 10;
export const STATION_FEE = 50;
export const MINING_DURATION_MS = 3600;

export const OPS_STARTER_CODE = `def refine_ore(yield_list):
    # Refine one asteroid's chunks. Chunks under 20 are slag, so skip them.
    refined = 0
    for chunk in yield_list:
        if chunk >= 20:
            refined += chunk
    return refined
`;

/** Same as the starter refine_ore, used when the player hasn't defined one. */
export function defaultRefine(yields: number[]): number {
  return yields.filter((c) => c >= 20).reduce((a, b) => a + b, 0);
}

const randInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));

export function generateBelt(): number[][] {
  return [0, 1, 2].map(() => Array.from({ length: randInt(4, 5) }, () => randInt(5, 60)));
}

/** 150–350 ISK: half the bonus from weapons (DPS 25 = full), half from HUD+. */
export function miningIsk(ship: ShipState): number {
  const factor = Math.min(1, 0.5 * Math.min(1, ship.dps / 25) + (ship.hudEnhanced ? 0.5 : 0));
  return 150 + Math.round(200 * factor);
}

export interface MiningResult {
  ok: boolean;
  nodes: number[][];
  refined: number[];
  total: number;
  isk: number;
  usedDefault: boolean;
  notes: string[];
  error?: { title: string; lines: string[] };
}

function callProblem(r: CallResult | undefined): string | null {
  if (!r || r.status === 'missing') return null; // handled as "use default"
  if (r.status === 'not_callable') return `refine_ore is a ${r.type}, not a function. Define it with def.`;
  if (r.status === 'error') {
    const ex = explainPythonError(r.error);
    return `refine_ore crashed${r.error.line ? ` on line ${r.error.line}` : ''}. ${ex.lines.filter((l) => !l.startsWith('>')).join(' ')}`;
  }
  return null;
}

/** Runs refine_ore on each node in the Python worker. Never spends anything; the caller does. */
export async function planMiningRun(code: string, ship: ShipState): Promise<MiningResult> {
  const nodes = generateBelt();
  const isk = miningIsk(ship);
  const base: MiningResult = { ok: false, nodes, refined: [], total: 0, isk, usedDefault: false, notes: [] };

  const r = await runPython(
    code,
    [],
    nodes.map((n, i) => ({ id: `n${i}`, fn: 'refine_ore', args: [n] })),
  );
  if (!r.ok && r.error) {
    const ex = explainPythonError(r.error);
    return { ...base, error: { title: `Mining run aborted: ${ex.title}`, lines: [...ex.lines, 'No capacitor was spent.'] } };
  }

  const notes: string[] = [];
  const refined: number[] = [];
  let usedDefault = false;
  for (let i = 0; i < nodes.length; i++) {
    const call = r.calls[`n${i}`];
    if (!call || call.status === 'missing') {
      usedDefault = true;
      refined.push(defaultRefine(nodes[i]));
      continue;
    }
    const problem = callProblem(call);
    if (problem)
      return { ...base, error: { title: 'Mining run aborted: refine_ore failed.', lines: [problem, 'No capacitor was spent.'] } };
    const v = call.status === 'ok' ? call.result : null;
    if (!v || v.type !== 'int' || typeof v.value !== 'number') {
      return {
        ...base,
        error: {
          title: 'Mining run aborted: refine_ore must return a whole number.',
          lines: [`It returned ${v?.repr ?? 'nothing'} for ${formatPy(nodes[i])}.`, 'No capacitor was spent.'],
        },
      };
    }
    const raw = nodes[i].reduce((a, b) => a + b, 0);
    let value = v.value;
    if (value < 0) {
      notes.push(`Node ${i + 1}: refine_ore returned ${value}; ore can't be negative, so it counted as 0.`);
      value = 0;
    }
    if (value > raw) {
      notes.push(`Node ${i + 1}: refine_ore returned ${value} but only ${raw} ore was mined. Capped at ${raw}.`);
      value = raw;
    }
    refined.push(value);
  }
  if (usedDefault) notes.push('refine_ore is not defined, so the default refinery was used.');
  return { ok: true, nodes, refined, total: refined.reduce((a, b) => a + b, 0), isk, usedDefault, notes };
}

export interface SalvageResult {
  isk: number;
  xp: number;
  duration: number;
  find: string;
}

const FINDS = [
  'scorched armor plates',
  'a cracked sensor cluster',
  'spare capacitor cells',
  'a sealed ammo crate',
  'drone wreckage',
  'salvageable wiring',
];

/** 120–250 ISK + small XP. HUD+ scans faster and recovers more. */
export function rollSalvage(ship: ShipState): SalvageResult {
  const clean = ship.hudEnhanced;
  return {
    isk: clean ? randInt(180, 250) : randInt(120, 190),
    xp: clean ? randInt(20, 30) : randInt(10, 20),
    duration: clean ? 1800 : 3200,
    find: FINDS[randInt(0, FINDS.length - 1)],
  };
}

export const SAMPLE_NODE = [12, 45, 8, 30, 52];

/** Dry-runs refine_ore on a sample node so the player can check it before spending capacitor. */
export async function testRefine(code: string): Promise<{ ok: boolean; lines: string[] }> {
  const r = await runPython(code, [], [{ id: 'sample', fn: 'refine_ore', args: [SAMPLE_NODE] }]);
  if (!r.ok && r.error) {
    const ex = explainPythonError(r.error);
    return { ok: false, lines: [ex.title, ...ex.lines] };
  }
  const call = r.calls.sample;
  if (!call || call.status === 'missing') {
    return {
      ok: true,
      lines: [`refine_ore is not defined. Runs will use the default refinery (${defaultRefine(SAMPLE_NODE)} from the sample).`],
    };
  }
  const problem = callProblem(call);
  if (problem) return { ok: false, lines: [problem] };
  const v = call.status === 'ok' ? call.result : null;
  if (!v || v.type !== 'int')
    return {
      ok: false,
      lines: [`refine_ore(${formatPy(SAMPLE_NODE)}) returned ${v?.repr ?? 'nothing'}. It must return a whole number (int).`],
    };
  const expected = defaultRefine(SAMPLE_NODE);
  const lines = [`refine_ore(${formatPy(SAMPLE_NODE)}) → ${v.repr}`];
  if (r.stdout.trim()) lines.push(`printed: ${r.stdout.trim().split('\n').slice(-3).join(' | ')}`);
  lines.push(
    v.value === expected
      ? 'Matches the standard refinery. Ready to mine.'
      : `The standard refinery would give ${expected}. Yours still works; results are capped at the raw ore.`,
  );
  return { ok: true, lines };
}
