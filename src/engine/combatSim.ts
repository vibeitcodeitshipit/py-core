// Tick-based combat driven by two player-written Python subroutines, written as a pure event emitter:
//   allocate_power(reactor_output, ship_status) -> {"weapons": int, "shields": int, "helm": int}
//   select_action(ship_status, enemy_status)    -> "FIRE" | "BOOST_SHIELD" | "EVADE"
// Each tick: allocate_power runs, power is applied (charge, shield regen, evasion), select_action runs
// with the updated status, the action resolves, then the enemy acts. Python runs in the worker (2 s timeout).
// stepCombatTick returns { nextState, events, status }; the events (types/combat.ts) drive the log and the cutaway.

import { getEncounter } from '../data/encounters';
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
  ShipState,
} from '../types/game';
import type { CombatEvent, RoomId, TickResult } from '../types/combat';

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
// Order matters: the enemy's hit room is picked by index from the per-tick RNG.
const ROOMS: RoomId[] = ['reactor', 'shields', 'helm', 'weapons', 'hull'];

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

export interface Rng {
  next: () => number;
  int: (min: number, max: number) => number;
}
/** Builds the RNG stream for one tick of one fight. */
export type RngFactory = (seed: number, tick: number) => Rng;

/** Small deterministic RNG; each tick gets its own stream from the combat seed. */
export const tickRng: RngFactory = (seed, tick) => {
  let a = (seed ^ Math.imul(tick + 1, 0x9e3779b1)) >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)) };
};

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
export interface SanitizedPower {
  /** Allocation the ship runs (clamped to the reactor). */
  power: PowerAllocation;
  /** Allocation as read from the dict, before the reactor clamp. */
  requested: PowerAllocation;
  /** Systems that lost power to the clamp, in the order they were first trimmed. */
  trimmedFrom: Array<keyof PowerAllocation>;
  notes: string[];
  error?: string;
}

