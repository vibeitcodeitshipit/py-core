// Tick-based combat driven by two player-written Python subroutines:
//   allocate_power(reactor_output, ship_status) -> {"weapons": int, "shields": int, "helm": int}
//   select_action(ship_status, enemy_status)    -> "FIRE" | "BOOST_SHIELD" | "EVADE"
// Each tick: allocate_power runs, power is applied (charge, shield regen, evasion), select_action runs
// with the updated status, the action resolves, then the enemy acts. Python runs in the worker (2 s timeout).

import { ENDGAME_UPGRADE_ID } from '../data/upgrades';
import { formatPy } from './missionValidator';
import { explainPythonError, runPython } from './pythonRunner';
import type {
  CallResult,
  CombatAction,
  CombatState,
  EncounterDef,
  PlayerCombatStats,
  PowerAllocation,
  PyValue,
  ShipRoom,
  ShipState,
  TickReport,
} from '../types/game';

export const COMBAT_STARTER_CODE = `def allocate_power(reactor_output, ship_status):
    # Split reactor power between systems. The total can't exceed reactor_output.
    weapons = reactor_output // 2
    shields = reactor_output // 4
    helm = reactor_output - weapons - shields
    return {"weapons": weapons, "shields": shields, "helm": helm}


def select_action(ship_status, enemy_status):
    # Return "FIRE", "BOOST_SHIELD" or "EVADE"
    if ship_status["weapon_charge"] >= 100:
        return "FIRE"
    if ship_status["shield"] < ship_status["max_shield"] // 3:
        return "BOOST_SHIELD"
    return "EVADE"
`;

export const ACTIONS: CombatAction[] = ['FIRE', 'BOOST_SHIELD', 'EVADE'];
const ROOMS: ShipRoom[] = ['reactor', 'shields', 'helm', 'weapons', 'cargo'];

// ── Tuning ──
const CHARGE_BASE = 20;
const CHARGE_PER_WEAPON = 15;
const SHIELD_REGEN_BASE = 0;
const SHIELD_REGEN_PER_POWER = 2;
const BOOST_BASE = 6;
const BOOST_PER_POWER = 3;
const EVASION_BASE = 0.03;
const EVASION_PER_HELM = 0.06;
const EVASION_CAP = 0.5;
const EVADE_ACTION_BONUS = 0.2;
const EVADE_ACTION_CAP = 0.7;

/** Small deterministic RNG; each tick gets its own stream from the combat seed. */
function tickRng(seed: number, tick: number) {
  let a = (seed ^ Math.imul(tick + 1, 0x9e3779b1)) >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)) };
}

/** Combat stats derived from the ship and its fitted modules. */
export function playerStatsFromShip(ship: ShipState, owned: string[]): PlayerCombatStats {
  const reactor =
    3 + (ship.reactorPower >= 100 ? 3 : 0) + (owned.includes('capacitor-booster-1') ? 2 : 0) + (owned.includes(ENDGAME_UPGRADE_ID) ? 4 : 0);
  const maxShield = (ship.shieldsOnline ? 30 : 10) + (owned.includes(ENDGAME_UPGRADE_ID) ? 20 : 0);
  return {
    hull: Math.max(1, ship.hull),
    maxHull: ship.maxHull,
    shield: maxShield,
    maxShield,
    charge: 0,
    reactor,
    dps: ship.dps,
    navOnline: ship.navOnline,
  };
}

export function createCombat(enc: EncounterDef, ship: ShipState, owned: string[]): CombatState {
  return {
    encounterId: enc.id,
    status: 'ready',
    tick: 0,
    seed: Math.floor(Math.random() * 2 ** 31),
    player: playerStatsFromShip(ship, owned),
    enemy: { hull: enc.maxHull, maxHull: enc.maxHull, shield: enc.maxShield, maxShield: enc.maxShield, charge: 0 },
    power: { weapons: 0, shields: 0, helm: 0 },
    reports: [],
    codeError: null,
  };
}

export const evasionFor = (p: PlayerCombatStats, helm: number) =>
  Math.min(EVASION_CAP, EVASION_BASE + EVASION_PER_HELM * helm * (p.navOnline ? 1 : 0.5));