export function sanitizePower(raw: PyValue | undefined, reactor: number): SanitizedPower {
  if (raw === undefined || raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      power: { weapons: 0, shields: 0, helm: 0 },
      requested: { weapons: 0, shields: 0, helm: 0 },
      trimmedFrom: [],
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
  const requested = { ...power };
  const trimmedFrom: Array<keyof PowerAllocation> = [];
  const asked = power.weapons + power.shields + power.helm;
  if (asked > reactor) {
    // Trim one unit at a time from the largest system until it fits.
    while (power.weapons + power.shields + power.helm > reactor) {
      const k = (['weapons', 'shields', 'helm'] as const).reduce((a, b) => (power[b] > power[a] ? b : a));
      power[k] -= 1;
      if (!trimmedFrom.includes(k)) trimmedFrom.push(k);
    }
    notes.push(
      `Requested ${asked} power but the reactor makes ${reactor}. Trimmed ${trimmedFrom.join(', ')} to fit (W:${power.weapons} S:${power.shields} H:${power.helm}).`,
    );
  }
  return { power, requested, trimmedFrom, notes };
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

/** Splits a shot between shields and hull. Mutates the target and returns the split. */
function applyDamage(target: { shield: number; hull: number }, dmg: number): { absorbed: number; hullDamage: number } {
  const absorbed = Math.min(target.shield, dmg);
  target.shield -= absorbed;
  const hullDamage = Math.min(target.hull, dmg - absorbed);
  target.hull = Math.max(0, target.hull - (dmg - absorbed));
  return { absorbed, hullDamage };
}

/** Power phase: charge weapons, regenerate shields. Returns the state select_action will see. */
export function applyPower(s: CombatState, power: PowerAllocation): CombatState {
  const p = { ...s.player };
  p.charge = Math.min(100, p.charge + CHARGE_BASE + CHARGE_PER_WEAPON * power.weapons);
  p.shield = Math.min(p.maxShield, p.shield + SHIELD_REGEN_BASE + SHIELD_REGEN_PER_POWER * power.shields);
  return { ...s, player: p, power };
}

/** Rooms whose power allocation went up since the previous tick (the reactor lights up when total draw rises). */
export function newlyPowered(prev: PowerAllocation, next: PowerAllocation): RoomId[] {
  const rooms: RoomId[] = [];
  const total = (p: PowerAllocation) => p.weapons + p.shields + p.helm;
  if (total(next) > total(prev)) rooms.push('reactor');
  for (const k of ['shields', 'helm', 'weapons'] as const) if (next[k] > prev[k]) rooms.push(k);
  return rooms;
}

/** Deterministic room on the enemy hull for a player hit. Hashes seed+tick so it never shifts the combat RNG stream. */
function enemyHitRoom(seed: number, tick: number): RoomId {
  let h = (seed ^ Math.imul(tick + 7, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  // `^` gives a signed int32; `>>> 0` keeps the index non-negative.
  return ROOMS[((h ^ (h >>> 16)) >>> 0) % ROOMS.length];
}

/** Emits SHIELD_RIPPLE and/or HULL_DAMAGED for a shot that connected. */
function hitEvents(
  tick: number,
  target: 'player' | 'enemy',
  split: { absorbed: number; hullDamage: number },
  after: { shield: number; hull: number },
  room: RoomId | undefined,
): CombatEvent[] {
  const out: CombatEvent[] = [];
  if (split.absorbed > 0) out.push({ type: 'SHIELD_RIPPLE', tick, target, absorbed: split.absorbed, remainingShield: after.shield });
  if (split.hullDamage > 0) out.push({ type: 'HULL_DAMAGED', tick, target, amount: split.hullDamage, remainingHull: after.hull, room });
  return out;
}

/**
 * Action + enemy phase on an already-powered state. Pure: same inputs, seed and rng factory always give
 * the same state and the same events. Appends its events to `events` in resolution order.
 */
export function resolveTick(
  s: CombatState,
  enc: EncounterDef,
  action: CombatAction | 'HOLD',
  actionNote: string | undefined,
  rngFor: RngFactory,
  events: CombatEvent[],
): CombatState {
  const tick = s.tick + 1;
  const rng = rngFor(s.seed, tick);
  const player = { ...s.player };
  const enemy = { ...s.enemy };
  const power = s.power;
  let evasion = evasionFor(player, power.helm);

  // ── Player action ──
  if (action === 'FIRE') {
    if (player.charge >= 100) {
      player.charge = 0;
      if (rng.next() < enc.evasion) {
        events.push({ type: 'ACTION_EXECUTED', tick, actor: 'player', action: 'FIRE', dodged: true, charge: 0 });
      } else {
        const dmg = Math.round(shotDamage(player, power.weapons) * (0.85 + rng.next() * 0.3));
        const split = applyDamage(enemy, dmg);
        events.push({ type: 'ACTION_EXECUTED', tick, actor: 'player', action: 'FIRE', damage: dmg, charge: 0 });
        events.push(...hitEvents(tick, 'enemy', split, enemy, split.hullDamage > 0 ? enemyHitRoom(s.seed, tick) : undefined));
      }
    } else {
      events.push({
        type: 'ACTION_EXECUTED',
        tick,
        actor: 'player',
        action: 'FIRE',
        wasted: true,
        charge: player.charge,
        note: 'Tip: fire only when ship_status["weapon_charge"] >= 100. More weapons power charges faster.',
      });
    }
  } else if (action === 'BOOST_SHIELD') {
    const before = player.shield;
    player.shield = Math.min(player.maxShield, player.shield + BOOST_BASE + BOOST_PER_POWER * power.shields);
    events.push({ type: 'ACTION_EXECUTED', tick, actor: 'player', action: 'BOOST_SHIELD', shieldGain: player.shield - before });
  } else if (action === 'EVADE') {
    const before = evasion;
    evasion = Math.min(EVADE_ACTION_CAP, evasion + EVADE_ACTION_BONUS);
    events.push({
      type: 'ACTION_EXECUTED',
      tick,
      actor: 'player',
      action: 'EVADE',
      evasionGain: Math.round((evasion - before) * 100),
    });
  } else {
    events.push({ type: 'ACTION_EXECUTED', tick, actor: 'player', action: 'WAIT', note: actionNote });
  }
  // An invalid action note rides on the WAIT event; a valid action has none.

  // ── Enemy phase (only if it survived) ──
  if (enemy.hull > 0) {
    enemy.shield = Math.min(enemy.maxShield, enemy.shield + enc.shieldRegen);
    enemy.charge = Math.min(100, enemy.charge + enc.chargeRate);
    if (enemy.charge >= 100) {
      enemy.charge = 0;
      if (rng.next() > enc.accuracy) {
        events.push({ type: 'ACTION_EXECUTED', tick, actor: 'enemy', action: 'FIRE', missed: true, charge: 0 });
      } else if (rng.next() < evasion) {
        events.push({ type: 'ACTION_EXECUTED', tick, actor: 'enemy', action: 'FIRE', dodged: true, charge: 0 });
      } else {
        const dmg = rng.int(enc.damage[0], enc.damage[1]);
        const split = applyDamage(player, dmg);
        const room = split.hullDamage > 0 ? ROOMS[Math.floor(rng.next() * ROOMS.length)] : undefined;
        events.push({ type: 'ACTION_EXECUTED', tick, actor: 'enemy', action: 'FIRE', damage: dmg, charge: 0 });
        events.push(...hitEvents(tick, 'player', split, player, room));
      }
    } else {
      events.push({ type: 'ACTION_EXECUTED', tick, actor: 'enemy', action: 'WAIT', charge: enemy.charge });
    }
  }

  // ── Terminal conditions ──
  let status: CombatState['status'] = 'active';
  if (enemy.hull <= 0) {
    status = 'victory';
    events.push({ type: 'COMBAT_ENDED', tick, outcome: 'victory', iskReward: enc.reward.isk, xpReward: enc.reward.xp, reason: `${enc.name} destroyed.` });
  } else if (player.hull <= 1) {
    player.hull = 1;
    status = 'emergency_warp';
    const restoredHull = Math.ceil(player.maxHull / 2);
    events.push({ type: 'EMERGENCY_WARP', tick, restoredHull });
    events.push({ type: 'COMBAT_ENDED', tick, outcome: 'emergency_warp', reason: `Hull critical. Warped to station; hull patched to ${restoredHull}.` });
  }

  return { ...s, tick, player, enemy, status, codeError: null };
}

// ── Python bridge ──

/** What a runner call gives back: the function's return value, or a plain-English failure. */
export type RunnerOutcome = { ok: true; value: PyValue | undefined } | { ok: false; title: string; lines: string[] };

/** Runs the player's two subroutines. The real one uses the Pyodide worker; tests can pass a fake. */
export interface CombatRunner {
  allocatePower(reactorOutput: number, shipStatus: Record<string, PyValue>): Promise<RunnerOutcome>;
  selectAction(shipStatus: Record<string, PyValue>, enemyStatus: Record<string, PyValue>): Promise<RunnerOutcome>;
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

/** A CombatRunner backed by the Pyodide worker (2 s timeout per run). */
export function createPythonCombatRunner(code: string): CombatRunner {
  const call = async (fn: 'allocate_power' | 'select_action', args: PyValue[]): Promise<RunnerOutcome> => {
    const r = await runPython(code, [], [{ id: 'call', fn, args }]);
    if (!r.ok && r.error) {
      const ex = explainPythonError(r.error);
      return { ok: false, title: ex.title, lines: ex.lines };
    }
    const c = r.calls.call;
    const problem = callProblem(fn, c);
    if (problem) return { ok: false, title: `${fn} failed. Tick paused.`, lines: [problem] };
    return { ok: true, value: c.status === 'ok' ? c.result.value : undefined };
  };
  return {
    allocatePower: (reactor, status) => call('allocate_power', [reactor, status]),
    selectAction: (status, enemy) => call('select_action', [status, enemy]),
  };
}

/**
 * Runs one full tick and returns the next state plus every event in resolution order.
 * No React or DOM: Python goes through `runner`, randomness through `rng` (seeded per fight and tick).
 * On a code problem the tick does not advance: status is 'paused' and nextState carries `codeError`.
 */
export async function stepCombatTick(state: CombatState, runner: CombatRunner, rng: RngFactory = tickRng): Promise<TickResult> {
  const enc = getEncounter(state.encounterId);
  const tick = state.tick + 1;
  const events: CombatEvent[] = [{ type: 'TICK_STARTED', tick, seed: state.seed }];
  const pause = (title: string, lines: string[]): TickResult => {
    events.push({ type: 'COMBAT_ENDED', tick, outcome: 'error_paused', reason: title, details: lines });
    return { nextState: { ...state, codeError: { title, lines } }, events, status: 'paused' };
  };
  if (!enc) return pause('Unknown encounter. Tick paused.', [`No encounter with id "${state.encounterId}".`]);

  // 1) allocate_power
  const r1 = await runner.allocatePower(state.player.reactor, shipStatus(state, evasionFor(state.player, state.power.helm)));
  if (!r1.ok) return pause(r1.title, r1.lines);
  const alloc = sanitizePower(r1.value, state.player.reactor);
  if (alloc.error) return pause('allocate_power returned the wrong shape. Tick paused.', [alloc.error]);

  // 2) power phase, then select_action sees the updated ship
  const powered = applyPower(state, alloc.power);
  const evasion = evasionFor(powered.player, alloc.power.helm);
  const r2 = await runner.selectAction(shipStatus(powered, evasion), enemyStatus(powered, enc));
  if (!r2.ok) return pause(r2.title, r2.lines);
  const { action, note } = parseAction(r2.value);

  events.push({
    type: 'POWER_ALLOCATED',
    tick,
    requested: alloc.requested,
    applied: alloc.power,
    ...(alloc.trimmedFrom.length ? { trimmedFrom: alloc.trimmedFrom } : {}),
    ...(alloc.notes.length ? { note: alloc.notes.join(' ') } : {}),
  });
  events.push({
    type: 'SYSTEMS_CHARGED',
    tick,
    weaponCharge: powered.player.charge,
    shield: powered.player.shield,
    evasion: Math.round(evasion * 100),
    newlyPoweredRooms: newlyPowered(state.power, alloc.power),
  });

  const nextState = resolveTick(powered, enc, action, note, rng, events);
  return { nextState, events, status: nextState.status === 'active' ? 'running' : 'ended' };
}

/** Quick check used by "Apply code": both functions exist and return sensible values. */
export async function testCombatCode(code: string, s: CombatState, enc: EncounterDef): Promise<{ ok: boolean; lines: string[] }> {
  // Same order as a real tick: allocate_power, apply that power, then select_action sees the powered ship.
  const r1 = await runPython(code, [], [{ id: 'power', fn: 'allocate_power', args: [s.player.reactor, shipStatus(s, evasionFor(s.player, s.power.helm))] }]);
  if (!r1.ok && r1.error) {
    const ex = explainPythonError(r1.error);
    return { ok: false, lines: [ex.title, ...ex.lines] };
  }
  const lines: string[] = [];
  let ok = true;
  let powered = s;
  const p1 = callProblem('allocate_power', r1.calls.power);
  if (p1) {
    ok = false;
    lines.push(`✗ ${p1}`);
  } else if (r1.calls.power.status === 'ok') {
    const { power, notes, error } = sanitizePower(r1.calls.power.result.value, s.player.reactor);
    if (error) {
      ok = false;
      lines.push(`✗ ${error}`);
    } else {
      powered = applyPower(s, power);
      lines.push(`✓ allocate_power -> W:${power.weapons} S:${power.shields} H:${power.helm}`, ...notes.map((n) => `  ${n}`));
    }
  }
  const r2 = await runPython(code, [], [
    { id: 'action', fn: 'select_action', args: [shipStatus(powered, evasionFor(powered.player, powered.power.helm)), enemyStatus(powered, enc)] },
  ]);
  if (!r2.ok && r2.error) {
    const ex = explainPythonError(r2.error);
    return { ok: false, lines: [...lines, ex.title, ...ex.lines] };
  }
  const p2 = callProblem('select_action', r2.calls.action);
  if (p2) {
    ok = false;
    lines.push(`✗ ${p2}`);
  } else if (r2.calls.action.status === 'ok') {
    const { action, note } = parseAction(r2.calls.action.result.value);
    if (note) {
      ok = false;
      lines.push(`✗ ${note}`);
    } else lines.push(`✓ select_action -> ${action}`);
  }
  return { ok, lines };
}