export const shotDamage = (p: PlayerCombatStats, weapons: number) => 10 + Math.round(p.dps * 0.6) + 3 * weapons;

/** The dict passed to the player's functions as ship_status. */
export function shipStatus(s: CombatState, evasion: number): Record<string, PyValue> {
  return {
    hull: s.player.hull,
    max_hull: s.player.maxHull,
    shield: s.player.shield,
    max_shield: s.player.maxShield,
    weapon_charge: s.player.charge,
    reactor_output: s.player.reactor,
    evasion: Math.round(evasion * 100),
    tick: s.tick + 1,
  };
}

/** The dict passed to select_action as enemy_status. */
export function enemyStatus(s: CombatState, enc: EncounterDef): Record<string, PyValue> {
  return {
    name: enc.name,
    hull: s.enemy.hull,
    max_hull: s.enemy.maxHull,
    shield: s.enemy.shield,
    max_shield: s.enemy.maxShield,
    weapon_charge: s.enemy.charge,
  };
}

/** Turns allocate_power's return value into a safe allocation (clamped to the reactor). */
export function sanitizePower(raw: PyValue | undefined, reactor: number): { power: PowerAllocation; notes: string[]; error?: string } {
  if (raw === undefined || raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      power: { weapons: 0, shields: 0, helm: 0 },
      notes: [],
      error: `allocate_power returned ${raw === undefined ? 'something that is not a dict' : formatPy(raw)}. It must return a dict like {"weapons": 2, "shields": 2, "helm": 1}.`,
    };
  }
  const notes: string[] = [];
  const read = (key: keyof PowerAllocation): number => {
    const v = (raw as Record<string, PyValue>)[key];
    if (v === undefined) {
      notes.push(`allocate_power gave no "${key}" key, so ${key} got 0.`);
      return 0;
    }
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      notes.push(`"${key}" was ${formatPy(v)}, not a number, so ${key} got 0.`);
      return 0;
    }
    if (!Number.isInteger(v)) notes.push(`"${key}" was ${v}; power comes in whole units, so it was rounded down.`);
    return Math.max(0, Math.floor(v));
  };
  const power = { weapons: read('weapons'), shields: read('shields'), helm: read('helm') };
  const asked = power.weapons + power.shields + power.helm;
  if (asked > reactor) {
    // Trim one unit at a time from the largest system until it fits.
    while (power.weapons + power.shields + power.helm > reactor) {
      const k = (['weapons', 'shields', 'helm'] as const).reduce((a, b) => (power[b] > power[a] ? b : a));
      power[k] -= 1;
    }
    notes.push(`Requested ${asked} power but the reactor makes ${reactor}. Trimmed to fit.`);
  }
  return { power, notes };
}

export function parseAction(raw: PyValue | undefined): { action: CombatAction | 'HOLD'; note?: string } {
  if (typeof raw === 'string' && (ACTIONS as string[]).includes(raw)) return { action: raw as CombatAction };
  if (typeof raw === 'string' && (ACTIONS as string[]).includes(raw.toUpperCase().trim())) {
    return { action: 'HOLD', note: `select_action returned ${formatPy(raw)}. Actions must match exactly in capitals: "${raw.toUpperCase().trim()}". The ship held position.` };
  }
  return {
    action: 'HOLD',
    note: `select_action returned ${raw === undefined ? 'nothing' : formatPy(raw)}. It must return "FIRE", "BOOST_SHIELD" or "EVADE". The ship held position.`,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Applies damage to shields first, then hull. */
function applyDamage(target: { shield: number; hull: number }, dmg: number): 'shield' | 'hull' {
  const absorbed = Math.min(target.shield, dmg);
  target.shield -= absorbed;
  target.hull = Math.max(0, target.hull - (dmg - absorbed));
  return dmg - absorbed > 0 ? 'hull' : 'shield';
}

/** Power phase: charge weapons, regenerate shields. Returns the state select_action will see. */
export function applyPower(s: CombatState, power: PowerAllocation): CombatState {
  const p = { ...s.player };
  p.charge = Math.min(100, p.charge + CHARGE_BASE + CHARGE_PER_WEAPON * power.weapons);
  p.shield = Math.min(p.maxShield, p.shield + SHIELD_REGEN_BASE + SHIELD_REGEN_PER_POWER * power.shields);
  return { ...s, player: p, power };
}

/** Action + enemy phase. Pure: same inputs and seed always give the same result. */
export function resolveTick(s: CombatState, enc: EncounterDef, action: CombatAction | 'HOLD', notes: string[]): CombatState {
  const tick = s.tick + 1;
  const rng = tickRng(s.seed, tick);
  const player = { ...s.player };
  const enemy = { ...s.enemy };
  const power = s.power;
  let evasion = evasionFor(player, power.helm);

  const report: TickReport = {
    tick,
    power,
    action,
    summary: '',
    notes: [...notes],
    playerShot: null,
    enemyShot: null,
    shieldBoost: 0,
    evading: false,
  };
  const parts: string[] = [`Tick ${pad(tick)}: Power [W:${power.weapons} S:${power.shields} H:${power.helm}]`];

  // Player action
  if (action === 'FIRE') {
    if (player.charge >= 100) {
      player.charge = 0;
      if (rng.next() < enc.evasion) {
        report.playerShot = { result: 'miss', damage: 0 };
        parts.push(`Action: FIRE -> ${enc.name} dodged the shot`);
      } else {
        const dmg = Math.round(shotDamage(player, power.weapons) * (0.85 + rng.next() * 0.3));
        const where = applyDamage(enemy, dmg);
        report.playerShot = { result: where, damage: dmg };
        parts.push(`Action: FIRE -> Hit enemy ${where === 'hull' ? 'hull' : 'shields'} for ${dmg} dmg`);
      }
    } else {
      parts.push(`Action: FIRE -> Weapons only ${player.charge}% charged, shot wasted`);
      report.notes.push('Tip: fire only when ship_status["weapon_charge"] >= 100. More weapons power charges faster.');
    }
  } else if (action === 'BOOST_SHIELD') {
    const before = player.shield;
    player.shield = Math.min(player.maxShield, player.shield + BOOST_BASE + BOOST_PER_POWER * power.shields);
    report.shieldBoost = player.shield - before;
    parts.push(`Action: BOOST_SHIELD -> +${report.shieldBoost} shield (${player.shield}/${player.maxShield})`);
  } else if (action === 'EVADE') {
    evasion = Math.min(EVADE_ACTION_CAP, evasion + EVADE_ACTION_BONUS);
    report.evading = true;
    parts.push(`Action: EVADE -> ${Math.round(evasion * 100)}% dodge chance`);
  } else {
    parts.push('Action: HOLD');
  }

  // Enemy phase (only if it survived)
  if (enemy.hull > 0) {
    enemy.shield = Math.min(enemy.maxShield, enemy.shield + enc.shieldRegen);
    enemy.charge = Math.min(100, enemy.charge + enc.chargeRate);
    if (enemy.charge >= 100) {
      enemy.charge = 0;
      if (rng.next() > enc.accuracy) {
        report.enemyShot = { result: 'miss', damage: 0, room: null };
        parts.push('Enemy fired -> Missed');
      } else if (rng.next() < evasion) {
        report.enemyShot = { result: 'evaded', damage: 0, room: null };
        parts.push('Enemy fired -> Evaded!');
      } else {
        const dmg = rng.int(enc.damage[0], enc.damage[1]);
        const where = applyDamage(player, dmg);
        const room = where === 'hull' ? ROOMS[Math.floor(rng.next() * ROOMS.length)] : null;
        report.enemyShot = { result: where, damage: dmg, room };
        parts.push(where === 'hull' ? `Enemy fired -> ${dmg} dmg, hull hit (${room})` : `Enemy fired -> Shields absorbed ${dmg}`);
      }
    } else {
      parts.push(`Enemy charging (${enemy.charge}%)`);
    }
  }

  let status: CombatState['status'] = 'active';
  if (enemy.hull <= 0) {
    status = 'victory';
    parts.push(`${enc.name} destroyed!`);
  } else if (player.hull <= 1) {
    player.hull = 1;
    status = 'retreat';
    parts.push('Hull critical -> Emergency warp to station!');
  }

  report.summary = parts.join(' | ');
  return { ...s, tick, player, enemy, status, reports: [...s.reports, report].slice(-200), codeError: null };
}

/** Describes a failed function call in plain English. */
function callProblem(fn: string, r: CallResult | undefined): string | null {
  if (!r || r.status === 'missing') return `${fn} isn't defined. Keep both functions in the editor, spelled exactly.`;
  if (r.status === 'not_callable') return `${fn} is a ${r.type}, not a function. Define it with def.`;
  if (r.status === 'error') {
    const ex = explainPythonError(r.error);
    return `${fn} crashed${r.error.line ? ` on line ${r.error.line}` : ''}. ${ex.lines.filter((l) => !l.startsWith('>')).join(' ')}`;
  }
  return null;
}

/**
 * Runs one full tick through the Python worker. On a code problem the tick does not advance:
 * the returned state carries `codeError` so the player can fix it and step again.
 */
export async function runCombatTick(s: CombatState, enc: EncounterDef, code: string): Promise<CombatState> {
  const fail = (title: string, lines: string[]): CombatState => ({ ...s, codeError: { title, lines } });

  // 1) allocate_power
  const statusBefore = shipStatus(s, evasionFor(s.player, s.power.helm));
  const r1 = await runPython(code, [], [{ id: 'power', fn: 'allocate_power', args: [s.player.reactor, statusBefore] }]);
  if (!r1.ok && r1.error) {
    const ex = explainPythonError(r1.error);
    return fail(ex.title, ex.lines);
  }
  const powerCall = r1.calls.power;
  const p1 = callProblem('allocate_power', powerCall);
  if (p1) return fail('allocate_power failed. Tick paused.', [p1]);
  const { power, notes, error } = sanitizePower(powerCall.status === 'ok' ? powerCall.result.value : undefined, s.player.reactor);
  if (error) return fail('allocate_power returned the wrong shape. Tick paused.', [error]);

  // 2) power phase, then select_action sees the updated ship
  const powered = applyPower(s, power);
  const r2 = await runPython(code, [], [
    { id: 'action', fn: 'select_action', args: [shipStatus(powered, evasionFor(powered.player, power.helm)), enemyStatus(powered, enc)] },
  ]);
  if (!r2.ok && r2.error) {
    const ex = explainPythonError(r2.error);
    return fail(ex.title, ex.lines);
  }
  const actionCall = r2.calls.action;
  const p2 = callProblem('select_action', actionCall);
  if (p2) return fail('select_action failed. Tick paused.', [p2]);
  const { action, note } = parseAction(actionCall.status === 'ok' ? actionCall.result.value : undefined);

  return resolveTick(powered, enc, action, note ? [...notes, note] : notes);
}

/** Quick check used by "Apply code": both functions exist and return sensible values. */
export async function testCombatCode(code: string, s: CombatState, enc: EncounterDef): Promise<{ ok: boolean; lines: string[] }> {
  const ev = evasionFor(s.player, s.power.helm);
  const r = await runPython(code, [], [
    { id: 'power', fn: 'allocate_power', args: [s.player.reactor, shipStatus(s, ev)] },
    { id: 'action', fn: 'select_action', args: [shipStatus(s, ev), enemyStatus(s, enc)] },
  ]);
  if (!r.ok && r.error) {
    const ex = explainPythonError(r.error);
    return { ok: false, lines: [ex.title, ...ex.lines] };
  }
  const lines: string[] = [];
  let ok = true;
  const p1 = callProblem('allocate_power', r.calls.power);
  if (p1) {
    ok = false;
    lines.push(`✗ ${p1}`);
  } else if (r.calls.power.status === 'ok') {
    const { power, notes, error } = sanitizePower(r.calls.power.result.value, s.player.reactor);
    if (error) {
      ok = false;
      lines.push(`✗ ${error}`);
    } else lines.push(`✓ allocate_power -> W:${power.weapons} S:${power.shields} H:${power.helm}`, ...notes.map((n) => `  ${n}`));
  }
  const p2 = callProblem('select_action', r.calls.action);
  if (p2) {
    ok = false;
    lines.push(`✗ ${p2}`);
  } else if (r.calls.action.status === 'ok') {
    const { action, note } = parseAction(r.calls.action.result.value);
    if (note) {
      ok = false;
      lines.push(`✗ ${note}`);
    } else lines.push(`✓ select_action -> ${action}`);
  }
  return { ok, lines };
}
