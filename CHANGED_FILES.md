# PY-CORE Event-driven Combat: new and changed files

Paste each file at its path (C:\tools\py-core\...). New this round: `src/types/combat.ts`. Changed: the other six below. Everything else is unchanged. `npm run build` passes with zero errors, and the `py-core-save` format is unchanged (still version 1; the combat log and cutaway effects are never saved).

What changed: `stepCombatTick` in `combatSim.ts` now returns `{ nextState, events, status }` with typed `CombatEvent`s in resolution order. The store logs every event (`combatLogEvents`) and queues the visual ones (`cutawayEffects`) with Auto-Tick pacing (player phase 0–600 ms, enemy phase 650–1250 ms). The Combat Log (EventLogPanel in combat mode) and the cutaway read those events directly. Combat rules and RNG results are identical to before.

## `src/types/combat.ts`

```ts
// Typed combat events. combatSim emits these in resolution order every tick; the store logs them
// and queues the visual ones for the cutaway, so no consumer has to guess what happened from state diffs.

import type { CombatState } from './game';

/** Rooms on the player's ship (and the matching zones on an enemy hull). */
export type RoomId = 'reactor' | 'shields' | 'helm' | 'weapons' | 'hull';

export interface PowerAllocation {
  weapons: number;
  shields: number;
  helm: number;
}

export type Combatant = 'player' | 'enemy';
export type CombatActionName = 'FIRE' | 'BOOST_SHIELD' | 'EVADE' | 'WAIT';
export type CombatOutcome = 'victory' | 'retreat' | 'emergency_warp' | 'error_paused';

export type CombatEvent =
  | { type: 'TICK_STARTED'; tick: number; seed: number }
  | {
      type: 'POWER_ALLOCATED';
      tick: number;
      /** What allocate_power asked for (after reading the dict, before the reactor clamp). */
      requested: PowerAllocation;
      /** What the ship actually runs this tick. */
      applied: PowerAllocation;
      /** Systems that lost power to fit the reactor, largest first. */
      trimmedFrom?: Array<keyof PowerAllocation>;
      /** Plain-English notes: power trimmed, missing keys, non-numbers, rounding. */
      note?: string;
    }
  | {
      type: 'SYSTEMS_CHARGED';
      tick: number;
      /** Player weapon charge after the power phase, 0–100. */
      weaponCharge: number;
      /** Player shield after regen. */
      shield: number;
      /** Base dodge chance this tick, in percent (EVADE adds to it). */
      evasion: number;
      /** Rooms whose power went up compared with the previous tick. */
      newlyPoweredRooms: RoomId[];
    }
  | {
      type: 'ACTION_EXECUTED';
      tick: number;
      actor: Combatant;
      action: CombatActionName;
      shieldGain?: number;
      /** Extra dodge chance from EVADE, in percent. */
      evasionGain?: number;
      /** The target dodged the shot (enemy evasion, or the player's helm/EVADE). */
      dodged?: boolean;
      /** Enemy only: the shot simply missed (accuracy roll), before evasion. */
      missed?: boolean;
      /** FIRE with less than 100% charge: nothing was fired. */
      wasted?: boolean;
      /** Total damage of a shot that connected (shields + hull). */
      damage?: number;
      /** Weapon charge at the end of the action (enemy WAIT shows its charge-up). */
      charge?: number;
      /** Plain-English note (e.g. an invalid return value from select_action). */
      note?: string;
    }
  | { type: 'SHIELD_RIPPLE'; tick: number; target: Combatant; absorbed: number; remainingShield: number }
  | { type: 'HULL_DAMAGED'; tick: number; target: Combatant; amount: number; remainingHull: number; room?: RoomId }
  | { type: 'EMERGENCY_WARP'; tick: number; restoredHull: number }
  | {
      type: 'COMBAT_ENDED';
      tick: number;
      outcome: CombatOutcome;
      iskReward?: number;
      xpReward?: number;
      reason?: string;
      /** Extra lines for error_paused (the plain-English error breakdown). */
      details?: string[];
    };

export type CombatEventType = CombatEvent['type'];

export interface TickResult {
  nextState: CombatState;
  events: CombatEvent[];
  status: 'running' | 'paused' | 'ended';
}

/** A one-shot visual queued for the cutaway. `createdAt` is a performance.now() time and may be in the future (paced). */
export interface CutawayEffect {
  id: string;
  tick: number;
  event: CombatEvent;
  createdAt: number;
}

/** Event types the cutaway animates. */
export const VISUAL_EVENT_TYPES: ReadonlySet<CombatEventType> = new Set<CombatEventType>([
  'POWER_ALLOCATED',
  'SYSTEMS_CHARGED',
  'ACTION_EXECUTED',
  'SHIELD_RIPPLE',
  'HULL_DAMAGED',
  'EMERGENCY_WARP',
  'COMBAT_ENDED',
]);

/**
 * Cutaway pacing (ms after the tick's start). The player phase plays in 0–600 ms and the enemy phase in
 * 650–1250 ms, so both fit inside one 1.5 s Auto-Tick without overlapping.
 */
export const EFFECT_TIMING = {
  /** Power pips and newly powered rooms light up. */
  power: 0,
  /** Player action: muzzle flash, bolt leaves, shield boost, EVADE drift. */
  playerAction: 100,
  /** How long a bolt takes to cross the gap. */
  boltTravel: 450,
  /** Enemy action: its bolt leaves. */
  enemyAction: 650,
  /** Warp / explosion / end banner. */
  end: 1250,
  /** Small gap between chained Auto-Tick sequences. */
  chainGap: 150,
  /** Effects older than this are dropped from the queue. */
  keepFor: 4000,
} as const;

/** When an event plays, relative to the start of its tick's sequence. */
export function effectOffset(e: CombatEvent): number {
  switch (e.type) {
    case 'POWER_ALLOCATED':
    case 'SYSTEMS_CHARGED':
      return EFFECT_TIMING.power;
    case 'ACTION_EXECUTED':
      return e.actor === 'player' ? EFFECT_TIMING.playerAction : EFFECT_TIMING.enemyAction;
    case 'SHIELD_RIPPLE':
    case 'HULL_DAMAGED':
      // Impacts land when the bolt arrives: on the enemy in the player phase, on the player in the enemy phase.
      return (e.target === 'enemy' ? EFFECT_TIMING.playerAction : EFFECT_TIMING.enemyAction) + EFFECT_TIMING.boltTravel;
    case 'COMBAT_ENDED':
      // A kill ends the tick before the enemy phase, so the explosion follows the killing bolt.
      return e.outcome === 'victory' ? EFFECT_TIMING.enemyAction : EFFECT_TIMING.end;
    case 'EMERGENCY_WARP':
      return EFFECT_TIMING.end;
    default:
      return 0;
  }
}
```

## `src/types/game.ts`

```ts
import type { PowerAllocation, RoomId } from './combat';

// Core game types for NEW EDEN // PY-CORE

export interface ShipState {
  name: string;
  className: string;
  hull: number;
  maxHull: number;
  capacitor: number;
  maxCapacitor: number;
  reactorPower: number;
  navOnline: boolean;
  shieldsOnline: boolean;
  hudEnhanced: boolean;
  /** Last threat level logged by Mission 02 (null until then). */
  threatLevel: number | null;
  /** Whether evasive thrusters are armed (Mission 02). */
  evasiveManeuvers: boolean;
  /** Ore units in the hold (Mission 03). */
  oreHold: number;
  /** Cargo manifest (Mission 04). */
  cargo: Record<string, number>;
  /** Weapon damage per second (0 = unarmed). */
  dps: number;
  /** Player-written functions installed by Missions 05+. */
  subroutines: string[];
}

export interface PilotState {
  isk: number;
  xp: number;
}

export type LogKind = 'success' | 'error' | 'warn' | 'info' | 'system' | 'output';

export interface LogEntry {
  id: string;
  ts: number;
  kind: LogKind;
  title: string;
  lines?: string[];
}

/** Python types a check can require. Names match Python's type(x).__name__. */
export type PyTypeName = 'str' | 'int' | 'float' | 'bool' | 'list' | 'dict';

/** A JSON-compatible value read back from Python. */
export type PyValue = string | number | boolean | null | PyValue[] | { [key: string]: PyValue };

/** Values read back from the player's Python namespace after a run. */
export interface ProbedVariable {
  type: string;
  repr: string;
  /** Present for scalars and for JSON-compatible lists/dicts. */
  value?: PyValue;
}

export type ProbedVars = Record<string, ProbedVariable>;

export type CheckRule =
  | { kind: 'nonEmpty' }
  | { kind: 'equals'; value: PyValue }
  | { kind: 'range'; min: number; max: number }
  /** Expected value depends on other variables. Returns null when it can't be computed yet. */
  | {
      kind: 'computed';
      expected: (vars: ProbedVars) => PyValue | null;
      /** Plain-English rule, e.g. "True when threat_level is 5 or more". */
      describe: string;
      /** Shown when `expected` returns null. */
      blockedMessage: string;
    };

export interface VariableCheck {
  /** Python variable name the player must define. Also the check's id. */
  variable: string;
  expectedType: PyTypeName;
  rule: CheckRule;
  /** Objective text shown in the briefing. Text in `backticks` renders as code. */
  objective: string;
  /** A one-line example of correct code, shown when the check fails. */
  example: string;
}

/** A check on the shape of the code itself (e.g. "uses a for loop"). */
export interface SourceCheck {
  id: string;
  /** Tested against the code with comments removed. */
  pattern: RegExp;
  objective: string;
  failMessage: string;
  passMessage: string;
  example: string;
}

/** A call to a player-defined function, run after their code. */
export interface FunctionCall {
  id: string;
  fn: string;
  args: PyValue[];
}

export type CallResult =
  | { status: 'ok'; result: ProbedVariable }
  | { status: 'missing' }
  | { status: 'not_callable'; type: string }
  | { status: 'error'; error: PythonErrorInfo };

/** Calls a player-defined function with test arguments and checks the return value. */
export interface FunctionCheck {
  id: string;
  fn: string;
  args: PyValue[];
  expected: PyValue;
  /** Parameter names, used in "define it like this" help. */
  params: string[];
  /** Optional objective text. Defaults to "`fn(args)` returns `expected`". */
  objective?: string;
}

export interface MissionReward {
  isk: number;
  xp: number;
}

export interface Mission {
  id: string;
  code: string;
  title: string;
  /** Python concept taught, shown in the switcher. */
  concept: string;
  /** AURA's briefing, one short paragraph per entry. */
  briefing: string[];
  checks: VariableCheck[];
  sourceChecks?: SourceCheck[];
  functionChecks?: FunctionCheck[];
  /** Extra variables to read back (e.g. inputs that a computed check depends on). */
  probes?: string[];
  /** Step 1 of help: a small push in the right direction. */
  nudge: string;
  /** Step 2 of help: the fuller explanation with an example. */
  hint: string;
  starterCode: string;
  reward: MissionReward;
  /** Ship changes applied on a successful run (every run, not only the first). */
  applyEffects: (ship: ShipState, vars: ProbedVars) => Partial<ShipState>;
  successMessage: string;
  /** Extra success lines, built from the ship after effects apply. */
  successDetails: (ship: ShipState) => string[];
}

export interface UpgradeEffects {
  navOnline?: boolean;
  hudEnhanced?: boolean;
  shieldsOnline?: boolean;
  /** Raises max hull. Applied before hullRepair. */
  maxHullBoost?: number;
  hullRepair?: number;
  /** Raises max capacitor. Applied before capacitorBoost/capacitorRefill. */
  maxCapacitorBoost?: number;
  capacitorBoost?: number;
  /** Fills the capacitor to its (new) maximum. */
  capacitorRefill?: boolean;
  dpsBoost?: number;
  /** Sets max hull to at least this value. Applied before repairs. */
  setMaxHull?: number;
  /** Sets max capacitor to at least this value. */
  setMaxCapacitor?: number;
  /** Repairs hull to its (new) maximum. */
  fullRepair?: boolean;
}

export interface Upgrade {
  id: string;
  name: string;
  slot: 'Navigation' | 'Defense' | 'Core' | 'Weapons';
  price: number;
  description: string;
  effectsSummary: string[];
  effects: UpgradeEffects;
  /** Upgrade ids that must be installed first. */
  requires?: string[];
}

export interface CheckResult {
  /** Variable name or source-check id. */
  id: string;
  passed: boolean;
  /** Plain-English explanation, written for the player. */
  message: string;
  /** Example fix, shown on failure. */
  fix?: string;
}

export interface PythonErrorInfo {
  type: string;
  message: string;
  line: number | null;
  text: string | null;
}

export interface PythonRunResult {
  ok: boolean;
  stdout: string;
  error: PythonErrorInfo | null;
  vars: ProbedVars;
  /** Results of function checks, keyed by FunctionCall id. */
  calls: Record<string, CallResult>;
}

export interface ValidationResult {
  missionId: string;
  passed: boolean;
  /** Set when Python itself failed (syntax/runtime/timeout). Checks are skipped then. */
  pythonError: PythonErrorInfo | null;
  checks: CheckResult[];
}

export type PurchaseResult =
  | { ok: true }
  | { ok: false; reason: 'owned' | 'insufficient_isk' | 'locked' | 'unknown' };

export type PythonStatus = 'idle' | 'loading' | 'ready' | 'failed';

// ───────────────────────── Tactical combat ─────────────────────────

export type CombatAction = 'FIRE' | 'BOOST_SHIELD' | 'EVADE';
/** Rooms on the ship. Kept as an alias of RoomId from types/combat. */
export type ShipRoom = RoomId;
export type { PowerAllocation };

export interface EncounterDef {
  id: string;
  tier: number;
  name: string;
  shipClass: string;
  blurb: string;
  maxHull: number;
  maxShield: number;
  /** Shield points regained per tick. */
  shieldRegen: number;
  /** Weapon charge gained per tick (fires at 100). */
  chargeRate: number;
  damage: [number, number];
  /** Chance to hit before the player's evasion is applied. */
  accuracy: number;
  /** Chance the enemy dodges the player's shot. */
  evasion: number;
  reward: MissionReward;
}

export interface CombatantState {
  hull: number;
  maxHull: number;
  shield: number;
  maxShield: number;
  /** Weapon charge, 0–100. Fires at 100. */
  charge: number;
}

export interface PlayerCombatStats extends CombatantState {
  reactor: number;
  /** Bonus damage from fitted weapons (ship.dps). */
  dps: number;
  navOnline: boolean;
}

export type CombatStatus = 'ready' | 'active' | 'victory' | 'emergency_warp';

export interface CombatState {
  encounterId: string;
  status: CombatStatus;
  tick: number;
  seed: number;
  player: PlayerCombatStats;
  enemy: CombatantState;
  /** Power the ship ran on the last resolved tick (all 0 before the first tick). */
  power: PowerAllocation;
  /** Set when the player's code failed on the last attempted tick (tick did not advance). */
  codeError: { title: string; lines: string[] } | null;
}

export interface CombatRecord {
  wins: number;
  retreats: number;
  /** Encounter ids beaten at least once. */
  beaten: string[];
}

// ───────────────────────── Sector Ops ─────────────────────────

export type OpsKind = 'mining' | 'salvage';

/** A run in progress, used to drive the cutaway animation. `start` is performance.now() time. */
export interface OpsAnimation {
  kind: OpsKind;
  start: number;
  duration: number;
  /** Clean scan (HUD+) for salvage. */
  clean: boolean;
}

export interface OpsRecord {
  miningRuns: number;
  salvageRuns: number;
  iskEarned: number;
}
```

## `src/engine/combatSim.ts`

```ts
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
```

## `src/store/useGameStore.ts`

```ts
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { getMission, MISSION_01 } from '../data/missions';
import { DRILL_ID, DRILL_REWARD, newDrill, today, yesterday, type DrillState } from '../data/drills';
import { getUpgrade, missingRequirements } from '../data/upgrades';
import { getEncounter } from '../data/encounters';
import { COMBAT_STARTER_CODE, createCombat } from '../engine/combatSim';
import { OPS_STARTER_CODE, STATION_FEE } from '../engine/sectorOps';
import { effectOffset, EFFECT_TIMING, VISUAL_EVENT_TYPES, type CombatEvent, type CutawayEffect, type TickResult } from '../types/combat';
import type {
  CombatRecord,
  CombatState,
  OpsRecord,
  LogEntry,
  LogKind,
  PilotState,
  ProbedVars,
  PurchaseResult,
  ShipState,
  ValidationResult,
} from '../types/game';

export const INITIAL_SHIP: ShipState = {
  name: 'IMS Rustbucket',
  className: 'Frigate',
  hull: 45,
  maxHull: 100,
  capacitor: 20,
  maxCapacitor: 100,
  reactorPower: 0,
  navOnline: false,
  shieldsOnline: false,
  hudEnhanced: false,
  threatLevel: null,
  evasiveManeuvers: false,
  oreHold: 0,
  cargo: {},
  dps: 0,
  subroutines: [],
};

export const INITIAL_PILOT: PilotState = { isk: 100, xp: 0 };

const MAX_LOG = 150;
/** Combat log entries kept for the current fight. */
const MAX_COMBAT_EVENTS = 2000;

/** Auto-Tick paces effects after the previous sequence; Step Tick plays them right away. */
export type TickMode = 'auto' | 'step';

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export type LeftTab = 'mission' | 'shipyard';
export type MainView = 'bridge' | 'ops' | 'combat';

/** Credits charged per hull point when docking for repairs. */
export const REPAIR_ISK_PER_POINT = 1;

interface PersistedState {
  ship: ShipState;
  pilot: PilotState;
  completedMissions: string[];
  ownedUpgrades: string[];
  log: LogEntry[];
  drafts: Record<string, string>;
  activeMissionId: string;
  leftTab: LeftTab;
  /** Current Quick Drill, if one was generated. */
  drill: DrillState | null;
  /** Story mission to return to when leaving a drill. */
  returnMissionId: string;
  drillsCleared: number;
  /** Consecutive days with at least one cleared drill. */
  streakDays: number;
  /** Local day (YYYY-MM-DD) of the last cleared drill. */
  lastDrillDay: string | null;
  view: MainView;
  /** Combat subroutines being edited. */
  combatDraft: string;
  /** Combat subroutines the ship is actually running (set by "Apply code"). */
  combatCode: string;
  combatRecord: CombatRecord;
  /** Player's Sector Ops helpers (refine_ore). */
  opsCode: string;
  opsRecord: OpsRecord;
}

interface GameState extends PersistedState {
  /** Bumped on every successful mission run so the UI can flash. */
  successPulse: number;
  /** Bumped on every upgrade install so the HUD can celebrate. */
  upgradePulse: number;
  /** Result of the latest run (not saved), used to tick objectives live. */
  lastResult: ValidationResult | null;
  running: boolean;
  /** Live fight (not saved: a reload ends it without penalty). */
  combat: CombatState | null;
  /** True once the current fight's outcome has been paid out / written back. */
  combatSettled: boolean;
  /** Every event of the current fight, in order (not saved). */
  combatLogEvents: CombatEvent[];
  /** Encounter the combat log belongs to, kept after the fight closes so the log keeps the enemy's name. */
  combatLogEncounterId: string | null;
  /** One-shot cutaway animations waiting to play or playing (not saved). */
  cutawayEffects: CutawayEffect[];

  setView: (view: MainView) => void;
  setCombatDraft: (code: string) => void;
  applyCombatCode: () => void;
  resetCombatCode: () => void;
  startCombat: (encounterId: string) => void;
  setCombat: (state: CombatState) => void;
  /** Takes one stepCombatTick result: stores the next state, logs the events, queues the visual ones. */
  applyTickResult: (result: TickResult, mode: TickMode) => void;
  /** Drops queued and playing cutaway effects (Pause, Break off, fight reset). */
  clearCutawayEffects: () => void;
  /** Pays rewards or performs the emergency warp. Safe to call more than once. */
  settleCombat: () => void;
  leaveCombat: () => void;
  /** Docks and repairs hull for ISK. Returns points repaired. */
  repairHull: () => number;
  setOpsCode: (code: string) => void;
  /** Deducts capacitor if there is enough. Returns false otherwise. */
  spendCapacitor: (amount: number) => boolean;
  grantOpsReward: (r: { kind: 'mining' | 'salvage'; isk: number; xp: number; ore: number }) => void;
  /** Tops off hull and capacitor. Costs STATION_FEE, or nothing if the pilot has less than that. Returns the fee paid. */
  stationService: () => number;

  setLastResult: (r: ValidationResult | null) => void;
  setRunning: (running: boolean) => void;
  setLeftTab: (tab: LeftTab) => void;
  setActiveMission: (missionId: string) => void;
  setDraft: (missionId: string, code: string) => void;
  resetDraft: (missionId: string) => void;
  addLog: (kind: LogKind, title: string, lines?: string[]) => void;
  clearLog: () => void;
  /** Applies mission effects. Rewards are paid only on the first clear. Returns true if rewards were paid. */
  completeMission: (missionId: string, vars: ProbedVars) => boolean;
  /** Generates a new Quick Drill and switches the console to it. */
  startDrill: () => void;
  /** Leaves the drill and returns to the last story mission. */
  exitDrill: () => void;
  /** Pays the drill reward once per drill and updates the streak. Returns true if rewards were paid. */
  completeDrill: () => boolean;
  purchaseUpgrade: (upgradeId: string) => PurchaseResult;
  resetGame: () => void;
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const bootLog = (): LogEntry[] => [
  {
    id: newId(),
    ts: Date.now(),
    kind: 'system',
    title: 'AURA online. Ship systems in cold standby.',
    lines: ['Mission 01 is loaded in the briefing panel.'],
  },
];

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export const useGameStore = create<GameState>()(
  persist(
    (set, get) => ({
      ship: INITIAL_SHIP,
      pilot: INITIAL_PILOT,
      completedMissions: [],
      ownedUpgrades: [],
      log: bootLog(),
      drafts: {},
      activeMissionId: MISSION_01.id,
      leftTab: 'mission',
      drill: null,
      returnMissionId: MISSION_01.id,
      drillsCleared: 0,
      streakDays: 0,
      lastDrillDay: null,
      view: 'bridge',
      combatDraft: COMBAT_STARTER_CODE,
      combatCode: COMBAT_STARTER_CODE,
      combatRecord: { wins: 0, retreats: 0, beaten: [] },
      opsCode: OPS_STARTER_CODE,
      opsRecord: { miningRuns: 0, salvageRuns: 0, iskEarned: 0 },
      successPulse: 0,
      upgradePulse: 0,
      lastResult: null,
      running: false,
      combat: null,
      combatSettled: false,
      combatLogEvents: [],
      combatLogEncounterId: null,
      cutawayEffects: [],

      setView: (view) => set({ view }),
      setCombatDraft: (combatDraft) => set({ combatDraft }),
      applyCombatCode: () => set((s) => ({ combatCode: s.combatDraft })),
      resetCombatCode: () => set({ combatDraft: COMBAT_STARTER_CODE, combatCode: COMBAT_STARTER_CODE }),

      startCombat: (encounterId) => {
        const enc = getEncounter(encounterId);
        if (!enc) return;
        const { ship, ownedUpgrades } = get();
        set({ combat: createCombat(enc, ship, ownedUpgrades), combatSettled: false, combatLogEvents: [], combatLogEncounterId: enc.id, cutawayEffects: [] });
      },

      setCombat: (combat) => set({ combat }),

      applyTickResult: (result, mode) =>
        set((s) => {
          const now = nowMs();
          const recent = s.cutawayEffects.filter((e) => e.createdAt > now - EFFECT_TIMING.keepFor);
          // Step: start now and drop anything still waiting. Auto: start after the last queued effect.
          const kept = mode === 'step' ? recent.filter((e) => e.createdAt <= now) : recent;
          const lastQueued = kept.reduce((m, e) => Math.max(m, e.createdAt), -Infinity);
          const base = mode === 'auto' ? Math.max(now, lastQueued + EFFECT_TIMING.chainGap) : now;
          const added: CutawayEffect[] = result.events
            .filter((e) => VISUAL_EVENT_TYPES.has(e.type))
            .map((event, i) => ({ id: `${newId()}-${i}`, tick: event.tick, event, createdAt: base + effectOffset(event) }));
          return {
            combat: result.nextState,
            combatLogEvents: [...s.combatLogEvents, ...result.events].slice(-MAX_COMBAT_EVENTS),
            cutawayEffects: [...kept, ...added],
          };
        }),

      clearCutawayEffects: () => set({ cutawayEffects: [] }),

      settleCombat: () => {
        const s = get();
        const c = s.combat;
        if (!c || s.combatSettled || (c.status !== 'victory' && c.status !== 'emergency_warp')) return;
        const enc = getEncounter(c.encounterId);
        if (!enc) return;
        if (c.status === 'victory') {
          set({
            combatSettled: true,
            ship: { ...s.ship, hull: Math.max(1, Math.min(s.ship.maxHull, c.player.hull)) },
            pilot: { isk: s.pilot.isk + enc.reward.isk, xp: s.pilot.xp + enc.reward.xp },
            combatRecord: {
              ...s.combatRecord,
              wins: s.combatRecord.wins + 1,
              beaten: s.combatRecord.beaten.includes(enc.id) ? s.combatRecord.beaten : [...s.combatRecord.beaten, enc.id],
            },
            successPulse: s.successPulse + 1,
          });
        } else {
          // Emergency warp: station crews patch the hull to half. Nothing else is lost.
          set({
            combatSettled: true,
            ship: { ...s.ship, hull: Math.ceil(s.ship.maxHull / 2) },
            combatRecord: { ...s.combatRecord, retreats: s.combatRecord.retreats + 1 },
          });
        }
      },

      leaveCombat: () => {
        // A finished fight that somehow wasn't paid out yet gets settled before it is cleared.
        const pre = get();
        if (pre.combat && !pre.combatSettled && (pre.combat.status === 'victory' || pre.combat.status === 'emergency_warp')) pre.settleCombat();
        set((s) => {
          const c = s.combat;
          // Breaking off mid-fight keeps the damage taken so far (but never below 1 hull).
          const keepDamage = c && !s.combatSettled && c.status === 'active';
          const breakingOff = c && !s.combatSettled && (c.status === 'active' || c.status === 'ready');
          if (!breakingOff) return { combat: null, combatSettled: false, cutawayEffects: [] };
          // Break off: clear pending effects, then log the retreat and play the warp-out.
          const event: CombatEvent = {
            type: 'COMBAT_ENDED',
            tick: c.tick,
            outcome: 'retreat',
            reason: keepDamage
              ? `Broke off. Hull ${Math.max(1, Math.min(s.ship.maxHull, c.player.hull))}/${s.ship.maxHull} kept.`
              : 'Broke off before the first tick.',
          };
          return {
            combat: null,
            combatSettled: false,
            ship: keepDamage ? { ...s.ship, hull: Math.max(1, Math.min(s.ship.maxHull, c.player.hull)) } : s.ship,
            combatLogEvents: [...s.combatLogEvents, event].slice(-MAX_COMBAT_EVENTS),
            cutawayEffects: [{ id: newId(), tick: c.tick, event, createdAt: nowMs() }],
          };
        });
      },

      setOpsCode: (opsCode) => set({ opsCode }),

      spendCapacitor: (amount) => {
        const { ship } = get();
        if (ship.capacitor < amount) return false;
        set({ ship: { ...ship, capacitor: ship.capacitor - amount } });
        return true;
      },

      grantOpsReward: ({ kind, isk, xp, ore }) =>
        set((s) => ({
          pilot: { isk: s.pilot.isk + isk, xp: s.pilot.xp + xp },
          ship: { ...s.ship, oreHold: s.ship.oreHold + ore },
          opsRecord: {
            miningRuns: s.opsRecord.miningRuns + (kind === 'mining' ? 1 : 0),
            salvageRuns: s.opsRecord.salvageRuns + (kind === 'salvage' ? 1 : 0),
            iskEarned: s.opsRecord.iskEarned + isk,
          },
          successPulse: s.successPulse + 1,
        })),

      stationService: () => {
        const { ship, pilot } = get();
        const fee = pilot.isk < STATION_FEE ? 0 : STATION_FEE;
        set({
          ship: { ...ship, hull: ship.maxHull, capacitor: ship.maxCapacitor },
          pilot: { ...pilot, isk: pilot.isk - fee },
        });
        return fee;
      },

      repairHull: () => {
        const { ship, pilot } = get();
        const missing = ship.maxHull - ship.hull;
        const affordable = Math.min(missing, Math.floor(pilot.isk / REPAIR_ISK_PER_POINT));
        if (affordable <= 0) return 0;
        set({
          ship: { ...ship, hull: ship.hull + affordable },
          pilot: { ...pilot, isk: pilot.isk - affordable * REPAIR_ISK_PER_POINT },
        });
        return affordable;
      },

      setLastResult: (lastResult) => set({ lastResult }),
      setRunning: (running) => set({ running }),
      setLeftTab: (leftTab) => set({ leftTab }),

      setActiveMission: (missionId) => {
        if (!getMission(missionId) || get().activeMissionId === missionId) return;
        set({ activeMissionId: missionId, returnMissionId: missionId, lastResult: null, leftTab: 'mission' });
      },

      startDrill: () =>
        set((s) => {
          const drafts = { ...s.drafts };
          delete drafts[DRILL_ID];
          return {
            drill: newDrill(s.drill),
            drafts,
            activeMissionId: DRILL_ID,
            returnMissionId: s.activeMissionId === DRILL_ID ? s.returnMissionId : s.activeMissionId,
            lastResult: null,
            leftTab: 'mission',
          };
        }),

      exitDrill: () =>
        set((s) => ({
          activeMissionId: getMission(s.returnMissionId) ? s.returnMissionId : MISSION_01.id,
          lastResult: null,
        })),

      completeDrill: () => {
        const s = get();
        if (!s.drill || s.drill.cleared) return false;
        const day = today();
        const streakDays = s.lastDrillDay === day ? s.streakDays : s.lastDrillDay === yesterday() ? s.streakDays + 1 : 1;
        set({
          drill: { ...s.drill, cleared: true },
          pilot: { isk: s.pilot.isk + DRILL_REWARD.isk, xp: s.pilot.xp + DRILL_REWARD.xp },
          drillsCleared: s.drillsCleared + 1,
          streakDays,
          lastDrillDay: day,
          successPulse: s.successPulse + 1,
        });
        return true;
      },

      setDraft: (missionId, code) => set((s) => ({ drafts: { ...s.drafts, [missionId]: code } })),

      resetDraft: (missionId) =>
        set((s) => {
          const drafts = { ...s.drafts };
          delete drafts[missionId];
          return { drafts };
        }),

      addLog: (kind, title, lines) =>
        set((s) => ({
          log: [...s.log, { id: newId(), ts: Date.now(), kind, title, lines }].slice(-MAX_LOG),
        })),

      clearLog: () => set({ log: [] }),

      completeMission: (missionId, vars) => {
        const mission = getMission(missionId);
        if (!mission) return false;
        const state = get();
        const firstClear = !state.completedMissions.includes(missionId);
        set({
          ship: { ...state.ship, ...mission.applyEffects(state.ship, vars) },
          pilot: firstClear
            ? { isk: state.pilot.isk + mission.reward.isk, xp: state.pilot.xp + mission.reward.xp }
            : state.pilot,
          completedMissions: firstClear ? [...state.completedMissions, missionId] : state.completedMissions,
          successPulse: state.successPulse + 1,
        });
        return firstClear;
      },

      purchaseUpgrade: (upgradeId) => {
        const upgrade = getUpgrade(upgradeId);
        if (!upgrade) return { ok: false, reason: 'unknown' };
        const { ship, pilot, ownedUpgrades, upgradePulse } = get();
        if (ownedUpgrades.includes(upgradeId)) return { ok: false, reason: 'owned' };
        if (missingRequirements(upgrade, ownedUpgrades).length) return { ok: false, reason: 'locked' };
        if (pilot.isk < upgrade.price) return { ok: false, reason: 'insufficient_isk' };

        const fx = upgrade.effects;
        // Raise maximums first so repairs and refills can use the new headroom.
        const maxHull = Math.max(ship.maxHull + (fx.maxHullBoost ?? 0), fx.setMaxHull ?? 0);
        const maxCapacitor = Math.max(ship.maxCapacitor + (fx.maxCapacitorBoost ?? 0), fx.setMaxCapacitor ?? 0);
        set({
          pilot: { ...pilot, isk: pilot.isk - upgrade.price },
          ownedUpgrades: [...ownedUpgrades, upgradeId],
          upgradePulse: upgradePulse + 1,
          ship: {
            ...ship,
            navOnline: fx.navOnline ?? ship.navOnline,
            hudEnhanced: fx.hudEnhanced ?? ship.hudEnhanced,
            shieldsOnline: fx.shieldsOnline ?? ship.shieldsOnline,
            maxHull,
            hull: fx.fullRepair ? maxHull : clamp(ship.hull + (fx.hullRepair ?? 0), 0, maxHull),
            maxCapacitor,
            capacitor: fx.capacitorRefill ? maxCapacitor : clamp(ship.capacitor + (fx.capacitorBoost ?? 0), 0, maxCapacitor),
            dps: ship.dps + (fx.dpsBoost ?? 0),
          },
        });
        return { ok: true };
      },

      resetGame: () =>
        set({
          ship: INITIAL_SHIP,
          pilot: INITIAL_PILOT,
          completedMissions: [],
          ownedUpgrades: [],
          log: bootLog(),
          drafts: {},
          activeMissionId: MISSION_01.id,
          leftTab: 'mission',
          drill: null,
          returnMissionId: MISSION_01.id,
          drillsCleared: 0,
          streakDays: 0,
          lastDrillDay: null,
          view: 'bridge',
          combatDraft: COMBAT_STARTER_CODE,
          combatCode: COMBAT_STARTER_CODE,
          combatRecord: { wins: 0, retreats: 0, beaten: [] },
          opsCode: OPS_STARTER_CODE,
          opsRecord: { miningRuns: 0, salvageRuns: 0, iskEarned: 0 },
          combat: null,
          combatSettled: false,
          combatLogEvents: [],
          combatLogEncounterId: null,
          cutawayEffects: [],
          successPulse: 0,
          upgradePulse: 0,
          lastResult: null,
        }),
    }),
    {
      name: 'py-core-save',
      // Kept at 1: saves from Milestone 1 load as-is. New fields are filled in by `merge`.
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s): PersistedState => ({
        ship: s.ship,
        pilot: s.pilot,
        completedMissions: s.completedMissions,
        ownedUpgrades: s.ownedUpgrades,
        log: s.log,
        drafts: s.drafts,
        activeMissionId: s.activeMissionId,
        leftTab: s.leftTab,
        drill: s.drill,
        returnMissionId: s.returnMissionId,
        drillsCleared: s.drillsCleared,
        streakDays: s.streakDays,
        lastDrillDay: s.lastDrillDay,
        view: s.view,
        combatDraft: s.combatDraft,
        combatCode: s.combatCode,
        combatRecord: s.combatRecord,
        opsCode: s.opsCode,
        opsRecord: s.opsRecord,
      }),
      // Deep-merge ship/pilot so older saves pick up fields added since they were written.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<PersistedState>;
        return {
          ...current,
          ...p,
          ship: { ...INITIAL_SHIP, ...(p.ship ?? {}) },
          pilot: { ...INITIAL_PILOT, ...(p.pilot ?? {}) },
          combatRecord: { ...current.combatRecord, ...(p.combatRecord ?? {}) },
          opsRecord: { ...current.opsRecord, ...(p.opsRecord ?? {}) },
          activeMissionId:
            p.activeMissionId && (getMission(p.activeMissionId) || (p.activeMissionId === DRILL_ID && p.drill))
              ? p.activeMissionId
              : current.activeMissionId,
        };
      },
    },
  ),
);
```

## `src/components/EventLogPanel.tsx`

```tsx
import { useEffect, useRef } from 'react';
import { getEncounter } from '../data/encounters';
import { useGameStore } from '../store/useGameStore';
import type { CombatEvent, PowerAllocation } from '../types/combat';
import type { LogKind } from '../types/game';

const KIND_STYLE: Record<LogKind, { tag: string; border: string; text: string }> = {
  success: { tag: 'OK', border: 'border-ok', text: 'text-ok' },
  error: { tag: 'ERR', border: 'border-alert', text: 'text-alert' },
  warn: { tag: 'WARN', border: 'border-warn', text: 'text-warn' },
  info: { tag: 'INFO', border: 'border-aura/60', text: 'text-aura' },
  system: { tag: 'SYS', border: 'border-slate-600', text: 'text-slate-400' },
  output: { tag: 'OUT', border: 'border-slate-500', text: 'text-slate-300' },
};

const time = (ts: number) =>
  new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export interface EventLogPanelProps {
  /** 'game' (default) shows the bridge log; 'combat' shows the current fight's typed combat events. */
  source?: 'game' | 'combat';
}

export default function EventLogPanel({ source = 'game' }: EventLogPanelProps) {
  return source === 'combat' ? <CombatLog /> : <GameLog />;
}

function GameLog() {
  const log = useGameStore((s) => s.log);
  const clearLog = useGameStore((s) => s.clearLog);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [log.length]);

  return (
    <div className="panel flex min-h-[240px] flex-1 flex-col lg:min-h-0">
      <div className="panel-header">
        <span className="panel-title">Event Log</span>
        {log.length > 0 && (
          <button onClick={clearLog} className="font-mono text-[10px] uppercase tracking-widest text-slate-500 hover:text-slate-300">
            Clear
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3" aria-live="polite">
        {log.length === 0 && <p className="font-mono text-xs text-slate-500">No events yet. Run your code to see results here.</p>}
        {log.map((e) => {
          const st = KIND_STYLE[e.kind];
          return (
            <div key={e.id} className={`animate-rise border-l-2 ${st.border} pl-2.5`}>
              <div className="flex items-baseline gap-2 font-mono text-[10px] text-slate-500">
                <span className="tabular-nums">{time(e.ts)}</span>
                <span className={`font-bold ${st.text}`}>{st.tag}</span>
              </div>
              <div className={`text-sm font-medium ${e.kind === 'system' ? 'text-slate-300' : st.text}`}>{e.title}</div>
              {e.lines?.map((l, i) => (
                <div
                  key={i}
                  className={`whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed ${
                    l.startsWith('>') ? 'text-slate-400' : l.startsWith('Fix:') ? 'text-aura' : 'text-slate-300'
                  }`}
                >
                  {l}
                </div>
              ))}
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
    </div>
  );
}

// ───────────────────────── Combat log ─────────────────────────

type Severity = 'divider' | 'muted' | 'info' | 'power' | 'trim' | 'shield' | 'hit' | 'damage' | 'dodge' | 'reward' | 'warp' | 'error';

const SEVERITY_TEXT: Record<Severity, string> = {
  divider: 'text-slate-500',
  muted: 'text-slate-400',
  info: 'text-slate-300',
  power: 'text-slate-300',
  trim: 'text-warn',
  shield: 'text-cyan-300',
  hit: 'text-orange-300',
  damage: 'text-alert',
  dodge: 'text-ok',
  reward: 'text-isk',
  warp: 'text-warn',
  error: 'text-alert',
};

interface Line {
  severity: Severity;
  text: string;
  /** Smaller follow-up lines (notes, error details). */
  sub?: { text: string; tone?: 'warn' | 'aura' | 'muted' }[];
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const pw = (p: PowerAllocation) => `W:${p.weapons} S:${p.shields} H:${p.helm}`;
const ROOM_NAME: Record<string, string> = { reactor: 'reactor', shields: 'shield room', helm: 'helm', weapons: 'weapon bay', hull: 'cargo/hull' };

/** Turns one combat event into a log line. */
export function describeCombatEvent(e: CombatEvent, enemyName: string): Line {
  switch (e.type) {
    case 'TICK_STARTED':
      return { severity: 'divider', text: `Tick ${pad2(e.tick)}` };
    case 'POWER_ALLOCATED': {
      const trimmed = Boolean(e.trimmedFrom?.length);
      return {
        severity: trimmed ? 'trim' : 'power',
        text: trimmed ? `Power [${pw(e.applied)}] (asked ${pw(e.requested)}, trimmed ${e.trimmedFrom!.join(', ')})` : `Power [${pw(e.applied)}]`,
        sub: e.note ? [{ text: e.note, tone: 'warn' }] : undefined,
      };
    }
    case 'SYSTEMS_CHARGED':
      return {
        severity: 'muted',
        text: `Charge ${e.weaponCharge}% · Shield ${e.shield} · Dodge ${e.evasion}%`,
        sub: e.newlyPoweredRooms.length ? [{ text: `Powered up: ${e.newlyPoweredRooms.map((r) => ROOM_NAME[r]).join(', ')}`, tone: 'aura' }] : undefined,
      };
    case 'ACTION_EXECUTED': {
      const note = e.note ? [{ text: e.note, tone: 'warn' as const }] : undefined;
      if (e.actor === 'player') {
        if (e.action === 'FIRE') {
          if (e.wasted) return { severity: 'trim', text: `FIRE → weapons only ${e.charge ?? 0}% charged, shot wasted`, sub: note };
          if (e.dodged) return { severity: 'muted', text: `FIRE → ${enemyName} dodged the shot` };
          return { severity: 'hit', text: `FIRE → hit for ${e.damage ?? 0} dmg` };
        }
        if (e.action === 'BOOST_SHIELD') return { severity: 'shield', text: `BOOST_SHIELD → +${e.shieldGain ?? 0} shield` };
        if (e.action === 'EVADE') return { severity: 'dodge', text: `EVADE → +${e.evasionGain ?? 0}% dodge chance this tick` };
        return { severity: 'trim', text: 'WAIT → the ship held position', sub: note };
      }
      if (e.action === 'WAIT') return { severity: 'muted', text: `${enemyName} charging (${e.charge ?? 0}%)` };
      if (e.missed) return { severity: 'muted', text: `${enemyName} fired → missed` };
      if (e.dodged) return { severity: 'dodge', text: `${enemyName} fired → you dodged!` };
      return { severity: 'damage', text: `${enemyName} fired → ${e.damage ?? 0} dmg incoming` };
    }
    case 'SHIELD_RIPPLE':
      return e.target === 'enemy'
        ? { severity: 'shield', text: `Enemy shields absorbed ${e.absorbed} (${e.remainingShield} left)` }
        : { severity: 'shield', text: `Your shields absorbed ${e.absorbed} (${e.remainingShield} left)` };
    case 'HULL_DAMAGED':
      return e.target === 'enemy'
        ? { severity: 'hit', text: `Enemy hull −${e.amount} (${e.remainingHull} left)${e.room ? ` · ${ROOM_NAME[e.room]}` : ''}` }
        : { severity: 'damage', text: `Hull −${e.amount} (${e.remainingHull} left)${e.room ? ` · ${ROOM_NAME[e.room]} hit` : ''}` };
    case 'EMERGENCY_WARP':
      return { severity: 'warp', text: `Hull critical → emergency warp. Station crews patch the hull to ${e.restoredHull}.` };
    case 'COMBAT_ENDED':
      switch (e.outcome) {
        case 'victory':
          return { severity: 'reward', text: `${enemyName} destroyed! +${e.iskReward ?? 0} ISK +${e.xpReward ?? 0} XP` };
        case 'emergency_warp':
          return { severity: 'warp', text: 'Fight over: emergency warp. Nothing else was lost.' };
        case 'retreat':
          return { severity: 'warp', text: e.reason ?? 'Broke off the fight.' };
        case 'error_paused':
          return {
            severity: 'error',
            text: `Python error · ${e.reason ?? 'Tick paused.'}`,
            sub: [
              ...(e.details ?? []).map((t) => ({ text: t, tone: t.startsWith('>') ? ('muted' as const) : undefined })),
              { text: 'Fix the code, press Apply, then Step again. The tick did not advance.', tone: 'aura' as const },
            ],
          };
      }
  }
}

const SUB_TONE = { warn: 'text-warn/90', aura: 'text-aura', muted: 'text-slate-500' } as const;

function CombatLog() {
  const events = useGameStore((s) => s.combatLogEvents);
  const combat = useGameStore((s) => s.combat);
  const logEncounterId = useGameStore((s) => s.combatLogEncounterId);
  const endRef = useRef<HTMLDivElement>(null);
  const enemyName = getEncounter(combat?.encounterId ?? logEncounterId ?? '')?.name ?? 'Enemy';
  const warp = [...events].reverse().find((e) => e.type === 'EMERGENCY_WARP');
  const ended = [...events].reverse().find((e) => e.type === 'COMBAT_ENDED' && e.outcome !== 'error_paused');

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [events.length]);

  return (
    <div className="panel flex min-h-[200px] flex-1 flex-col">
      <div className="panel-header">
        <span className="panel-title">Combat Log</span>
        {ended?.type === 'COMBAT_ENDED' && (
          <span className={`font-mono text-[11px] ${ended.outcome === 'victory' ? 'text-ok' : 'text-warn'}`}>
            {ended.outcome === 'victory'
              ? `Victory · +${ended.iskReward ?? 0} ISK +${ended.xpReward ?? 0} XP`
              : ended.outcome === 'emergency_warp'
                ? `Emergency warp · hull patched to ${warp?.type === 'EMERGENCY_WARP' ? warp.restoredHull : '50%'}`
                : 'Broke off'}
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-3 font-mono text-[12px]" aria-live="polite">
        {!combat && events.length === 0 && (
          <p className="text-slate-500">
            Pick an encounter and press Engage. Each tick runs allocate_power, then select_action, then the enemy acts. Step one tick at a time to
            see exactly what your code did.
          </p>
        )}
        {combat?.status === 'ready' && events.length === 0 && (
          <p className="text-slate-400">
            {enemyName} on scan. Press <span className="text-slate-200">Step Tick</span> or <span className="text-slate-200">Auto-Tick</span>.
          </p>
        )}
        {events.map((e, i) => {
          const line = describeCombatEvent(e, enemyName);
          if (line.severity === 'divider') {
            return (
              <div key={i} className="flex items-center gap-2 pt-1.5 text-[10px] uppercase tracking-widest text-slate-500" title={e.type === 'TICK_STARTED' ? `seed ${e.seed}` : undefined}>
                <span className="rounded bg-hull-700 px-1 text-slate-300">[T{pad2(e.tick)}]</span>
                <span className="h-px flex-1 bg-hull-600/70" />
              </div>
            );
          }
          return (
            <div key={i} className={`animate-rise ${line.severity === 'error' ? 'rounded border border-alert/40 bg-alert/10 p-2' : ''}`}>
              <div className="flex gap-2">
                <span className="shrink-0 tabular-nums text-[10px] leading-[18px] text-slate-600">[T{pad2(e.tick)}]</span>
                <span className={`${SEVERITY_TEXT[line.severity]} ${line.severity === 'error' || line.severity === 'reward' ? 'font-semibold' : ''}`}>
                  {line.text}
                </span>
              </div>
              {line.sub?.map((s, j) => (
                <div key={j} className={`whitespace-pre-wrap break-words pl-12 text-[11px] ${s.tone ? SUB_TONE[s.tone] : 'text-slate-300'}`}>
                  ↳ {s.text}
                </div>
              ))}
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
    </div>
  );
}
```

## `src/components/TacticalCombatPanel.tsx`

```tsx
// Tactical Combat: pick a pirate, then Step or Auto-Tick through a fight that runs your Python.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ENCOUNTERS, getEncounter } from '../data/encounters';
import { createCombat, createPythonCombatRunner, playerStatsFromShip, stepCombatTick, testCombatCode } from '../engine/combatSim';
import { playClick, playError, playSuccess } from '../engine/soundEffects';
import { REPAIR_ISK_PER_POINT, useGameStore, type TickMode } from '../store/useGameStore';
import EventLogPanel from './EventLogPanel';
import PyEditor from './PyEditor';
import ShipCutawayView from './ShipCutawayView';

const AUTO_TICK_MS = 1500;

export default function TacticalCombatPanel() {
  const ship = useGameStore((s) => s.ship);
  const owned = useGameStore((s) => s.ownedUpgrades);
  const isk = useGameStore((s) => s.pilot.isk);
  const combat = useGameStore((s) => s.combat);
  const record = useGameStore((s) => s.combatRecord);
  const draft = useGameStore((s) => s.combatDraft);
  const code = useGameStore((s) => s.combatCode);
  const cutawayEffects = useGameStore((s) => s.cutawayEffects);
  const {
    setCombatDraft,
    applyCombatCode,
    resetCombatCode,
    startCombat,
    setCombat,
    applyTickResult,
    clearCutawayEffects,
    settleCombat,
    leaveCombat,
    repairHull,
    addLog,
  } = useGameStore.getState();

  const [selected, setSelected] = useState(ENCOUNTERS[0].id);
  const [auto, setAuto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applyMsg, setApplyMsg] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const busyRef = useRef(false);
  const autoRef = useRef(auto);
  autoRef.current = auto;
  /** Bumped by Pause, so an Auto-Tick started before a Pause is dropped even if Auto was turned back on. */
  const autoRun = useRef(0);

  const encounter = getEncounter(combat?.encounterId ?? selected) ?? ENCOUNTERS[0];
  const fighting = Boolean(combat && (combat.status === 'ready' || combat.status === 'active'));
  const over = Boolean(combat && (combat.status === 'victory' || combat.status === 'emergency_warp'));
  const dirty = draft !== code;
  const idle = playerStatsFromShip(ship, owned);

  const step = useCallback(async (mode: TickMode) => {
    const s = useGameStore.getState();
    const c = s.combat;
    if (busyRef.current || !c || (c.status !== 'ready' && c.status !== 'active')) return;
    const enc = getEncounter(c.encounterId);
    if (!enc) return;
    busyRef.current = true;
    const run = autoRun.current;
    setBusy(true);
    try {
      const result = await stepCombatTick(c, createPythonCombatRunner(s.combatCode));
      // Ignore the result if the fight was abandoned (or Paused out of Auto) while Python was running.
      const live = useGameStore.getState();
      if (live.combat !== c) return;
      // Paused while this Auto-Tick's Python was running: drop the result so Pause really stops the fight.
      if (mode === 'auto' && (!autoRef.current || autoRun.current !== run)) return;
      applyTickResult(result, mode);
      const next = result.nextState;
      if (result.status === 'paused' && next.codeError) {
        setAuto(false);
        playError();
        addLog('error', `Combat paused: ${next.codeError.title}`, next.codeError.lines);
        return;
      }
      if (result.events.some((e) => e.type === 'ACTION_EXECUTED' && e.actor === 'player' && e.damage)) playClick();
      if (next.status === 'victory') {
        setAuto(false);
        settleCombat();
        playSuccess();
        addLog('success', `Victory over the ${enc.name} in ${next.tick} ticks.`, [
          `+${enc.reward.isk} ISK   +${enc.reward.xp} XP`,
          `Hull ${next.player.hull}/${next.player.maxHull} carried back to the ship.`,
        ]);
      } else if (next.status === 'emergency_warp') {
        setAuto(false);
        settleCombat();
        playError();
        addLog('warn', `Emergency warp! The ${enc.name} drove you off.`, [
          `Station crews patched the hull to ${Math.ceil(next.player.maxHull / 2)}/${next.player.maxHull}. Nothing else was lost.`,
          'Try more shield power, or fit upgrades in the Shipyard before the rematch.',
        ]);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [addLog, applyTickResult, settleCombat]);

  // Auto-Tick: one tick every 1.5 s while running.
  useEffect(() => {
    if (!auto) return;
    void step('auto');
    const id = window.setInterval(() => void step('auto'), AUTO_TICK_MS);
    return () => window.clearInterval(id);
  }, [auto, step]);

  const pause = () => {
    autoRef.current = false; // takes effect before the next render, for a tick still in flight
    autoRun.current += 1;
    setAuto(false);
    clearCutawayEffects();
  };

  // Stop auto-tick if the fight goes away (e.g. after a reset).
  useEffect(() => {
    if (!fighting) setAuto(false);
  }, [fighting]);

  const apply = async () => {
    // Also covers the Ctrl/Cmd+Enter shortcut, which bypasses the disabled button.
    if (auto || busyRef.current) return;
    busyRef.current = true;
    const enc = encounter;
    const preview = combat ?? createCombat(enc, ship, owned);
    setBusy(true);
    try {
      const res = await testCombatCode(draft, preview, enc);
      setApplyMsg(res);
      if (res.ok) {
        applyCombatCode();
        playSuccess();
        // Clearing a code error lets the next Step retry with the new code.
        const live = useGameStore.getState().combat;
        if (live?.codeError) setCombat({ ...live, codeError: null });
      } else playError();
    } catch (err) {
      setApplyMsg({ ok: false, lines: [String(err instanceof Error ? err.message : err)] });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const missingHull = ship.maxHull - ship.hull;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
      {/* Left: encounter, controls, code */}
      <section className="flex min-h-0 flex-col gap-3 lg:col-span-4">
        <div className="panel">
          <div className="panel-header">
            <span className="panel-title">Tactical Combat</span>
            <span className="font-mono text-[11px] text-slate-500">
              {record.wins}W · {record.retreats} warps
            </span>
          </div>
          <div className="space-y-2 p-3">
            {ENCOUNTERS.map((e) => {
              const active = (combat?.encounterId ?? selected) === e.id;
              const beaten = record.beaten.includes(e.id);
              return (
                <button
                  key={e.id}
                  disabled={fighting}
                  onClick={() => {
                    setSelected(e.id);
                    if (over) leaveCombat();
                  }}
                  className={`flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed ${
                    active ? 'border-alert/50 bg-alert/[0.06]' : 'border-hull-600 hover:border-slate-500'
                  } ${fighting && !active ? 'opacity-40' : ''}`}
                >
                  <span className="font-mono text-[10px] text-slate-500">T{e.tier}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-100">
                      {e.name} {beaten && <span className="text-ok">✓</span>}
                    </span>
                    <span className="block truncate text-[11px] text-slate-500">{e.blurb}</span>
                  </span>
                  <span className="whitespace-nowrap font-mono text-[11px] text-isk">+{e.reward.isk}</span>
                </button>
              );
            })}

            {!fighting && !over && (
              <div className="flex items-center justify-between gap-2 pt-1 font-mono text-[11px] text-slate-400">
                <span>
                  Hull {ship.hull}/{ship.maxHull} · Reactor {idle.reactor} · Shield {idle.maxShield}
                </span>
                {missingHull > 0 && (
                  <button
                    className="rounded border border-ok/40 px-2 py-0.5 text-ok hover:bg-ok/10 disabled:opacity-40"
                    disabled={isk < REPAIR_ISK_PER_POINT}
                    onClick={() => {
                      const n = repairHull();
                      if (n > 0) {
                        playSuccess();
                        addLog('success', `Docked and repaired ${n} hull.`, [`-${n * REPAIR_ISK_PER_POINT} ISK`]);
                      }
                    }}
                  >
                    Repair {missingHull} · {missingHull * REPAIR_ISK_PER_POINT} ISK
                  </button>
                )}
              </div>
            )}

            {/* Controls */}
            <div className="flex flex-wrap gap-2 pt-1">
              {!combat || over ? (
                <button
                  className="btn-primary flex-1 !bg-alert hover:!bg-red-300"
                  onClick={() => {
                    if (over) leaveCombat();
                    startCombat(combat && over ? combat.encounterId : selected);
                    setApplyMsg(null);
                    playClick();
                  }}
                >
                  {over ? 'Rematch' : `Engage ${encounter.name}`}
                </button>
              ) : (
                <>
                  <button className="btn-ghost" onClick={pause} disabled={!auto} title="Pause">
                    ❚❚ Pause
                  </button>
                  <button className="btn-ghost" onClick={() => void step('step')} disabled={auto || busy} title="Run exactly one tick">
                    ▶| Step Tick (+1)
                  </button>
                  <button
                    className={`btn ${auto ? 'bg-warn/20 text-warn' : 'btn-primary'}`}
                    onClick={() => (auto ? pause() : setAuto(true))}
                    title="One tick every 1.5 seconds"
                  >
                    {auto ? '■ Stop Auto' : '▶▶ Auto-Tick'}
                  </button>
                </>
              )}
              {combat && (
                <button
                  className="btn-ghost text-xs"
                  onClick={() => {
                    setAuto(false);
                    leaveCombat();
                  }}
                  title={fighting ? 'Leave the fight now (damage taken so far is kept)' : 'Close this fight'}
                >
                  {fighting ? 'Break off' : 'Close'}
                </button>
              )}
            </div>
            {combat && (
              <p className="font-mono text-[11px] text-slate-500">
                Tick {combat.tick} · {auto ? 'auto-ticking every 1.5 s' : fighting ? 'paused: edit and apply code, then step' : combat.status}
                {busy && ' · running Python…'}
              </p>
            )}
          </div>
        </div>

        <div className="panel flex min-h-[320px] flex-1 flex-col">
          <div className="panel-header">
            <span className="panel-title">Combat Subroutines</span>
            <span className={`font-mono text-[10px] uppercase tracking-widest ${dirty ? 'text-warn' : 'text-ok'}`}>
              {dirty ? '● Unapplied changes' : '✓ Running on ship'}
            </span>
          </div>
          <div className="relative min-h-[220px] flex-1 bg-[#0b111b]">
            <PyEditor
              value={draft}
              onChange={setCombatDraft}
              onSubmit={() => void apply()}
              path="combat_subroutines.py"
              ariaLabel="Combat subroutines"
            />
          </div>
          {applyMsg && (
            <div className={`border-t border-hull-600/70 px-3 py-2 font-mono text-[11px] ${applyMsg.ok ? 'text-ok' : 'text-alert'}`}>
              {applyMsg.lines.map((l, i) => (
                <div key={i} className="whitespace-pre-wrap">
                  {l}
                </div>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 border-t border-hull-600/70 px-3 py-2">
            <button
              className="font-mono text-[11px] text-slate-500 hover:text-slate-300"
              onClick={() => {
                resetCombatCode();
                setApplyMsg(null);
              }}
              disabled={auto}
            >
              Reset to starter
            </button>
            <button className="btn-primary" onClick={() => void apply()} disabled={auto || busy} title="Test and load into the ship (Ctrl/Cmd+Enter)">
              Apply code {auto && '(pause first)'}
            </button>
          </div>
        </div>
      </section>

      {/* Right: cutaway + tick log */}
      <section className="flex min-h-0 flex-col gap-3 lg:col-span-8">
        <ShipCutawayView
          combat={combat}
          encounter={combat ? encounter : null}
          idleShip={{ ...idle, power: combat?.power ?? { weapons: 0, shields: 0, helm: 0 } }}
          shipName={ship.name}
          effects={cutawayEffects}
        />
        <EventLogPanel source="combat" />
      </section>
    </div>
  );
}
```

## `src/components/ShipCutawayView.tsx`

```tsx
// 2.5D cutaway of the player's ship (left) and the enemy (right), drawn on a canvas.
// The deck is projected obliquely and extruded for depth. Continuous gauges (core glow, power pips, shield
// bubble, turret charge, hull integrity) come from combat state; one-shot animations (bolts, ripples, sparks,
// newly powered rooms, evasive drift, explosion, warp) play strictly from the store's cutawayEffects queue.

import { useEffect, useRef, useState } from 'react';
import { EFFECT_TIMING, type CombatEvent, type CutawayEffect, type RoomId } from '../types/combat';
import type { CombatState, EncounterDef, OpsAnimation, PowerAllocation, ShipRoom } from '../types/game';

const W = 960;
const H = 400;
const DEPTH = 24;
const SCALE = 1.3;
const SKEW_X = 0.35;
const SQUASH_Y = 0.62;

type Pt = [number, number];

interface ViewShip {
  hull: number;
  maxHull: number;
  shield: number;
  maxShield: number;
  charge: number;
  reactor: number;
  power: PowerAllocation;
  dps: number;
}

export interface CutawayProps {
  combat: CombatState | null;
  encounter: EncounterDef | null;
  /** Ship stats shown when no fight is running. */
  idleShip: ViewShip;
  shipName: string;
  /** A Sector Ops run to animate (mining beams or a salvage scan) when no fight is running. */
  opsRun?: OpsAnimation | null;
  /** One-shot combat animations from the store (createdAt may be in the future when paced). */
  effects?: CutawayEffect[];
}

const EMPTY_FX: CutawayEffect[] = [];

// ── Geometry (deck coordinates; x = length toward the nose, y = beam) ──
const PLAYER_HULL: Pt[] = [
  [0, 32], [34, 6], [120, 0], [228, 12], [300, 60], [228, 108], [120, 120], [34, 114], [0, 88],
];
const PLAYER_ROOMS: Record<ShipRoom, { rect: [number, number, number, number]; label: string }> = {
  helm: { rect: [16, 36, 70, 84], label: 'HELM' },
  hull: { rect: [78, 16, 142, 56], label: 'CARGO/HULL' },
  reactor: { rect: [78, 64, 142, 104], label: 'REACTOR' },
  shields: { rect: [150, 22, 208, 98], label: 'SHIELDS' },
  weapons: { rect: [216, 40, 268, 80], label: 'WEAPONS' },
};
const ENEMY_HULL: Pt[] = [
  [0, 60], [60, 8], [150, 0], [210, 20], [240, 4], [250, 60], [240, 116], [210, 100], [150, 120], [60, 112],
];
const ENEMY_ROOMS: [number, number, number, number][] = [
  [30, 44, 80, 76],
  [92, 22, 150, 58],
  [92, 62, 150, 98],
  [162, 30, 226, 90],
];

const PLAYER_ORIGIN: Pt = [72, 150];
const ENEMY_ORIGIN: Pt = [556, 150];

function project(o: Pt, p: Pt, dy = 0): Pt {
  return [o[0] + (p[0] + p[1] * SKEW_X) * SCALE, o[1] + p[1] * SQUASH_Y * SCALE + dy];
}
function rectPts(r: [number, number, number, number]): Pt[] {
  return [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
}
function pathOf(ctx: CanvasRenderingContext2D, pts: Pt[]) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}
function centerOf(pts: Pt[]): Pt {
  return [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
}
function inside(pt: Pt, poly: Pt[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const ease = (t: number) => 1 - (1 - t) * (1 - t);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

// ── Background ──
interface Star { x: number; y: number; r: number; speed: number; a: number }
function makeStars(): Star[] {
  const stars: Star[] = [];
  const layers = [ { n: 90, r: 0.6, speed: 4, a: 0.35 }, { n: 50, r: 1, speed: 10, a: 0.55 }, { n: 20, r: 1.5, speed: 22, a: 0.8 } ];
  for (const l of layers) for (let i = 0; i < l.n; i++) stars.push({ x: Math.random() * W, y: Math.random() * H, r: l.r, speed: l.speed, a: l.a * (0.6 + Math.random() * 0.4) });
  return stars;
}

interface Spark { x: number; y: number; vx: number; vy: number; born: number; life: number; color: string }

// Asteroid belt and derelict positions (screen coordinates) for Sector Ops.
const ASTEROIDS: { at: Pt; r: number; seed: number }[] = [
  { at: [640, 150], r: 34, seed: 1.3 },
  { at: [760, 250], r: 42, seed: 2.7 },
  { at: [870, 140], r: 30, seed: 4.1 },
];
const DERELICT_ORIGIN: Pt = [556, 150];

// One-shot effect durations (ms from the effect's createdAt).
const FX = {
  bolt: 700,
  muzzle: 120,
  fizzle: 300,
  ripple: 320,
  shake: 300,
  roomHit: 1100,
  powered: 900,
  reactorPulse: 500,
  shieldBoost: 900,
  evade: 1300,
  explosion: 1200,
  warp: 1200,
  warpReturn: 600,
} as const;

/** Effect with its elapsed time this frame (negative = still queued). */
interface LiveFx { fx: CutawayEffect; el: number }

/** Enemy hull zone (index into ENEMY_ROOMS) for each room id, so hits land somewhere consistent. */
const ENEMY_ZONE: Record<RoomId, number> = { helm: 0, shields: 1, reactor: 2, weapons: 3, hull: 2 };

export default function ShipCutawayView({ combat, encounter, idleShip, shipName, opsRun = null, effects = EMPTY_FX }: CutawayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const stars = useRef<Star[]>(makeStars());
  const sparks = useRef<Spark[]>([]);
  const roomPolys = useRef<{ room: ShipRoom; poly: Pt[] }[]>([]);
  const props = useRef({ combat, encounter, idleShip, shipName, opsRun, effects });
  props.current = { combat, encounter, idleShip, shipName, opsRun, effects };
  const [hover, setHover] = useState<{ room: ShipRoom; x: number; y: number } | null>(null);
  const hoverRef = useRef(hover);
  hoverRef.current = hover;

  // Render loop.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    let scale = 1;

    const resize = () => {
      const w = wrapRef.current?.clientWidth ?? W;
      const dpr = window.devicePixelRatio || 1;
      scale = w / W;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(H * scale * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${H * scale}px`;
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (wrapRef.current) ro.observe(wrapRef.current);

    let reducedNow = false;
    const spawnSparks = (x: number, y: number, color: string, n: number, now: number) => {
      const count = reducedNow ? Math.ceil(n / 4) : n;
      const speed = reducedNow ? 0.3 : 1;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = (40 + Math.random() * 140) * speed;
        sparks.current.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, born: now, life: 350 + Math.random() * 400, color });
      }
    };
    // Effects whose one-time burst already fired (by effect id).
    const fired = new Set<string>();
    const once = (key: string) => {
      if (fired.has(key)) return false;
      fired.add(key);
      if (fired.size > 400) fired.delete(fired.values().next().value as string);
      return true;
    };

    const draw = (now: number) => {
      const { combat: c, encounter: enc, idleShip: idle, effects: queue } = props.current;
      const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      reducedNow = reduced;
      const t = now / 1000;

      // Effects in play this frame. `within` = started and not older than `dur`.
      const live: LiveFx[] = queue.map((fx) => ({ fx, el: now - fx.createdAt }));
      const within = (dur: number, pred: (e: CombatEvent) => boolean) => live.filter((l) => l.el >= 0 && l.el <= dur && pred(l.fx.event));
      const first = (dur: number, pred: (e: CombatEvent) => boolean): LiveFx | null => within(dur, pred)[0] ?? null;
      const sameTick = (tick: number, pred: (e: CombatEvent) => boolean) => live.find((l) => l.fx.tick === tick && pred(l.fx.event))?.fx.event ?? null;
      const endFx = (outcomes: string[]) =>
        live.find((l) => (l.fx.event.type === 'COMBAT_ENDED' && outcomes.includes(l.fx.event.outcome)) || (outcomes.includes('emergency_warp') && l.fx.event.type === 'EMERGENCY_WARP')) ?? null;

      // Space background with parallax stars and drifting nebula.
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#060a12');
      bg.addColorStop(1, '#0a0f1c');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      const neb = (x: number, y: number, r: number, col: string) => {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, col);
        g.addColorStop(1, 'transparent');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      };
      neb(260 + (reduced ? 0 : Math.sin(t * 0.05) * 30), 90, 260, 'rgba(34,211,238,0.07)');
      neb(760 + (reduced ? 0 : Math.cos(t * 0.04) * 30), 320, 280, 'rgba(168,85,247,0.08)');
      neb(520, 40, 200, 'rgba(245,158,11,0.04)');
      for (const s of stars.current) {
        const x = (((s.x - (reduced ? 0 : t * s.speed)) % W) + W) % W;
        ctx.globalAlpha = s.a * (reduced ? 0.9 : 0.75 + 0.25 * Math.sin(t * 2 + s.x));
        ctx.fillStyle = '#dbeafe';
        ctx.fillRect(x, s.y, s.r, s.r);
      }
      ctx.globalAlpha = 1;

      // Continuous gauges come straight from combat state.
      const ship: ViewShip = c ? { ...c.player, power: c.power, dps: c.player.dps } : idle;

      // ── Player position: idle bob, EVADE drift, warp-out ──
      const evade = first(FX.evade, (e) => e.type === 'ACTION_EXECUTED' && e.actor === 'player' && e.action === 'EVADE');
      const warpOut = endFx(['emergency_warp', 'retreat']);
      let pdx = 0;
      let pdy = reduced ? 0 : Math.sin(t * 1.2) * 3;
      let playerAlpha = 1;
      if (evade && !reduced) pdy += -Math.sin(clamp01(evade.el / FX.evade) * Math.PI) * 26;
      if (warpOut && warpOut.el >= 0) {
        const wt = clamp01(warpOut.el / FX.warp);
        if (reduced) playerAlpha = 1 - wt;
        else pdx = -ease(wt) * 700;
        // After a Break off the ship drifts back in (there is no fight left to show).
        if (warpOut.fx.event.type === 'COMBAT_ENDED' && warpOut.fx.event.outcome === 'retreat' && warpOut.el > FX.warp) {
          pdx = 0;
          playerAlpha = clamp01((warpOut.el - FX.warp) / FX.warpReturn);
        }
      } else if (c?.status === 'emergency_warp' && !warpOut) {
        playerAlpha = 0; // warp already played (or effects were cleared): the ship is gone
      }
      const po: Pt = [PLAYER_ORIGIN[0] + pdx, PLAYER_ORIGIN[1] + pdy];

      // Enemy is drawn until its victory explosion finishes.
      const victory = endFx(['victory']);
      let enemyFade = 1;
      if (c?.status === 'victory') enemyFade = victory ? (victory.el < 0 ? 1 : 1 - clamp01(victory.el / FX.explosion)) : 0;
      const enemyAlive = Boolean(c && enc) && enemyFade > 0;
      const eo: Pt = [ENEMY_ORIGIN[0], ENEMY_ORIGIN[1] + (reduced ? 0 : Math.sin(t * 1.05 + 1) * 3)];

      // ── Player ship ──
      ctx.globalAlpha = playerAlpha;
      const helmPower = ship.power.helm;
      const flare = (evade ? 1.8 : 1) * (0.6 + helmPower * 0.25);
      for (const yy of [46, 74]) {
        const [x, y] = project(po, [0, yy]);
        const len = 30 + flare * 26 + (reduced ? 0 : Math.sin(t * 20 + yy) * 4);
        const g = ctx.createLinearGradient(x, y, x - len, y);
        g.addColorStop(0, 'rgba(125,211,252,0.95)');
        g.addColorStop(0.4, 'rgba(56,189,248,0.45)');
        g.addColorStop(1, 'rgba(56,189,248,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(x + 2, y - 7);
        ctx.lineTo(x - len, y);
        ctx.lineTo(x + 2, y + 7);
        ctx.closePath();
        ctx.fill();
      }
      drawSlab(ctx, po, PLAYER_HULL, ['#2b3a52', '#1a2436', '#0d131e'], '#5b7aa6');

      // Rooms: red on HULL_DAMAGED, cyan on newly powered.
      const polys: { room: ShipRoom; poly: Pt[] }[] = [];
      const hitRooms = new Set(
        within(FX.roomHit, (e) => e.type === 'HULL_DAMAGED' && e.target === 'player').map((l) => (l.fx.event as { room?: RoomId }).room ?? 'hull'),
      );
      const powered = new Set<RoomId>();
      for (const l of within(FX.powered, (e) => e.type === 'SYSTEMS_CHARGED')) {
        if (l.fx.event.type === 'SYSTEMS_CHARGED') l.fx.event.newlyPoweredRooms.forEach((r) => powered.add(r));
      }
      const poweredFade = (room: RoomId) => {
        const l = first(FX.powered, (e) => e.type === 'SYSTEMS_CHARGED' && e.newlyPoweredRooms.includes(room));
        return l ? 1 - l.el / FX.powered : 0;
      };
      (Object.keys(PLAYER_ROOMS) as ShipRoom[]).forEach((room) => {
        const def = PLAYER_ROOMS[room];
        const poly = rectPts(def.rect).map((p) => project(po, p));
        polys.push({ room, poly });
        const lit = roomLevel(room, ship);
        pathOf(ctx, poly);
        const base = ROOM_COLORS[room];
        const cyan = powered.has(room) ? poweredFade(room) : 0;
        ctx.fillStyle = `rgba(${base},${0.12 + 0.3 * lit})`;
        ctx.fill();
        if (cyan > 0) {
          ctx.fillStyle = `rgba(103,232,249,${0.22 * cyan})`;
          ctx.fill();
        }
        const hit = hitRooms.has(room);
        ctx.lineWidth = hit ? 2.5 : cyan > 0 ? 2 : 1.2;
        ctx.strokeStyle = hit
          ? `rgba(248,113,113,${reduced ? 0.9 : 0.6 + 0.4 * Math.sin(now / 60)})`
          : cyan > 0
            ? `rgba(103,232,249,${0.5 + 0.45 * cyan})`
            : `rgba(${base},0.55)`;
        ctx.stroke();
        if (hoverRef.current?.room === room) {
          ctx.strokeStyle = 'rgba(255,255,255,0.8)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        const [cx, cy] = centerOf(poly);
        drawRoomDetail(ctx, room, cx, cy, ship, t, reduced);
        ctx.font = '600 9px ui-monospace, Menlo, monospace';
        ctx.fillStyle = 'rgba(226,232,240,0.75)';
        ctx.textAlign = 'center';
        ctx.fillText(def.label, cx, poly[0][1] + 10);
      });
      roomPolys.current = polys;

      // Reactor pulse on POWER_ALLOCATED (amber when the allocation was trimmed).
      const pa = first(FX.reactorPulse, (e) => e.type === 'POWER_ALLOCATED');
      if (pa && pa.fx.event.type === 'POWER_ALLOCATED') {
        const rc = centerOf(rectPts(PLAYER_ROOMS.reactor.rect).map((p) => project(po, p)));
        const k = 1 - pa.el / FX.reactorPulse;
        const trimmed = Boolean(pa.fx.event.trimmedFrom?.length);
        const r = 14 + (reduced ? 6 : 18 * (1 - k));
        const g = ctx.createRadialGradient(rc[0], rc[1], 0, rc[0], rc[1], r);
        g.addColorStop(0, trimmed ? `rgba(251,191,36,${0.7 * k})` : `rgba(254,243,199,${0.6 * k})`);
        g.addColorStop(1, 'rgba(245,158,11,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(rc[0], rc[1], r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Hull damage cues (continuous, from hull integrity)
      const hullPct = ship.hull / ship.maxHull;
      if (hullPct < 0.5 && !reduced && playerAlpha > 0.5) {
        const n = hullPct < 0.25 ? 3 : 1;
        for (let i = 0; i < n; i++) {
          if (Math.random() < 0.08) {
            const [x, y] = project(po, [60 + Math.random() * 180, 20 + Math.random() * 80]);
            spawnSparks(x, y, '#fbbf24', 3, now);
          }
        }
      }

      // Player shield bubble (opacity/radius from shield %, pulse on BOOST_SHIELD)
      const pCenter = project(po, [150, 60]);
      const boost = first(FX.shieldBoost, (e) => e.type === 'ACTION_EXECUTED' && e.actor === 'player' && e.action === 'BOOST_SHIELD');
      drawShield(ctx, pCenter, 236, 100, ship.shield / Math.max(1, ship.maxShield), '103,232,249', reduced ? 0 : t, boost ? 1 - boost.el / FX.shieldBoost : 0);
      ctx.globalAlpha = 1;

      // ── Enemy ship ──
      if (c && enc && enemyAlive) {
        const eHull = first(FX.shake, (e) => e.type === 'HULL_DAMAGED' && e.target === 'enemy');
        const eShake = eHull && !reduced ? Math.sin(eHull.el / 15) * 3 : 0;
        const eoS: Pt = [eo[0] + eShake, eo[1]];
        ctx.globalAlpha = enemyFade;
        // Enemy engines (rear is the right side)
        for (const yy of [40, 80]) {
          const [x, y] = project(eoS, [250, yy]);
          const g = ctx.createLinearGradient(x, y, x + 40, y);
          g.addColorStop(0, 'rgba(251,146,60,0.9)');
          g.addColorStop(1, 'rgba(251,146,60,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(x - 2, y - 6);
          ctx.lineTo(x + 40 + (reduced ? 0 : Math.sin(t * 18 + yy) * 4), y);
          ctx.lineTo(x - 2, y + 6);
          ctx.closePath();
          ctx.fill();
        }
        drawSlab(ctx, eoS, ENEMY_HULL, ['#4a2426', '#2e1618', '#170b0c'], '#b45353');
        const zoneHits = new Set(
          within(FX.roomHit, (e) => e.type === 'HULL_DAMAGED' && e.target === 'enemy').map((l) => ENEMY_ZONE[(l.fx.event as { room?: RoomId }).room ?? 'hull']),
        );
        ENEMY_ROOMS.forEach((r, i) => {
          const poly = rectPts(r).map((p) => project(eoS, p));
          pathOf(ctx, poly);
          ctx.fillStyle = `rgba(248,113,113,${0.1 + (reduced ? 0.04 : 0.08 * Math.sin(t * 3 + i))})`;
          ctx.fill();
          ctx.strokeStyle = zoneHits.has(i) ? `rgba(253,186,116,${reduced ? 0.95 : 0.6 + 0.4 * Math.sin(now / 60)})` : 'rgba(248,113,113,0.4)';
          ctx.lineWidth = zoneHits.has(i) ? 2.2 : 1;
          ctx.stroke();
        });
        // Enemy charge glow at the nose
        const [nx, ny] = project(eoS, [4, 60]);
        const ch = c.enemy.charge / 100;
        const g = ctx.createRadialGradient(nx, ny, 0, nx, ny, 6 + ch * 12);
        g.addColorStop(0, `rgba(254,202,202,${0.3 + ch * 0.7})`);
        g.addColorStop(1, 'rgba(248,113,113,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(nx, ny, 6 + ch * 12, 0, Math.PI * 2);
        ctx.fill();
        const eCenter = project(eoS, [125, 60]);
        drawShield(ctx, eCenter, 205, 92, c.enemy.shield / Math.max(1, c.enemy.maxShield), '251,146,60', reduced ? 0 : t, 0);
        ctx.globalAlpha = 1;
        drawBars(ctx, [eCenter[0] - 90, 22], enc.name.toUpperCase(), c.enemy.hull, c.enemy.maxHull, c.enemy.shield, c.enemy.maxShield, '#f87171');
      } else if (!c && props.current.opsRun && now < props.current.opsRun.start + props.current.opsRun.duration + 900) {
        const ops = props.current.opsRun;
        const op = clamp01((now - ops.start) / ops.duration);
        const fadeOut = now > ops.start + ops.duration ? 1 - clamp01((now - ops.start - ops.duration) / 900) : 1;
        const cargo = centerOf(rectPts(PLAYER_ROOMS.hull.rect).map((pp) => project(po, pp)));
        ctx.globalAlpha = fadeOut;
        if (ops.kind === 'mining') {
          const active = Math.min(2, Math.floor(op * 3));
          const local = op * 3 - active;
          const muzzle = project(po, [292, 60]);
          ASTEROIDS.forEach((a, i) => {
            const mined = i < active ? 1 : i === active ? local : 0;
            drawAsteroid(ctx, a.at, a.r * (1 - 0.35 * mined), a.seed, t, reduced);
            if (i === active && op < 1) {
              // Mining beam with a wobble and a hot spot on the rock
              const wob = reduced ? 0 : Math.sin(t * 30) * 2;
              const target: Pt = [a.at[0] - a.r * 0.4, a.at[1] + wob];
              const g = ctx.createLinearGradient(muzzle[0], muzzle[1], target[0], target[1]);
              g.addColorStop(0, 'rgba(253,224,71,0.95)');
              g.addColorStop(1, 'rgba(251,146,60,0.75)');
              ctx.strokeStyle = g;
              ctx.lineWidth = 3 + (reduced ? 0 : Math.sin(t * 40));
              ctx.beginPath();
              ctx.moveTo(muzzle[0], muzzle[1]);
              ctx.lineTo(target[0], target[1]);
              ctx.stroke();
              ctx.strokeStyle = 'rgba(255,255,255,0.7)';
              ctx.lineWidth = 1;
              ctx.stroke();
              const hg = ctx.createRadialGradient(target[0], target[1], 0, target[0], target[1], 16);
              hg.addColorStop(0, 'rgba(254,240,138,0.9)');
              hg.addColorStop(1, 'rgba(251,146,60,0)');
              ctx.fillStyle = hg;
              ctx.beginPath();
              ctx.arc(target[0], target[1], 16, 0, Math.PI * 2);
              ctx.fill();
              if (!reduced && Math.random() < 0.25) spawnSparks(target[0], target[1], '#fde68a', 2, now);
              // Ore pulses flowing back to the cargo hold
              for (let k = 0; k < 4; k++) {
                const q = (local * 2.5 + k / 4) % 1;
                const x = target[0] + (cargo[0] - target[0]) * q;
                const y = target[1] + (cargo[1] - target[1]) * q - Math.sin(q * Math.PI) * 30;
                ctx.fillStyle = `rgba(251,191,36,${0.9 - q * 0.4})`;
                ctx.beginPath();
                ctx.arc(x, y, 3.5, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          });
          drawOpsLabel(ctx, 'MINING SWEEP', op < 1 ? `Node ${active + 1} / 3` : 'Ore in the hold', '#fbbf24');
        } else {
          const doS = DERELICT_ORIGIN;
          ctx.globalAlpha = fadeOut * 0.9;
          drawSlab(ctx, doS, ENEMY_HULL, ['#2a2f38', '#1b1f26', '#0e1014'], '#64748b');
          ENEMY_ROOMS.forEach((r) => {
            pathOf(ctx, rectPts(r).map((p) => project(doS, p)));
            ctx.strokeStyle = 'rgba(100,116,139,0.45)';
            ctx.lineWidth = 1;
            ctx.stroke();
          });
          ctx.globalAlpha = fadeOut;
          // Scan sweep across the wreck; a messy scan jitters without HUD+.
          const [sx0] = project(doS, [0, 0]);
          const [sx1] = project(doS, [250, 0]);
          const passes = ops.clean ? 1 : 2;
          const sweepT = (op * passes) % 1;
          const jitter = ops.clean || reduced ? 0 : (Math.random() - 0.5) * 14;
          const sx = sx0 + (sx1 - sx0) * sweepT + jitter;
          const sg = ctx.createLinearGradient(sx - 30, 0, sx + 4, 0);
          sg.addColorStop(0, 'rgba(34,211,238,0)');
          sg.addColorStop(1, ops.clean ? 'rgba(34,211,238,0.45)' : 'rgba(34,211,238,0.3)');
          ctx.fillStyle = sg;
          ctx.fillRect(sx - 30, 70, 34, 200);
          ctx.strokeStyle = 'rgba(165,243,252,0.9)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(sx, 70);
          ctx.lineTo(sx, 270);
          ctx.stroke();
          // Scrap pulses toward the cargo hold in the second half
          if (op > 0.4) {
            const from = project(doS, [125, 60]);
            for (let k = 0; k < 3; k++) {
              const q = ((op - 0.4) * 4 + k / 3) % 1;
              const x = from[0] + (cargo[0] - from[0]) * q;
              const y = from[1] + (cargo[1] - from[1]) * q + Math.sin(q * Math.PI) * 24;
              ctx.fillStyle = `rgba(165,243,252,${0.95 - q * 0.4})`;
              ctx.fillRect(x - 3, y - 3, 6, 6);
            }
          }
          drawOpsLabel(ctx, 'SALVAGE SCAN', op < 1 ? (ops.clean ? 'Clean scan (HUD+)' : 'Noisy scan, no HUD') : 'Scrap recovered', '#67e8f9');
        }
        ctx.globalAlpha = 1;
      } else if (!c) {
        ctx.font = '600 12px ui-monospace, Menlo, monospace';
        ctx.fillStyle = 'rgba(148,163,184,0.7)';
        ctx.textAlign = 'center';
        ctx.fillText('NO CONTACT', 730, 200);
        ctx.font = '11px ui-monospace, Menlo, monospace';
        ctx.fillStyle = 'rgba(100,116,139,0.8)';
        ctx.fillText('Pick an encounter to launch', 730, 220);
      }
      drawBars(ctx, [pCenter[0] - 90, 22], props.current.shipName.toUpperCase(), ship.hull, ship.maxHull, ship.shield, ship.maxShield, '#34d399');

      // ── Bolts and impacts (one-shot, from cutaway effects) ──
      if (c && enc) {
        const muzzle = project(po, [292, 60]);
        const eHit = project(eo, [120, 60]);
        const eShieldEdge: Pt = [eHit[0] - 95, eHit[1]];

        // Outgoing: player FIRE
        for (const l of within(FX.bolt, (e) => e.type === 'ACTION_EXECUTED' && e.actor === 'player' && e.action === 'FIRE')) {
          const ev = l.fx.event;
          if (ev.type !== 'ACTION_EXECUTED') continue;
          if (ev.wasted) {
            // Not enough charge: a weak fizzle at the muzzle.
            if (l.el < FX.fizzle) {
              ctx.fillStyle = `rgba(148,163,184,${0.6 * (1 - l.el / FX.fizzle)})`;
              ctx.beginPath();
              ctx.arc(muzzle[0], muzzle[1], 4 + (reduced ? 0 : 8 * (l.el / FX.fizzle)), 0, Math.PI * 2);
              ctx.fill();
            }
            continue;
          }
          const p = clamp01(l.el / EFFECT_TIMING.boltTravel);
          const absorbedOnly = sameTick(l.fx.tick, (e) => e.type === 'SHIELD_RIPPLE' && e.target === 'enemy') && !sameTick(l.fx.tick, (e) => e.type === 'HULL_DAMAGED' && e.target === 'enemy');
          const target: Pt = ev.dodged ? [eHit[0] + 60, eHit[1] - 90] : absorbedOnly ? eShieldEdge : eHit;
          if (p < 1) drawBolt(ctx, muzzle, target, reduced ? 1 : p, '165,243,252', reduced ? 1 - p : 1);
          if (l.el < FX.muzzle) {
            ctx.fillStyle = 'rgba(224,242,254,0.8)';
            ctx.beginPath();
            ctx.arc(muzzle[0], muzzle[1], 10 * (1 - l.el / FX.muzzle), 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Impacts on the enemy
        for (const l of within(FX.ripple, (e) => e.type === 'SHIELD_RIPPLE' && e.target === 'enemy')) {
          if (once(l.fx.id)) spawnSparks(eShieldEdge[0] + 35, eShieldEdge[1], '#fdba74', 8, now);
          drawRipple(ctx, eShieldEdge, clamp01(l.el / FX.ripple), '251,146,60', reduced);
        }
        for (const l of within(FX.roomHit, (e) => e.type === 'HULL_DAMAGED' && e.target === 'enemy')) {
          const ev = l.fx.event;
          if (ev.type !== 'HULL_DAMAGED') continue;
          const zone = centerOf(rectPts(ENEMY_ROOMS[ENEMY_ZONE[ev.room ?? 'hull']]).map((p) => project(eo, p)));
          if (once(l.fx.id)) spawnSparks(zone[0], zone[1], '#fdba74', 26, now);
        }

        // Incoming: enemy FIRE
        for (const l of within(FX.bolt, (e) => e.type === 'ACTION_EXECUTED' && e.actor === 'enemy' && e.action === 'FIRE')) {
          const ev = l.fx.event;
          if (ev.type !== 'ACTION_EXECUTED') continue;
          const p = clamp01(l.el / EFFECT_TIMING.boltTravel);
          if (p >= 1) continue;
          const from = project(eo, [4, 60]);
          const hullHit = sameTick(l.fx.tick, (e) => e.type === 'HULL_DAMAGED' && e.target === 'player');
          const room = hullHit?.type === 'HULL_DAMAGED' ? hullHit.room : undefined;
          let target: Pt = room ? centerOf(rectPts(PLAYER_ROOMS[room].rect).map((pp) => project(po, pp))) : pCenter;
          if (!hullHit) target = [pCenter[0] + 226, pCenter[1] - 10];
          if (ev.dodged || ev.missed) target = [pCenter[0] - 400, pCenter[1] + 120];
          drawBolt(ctx, from, target, reduced ? 1 : p, '252,165,165', reduced ? 1 - p : 1);
        }

        // Impacts on the player
        for (const l of within(FX.ripple, (e) => e.type === 'SHIELD_RIPPLE' && e.target === 'player')) {
          const at: Pt = [pCenter[0] + 226, pCenter[1] - 10];
          if (once(l.fx.id)) spawnSparks(at[0], at[1], '#a5f3fc', 8, now);
          drawRipple(ctx, at, clamp01(l.el / FX.ripple), '103,232,249', reduced);
        }
        for (const l of within(FX.roomHit, (e) => e.type === 'HULL_DAMAGED' && e.target === 'player')) {
          const ev = l.fx.event;
          if (ev.type !== 'HULL_DAMAGED') continue;
          const at = centerOf(rectPts(PLAYER_ROOMS[ev.room ?? 'hull'].rect).map((pp) => project(po, pp)));
          if (once(l.fx.id)) spawnSparks(at[0], at[1], '#fca5a5', 30, now);
        }
      }

      // Victory explosion
      if (victory && victory.el >= 0 && victory.el < FX.explosion) {
        const endT = victory.el / FX.explosion;
        const ec = project(eo, [125, 60]);
        if (once(victory.fx.id)) {
          spawnSparks(ec[0], ec[1], '#fde68a', 80, now);
          spawnSparks(ec[0], ec[1], '#f97316', 60, now);
        }
        const g = ctx.createRadialGradient(ec[0], ec[1], 0, ec[0], ec[1], reduced ? 120 : 40 + endT * 160);
        g.addColorStop(0, `rgba(254,243,199,${0.9 * (1 - endT)})`);
        g.addColorStop(1, 'rgba(249,115,22,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      // Warp streaks on emergency warp / break off
      if (warpOut && warpOut.el >= 0 && warpOut.el < FX.warp) {
        const endT = warpOut.el / FX.warp;
        const sx = PLAYER_ORIGIN[0] + 300 + pdx;
        ctx.strokeStyle = `rgba(165,243,252,${0.6 * (1 - endT)})`;
        ctx.lineWidth = 1.5;
        for (let i = 0; i < 14; i++) {
          const y = 120 + i * 12;
          ctx.beginPath();
          ctx.moveTo(sx, y);
          ctx.lineTo(sx + (reduced ? 120 : 200 * endT + 60), y);
          ctx.stroke();
        }
      }

      // Sparks
      sparks.current = sparks.current.filter((s) => now - s.born < s.life);
      for (const s of sparks.current) {
        const age = (now - s.born) / 1000;
        const life = 1 - (now - s.born) / s.life;
        ctx.globalAlpha = life;
        ctx.fillStyle = s.color;
        ctx.fillRect(s.x + s.vx * age, s.y + s.vy * age + 60 * age * age, 2, 2);
      }
      ctx.globalAlpha = 1;

      // Banner once the ending has played (or straight away if its effect was cleared)
      const ending = c?.status === 'victory' ? victory : c?.status === 'emergency_warp' ? warpOut : null;
      if (c && (c.status === 'victory' || c.status === 'emergency_warp') && (!ending || ending.el > 600)) {
        ctx.fillStyle = 'rgba(5,8,13,0.55)';
        ctx.fillRect(0, H / 2 - 26, W, 52);
        ctx.font = '700 22px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = c.status === 'victory' ? '#34d399' : '#fbbf24';
        ctx.fillText(c.status === 'victory' ? 'VICTORY' : 'EMERGENCY WARP', W / 2, H / 2 + 8);
      }

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const s = rect.width / W;
    const pt: Pt = [(e.clientX - rect.left) / s, (e.clientY - rect.top) / s];
    const hit = roomPolys.current.find((r) => inside(pt, r.poly));
    setHover(hit ? { room: hit.room, x: e.clientX - rect.left, y: e.clientY - rect.top } : null);
  };

  const ship: ViewShip = combat ? { ...combat.player, power: combat.power, dps: combat.player.dps } : idleShip;

  return (
    <div ref={wrapRef} className="relative w-full overflow-hidden rounded-md border border-hull-600/70 bg-void">
      <canvas ref={canvasRef} onMouseMove={onMove} onMouseLeave={() => setHover(null)} aria-label="Ship cutaway view" role="img" />
      {hover && (
        <div
          className="pointer-events-none absolute z-10 max-w-[220px] rounded border border-aura/40 bg-hull-900/95 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 shadow-glow"
          style={{ left: Math.min(hover.x + 12, (wrapRef.current?.clientWidth ?? 600) - 230), top: hover.y + 12 }}
        >
          {roomTooltip(hover.room, ship)}
        </div>
      )}
    </div>
  );
}

// ── Drawing helpers ──
const ROOM_COLORS: Record<ShipRoom, string> = {
  reactor: '245,158,11',
  shields: '103,232,249',
  helm: '52,211,153',
  weapons: '248,113,113',
  hull: '148,163,184',
};

function roomLevel(room: ShipRoom, s: ViewShip): number {
  const r = Math.max(1, s.reactor);
  switch (room) {
    case 'reactor':
      return 0.5 + 0.5 * ((s.power.weapons + s.power.shields + s.power.helm) / r);
    case 'shields':
      return s.shield / Math.max(1, s.maxShield);
    case 'helm':
      return s.power.helm / r + 0.2;
    case 'weapons':
      return s.charge / 100;
    case 'hull':
      return s.hull / Math.max(1, s.maxHull);
  }
}

function roomTooltip(room: ShipRoom, s: ViewShip): string {
  switch (room) {
    case 'reactor':
      return `Reactor Core · ${s.reactor} power units. Allocated W:${s.power.weapons} S:${s.power.shields} H:${s.power.helm}`;
    case 'shields':
      return `Shield Generator · ${s.shield}/${s.maxShield} shield. Power ${s.power.shields} → faster recharge, bigger BOOST_SHIELD.`;
    case 'helm':
      return `Helm / Thrusters · power ${s.power.helm} → higher dodge chance. EVADE adds more for one tick.`;
    case 'weapons':
      return `Weapon Bay · charge ${s.charge}%. Fires at 100%. Power ${s.power.weapons} → faster charge, more damage${s.dps ? ` · +${s.dps} DPS fitted` : ''}.`;
    case 'hull':
      return `Cargo / Hull · integrity ${s.hull}/${s.maxHull} (${Math.round((s.hull / Math.max(1, s.maxHull)) * 100)}%).`;
  }
}

function drawAsteroid(ctx: CanvasRenderingContext2D, [x, y]: Pt, r: number, seed: number, t: number, reduced: boolean) {
  const rot = reduced ? seed : seed + t * 0.15;
  ctx.beginPath();
  for (let i = 0; i < 11; i++) {
    const a = rot + (i / 11) * Math.PI * 2;
    const rr = r * (0.78 + 0.22 * Math.sin(seed * 7 + i * 2.3));
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr * 0.8;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 2, x, y, r);
  g.addColorStop(0, '#6b5b4b');
  g.addColorStop(1, '#2a221c');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = 'rgba(251,191,36,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // Ore veins
  ctx.fillStyle = 'rgba(251,191,36,0.55)';
  for (let i = 0; i < 3; i++) {
    const a = seed * 3 + i * 2.1 + (reduced ? 0 : t * 0.15);
    ctx.fillRect(x + Math.cos(a) * r * 0.4, y + Math.sin(a) * r * 0.3, 3, 2);
  }
}

function drawOpsLabel(ctx: CanvasRenderingContext2D, title: string, sub: string, color: string) {
  ctx.textAlign = 'center';
  ctx.font = '700 12px ui-monospace, Menlo, monospace';
  ctx.fillStyle = color;
  ctx.fillText(title, 760, 40);
  ctx.font = '11px ui-monospace, Menlo, monospace';
  ctx.fillStyle = 'rgba(203,213,225,0.85)';
  ctx.fillText(sub, 760, 56);
}

function drawSlab(ctx: CanvasRenderingContext2D, o: Pt, hull: Pt[], [top, side, under]: [string, string, string], edge: string) {
  const topPts = hull.map((p) => project(o, p));
  const lowPts = hull.map((p) => project(o, p, DEPTH));
  // Drop shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 14;
  pathOf(ctx, lowPts);
  ctx.fillStyle = under;
  ctx.fill();
  ctx.restore();
  // Side walls: quads between each top edge and its lowered copy, darker toward the bottom.
  for (let i = 0; i < topPts.length; i++) {
    const a = topPts[i];
    const b = topPts[(i + 1) % topPts.length];
    const a2 = lowPts[i];
    const b2 = lowPts[(i + 1) % topPts.length];
    if (a[1] + b[1] < centerOf(topPts)[1] * 2 - 10) continue; // back walls are hidden behind the deck
    const g = ctx.createLinearGradient(0, Math.min(a[1], b[1]), 0, Math.max(a2[1], b2[1]));
    g.addColorStop(0, side);
    g.addColorStop(1, under);
    ctx.fillStyle = g;
    pathOf(ctx, [a, b, b2, a2]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
  // Deck with a bevel highlight
  pathOf(ctx, topPts);
  const c = centerOf(topPts);
  const g = ctx.createLinearGradient(c[0], c[1] - 60, c[0], c[1] + 40);
  g.addColorStop(0, top);
  g.addColorStop(1, side);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // Inner bevel
  ctx.save();
  ctx.translate(c[0], c[1]);
  ctx.scale(0.93, 0.88);
  ctx.translate(-c[0], -c[1]);
  pathOf(ctx, topPts);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawRoomDetail(ctx: CanvasRenderingContext2D, room: ShipRoom, cx: number, cy: number, s: ViewShip, t: number, reduced: boolean) {
  if (room === 'reactor') {
    const pulse = reduced ? 0.8 : 0.7 + 0.3 * Math.sin(t * 4);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 14);
    g.addColorStop(0, `rgba(254,243,199,${pulse})`);
    g.addColorStop(0.5, 'rgba(245,158,11,0.6)');
    g.addColorStop(1, 'rgba(245,158,11,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, 14, 0, Math.PI * 2);
    ctx.fill();
    // Power pips: weapons (red), shields (cyan), helm (green), unused (dim)
    const cols: string[] = [];
    for (let i = 0; i < s.power.weapons; i++) cols.push('#f87171');
    for (let i = 0; i < s.power.shields; i++) cols.push('#67e8f9');
    for (let i = 0; i < s.power.helm; i++) cols.push('#34d399');
    while (cols.length < s.reactor) cols.push('#334155');
    const w = 5;
    const start = cx - (cols.length * (w + 1)) / 2;
    cols.slice(0, 16).forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(start + i * (w + 1), cy + 12, w, 4);
    });
  } else if (room === 'weapons') {
    ctx.fillStyle = 'rgba(15,23,42,0.9)';
    ctx.fillRect(cx - 16, cy + 6, 32, 4);
    ctx.fillStyle = s.charge >= 100 ? '#fca5a5' : '#f87171';
    ctx.fillRect(cx - 16, cy + 6, (32 * s.charge) / 100, 4);
    // Turret
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(cx, cy - 2, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx, cy - 3.5, 16, 3);
    if (s.charge >= 100 && !reduced) {
      ctx.fillStyle = `rgba(254,202,202,${0.5 + 0.5 * Math.sin(t * 10)})`;
      ctx.beginPath();
      ctx.arc(cx + 17, cy - 2, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (room === 'shields') {
    const pct = s.shield / Math.max(1, s.maxShield);
    ctx.strokeStyle = `rgba(103,232,249,${0.3 + 0.6 * pct})`;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, 5 + i * 5 + (reduced ? 0 : (t * 6) % 5), -Math.PI / 2.2, Math.PI / 2.2);
      ctx.stroke();
    }
  } else if (room === 'helm') {
    for (let i = 0; i < Math.max(1, s.reactor); i++) {
      ctx.fillStyle = i < s.power.helm ? '#34d399' : '#1e293b';
      ctx.fillRect(cx - 12 + (i % 6) * 4, cy + 4 + Math.floor(i / 6) * 4, 3, 3);
    }
  } else if (room === 'hull') {
    const pct = s.hull / Math.max(1, s.maxHull);
    ctx.fillStyle = 'rgba(15,23,42,0.9)';
    ctx.fillRect(cx - 18, cy + 4, 36, 4);
    ctx.fillStyle = pct >= 0.7 ? '#34d399' : pct >= 0.4 ? '#fbbf24' : '#f87171';
    ctx.fillRect(cx - 18, cy + 4, 36 * pct, 4);
    if (pct < 0.5) {
      ctx.strokeStyle = 'rgba(248,113,113,0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy - 8);
      ctx.lineTo(cx - 4, cy - 2);
      ctx.lineTo(cx - 8, cy + 2);
      ctx.stroke();
    }
  }
}

function drawShield(ctx: CanvasRenderingContext2D, c: Pt, rx: number, ry: number, pct: number, rgb: string, t: number, pulse: number) {
  if (pct <= 0.01) return;
  const g = ctx.createRadialGradient(c[0], c[1], ry * 0.4, c[0], c[1], rx);
  g.addColorStop(0, `rgba(${rgb},0)`);
  g.addColorStop(0.85, `rgba(${rgb},${0.04 + 0.1 * pct + 0.15 * pulse})`);
  g.addColorStop(1, `rgba(${rgb},${0.12 + 0.22 * pct + 0.3 * pulse})`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(c[0], c[1], rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `rgba(${rgb},${0.2 + 0.45 * pct + 0.3 * pulse})`;
  ctx.lineWidth = 1.2 + pulse * 2;
  ctx.setLineDash([6, 5]);
  ctx.lineDashOffset = -t * 12;
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawRipple(ctx: CanvasRenderingContext2D, at: Pt, p: number, rgb: string, reduced = false) {
  for (let i = 0; i < 3; i++) {
    const q = clamp01(p - i * 0.15);
    if (q <= 0) continue;
    // Reduced motion: rings stay put and only fade.
    const grow = reduced ? 0.6 : q;
    ctx.strokeStyle = `rgba(${rgb},${0.8 * (1 - q)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(at[0], at[1], 6 + grow * 34 - (reduced ? i * 8 : 0), 10 + grow * 54 - (reduced ? i * 12 : 0), 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** A travelling bolt. With reduced motion callers pass p = 1 and fade it out with `alpha` instead. */
function drawBolt(ctx: CanvasRenderingContext2D, from: Pt, to: Pt, p: number, rgb: string, alpha = 1) {
  const head: Pt = [from[0] + (to[0] - from[0]) * p, from[1] + (to[1] - from[1]) * p];
  const tailP = alpha < 1 ? 0 : Math.max(0, p - 0.25);
  const tail: Pt = [from[0] + (to[0] - from[0]) * tailP, from[1] + (to[1] - from[1]) * tailP];
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.shadowColor = `rgba(${rgb},0.9)`;
  ctx.shadowBlur = 14;
  ctx.strokeStyle = `rgba(${rgb},0.95)`;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(tail[0], tail[1]);
  ctx.lineTo(head[0], head[1]);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawBars(ctx: CanvasRenderingContext2D, at: Pt, label: string, hull: number, maxHull: number, shield: number, maxShield: number, hullColor: string) {
  const [x, y] = at;
  const w = 180;
  ctx.font = '600 10px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(226,232,240,0.9)';
  ctx.fillText(label, x, y);
  ctx.fillStyle = 'rgba(30,41,59,0.9)';
  ctx.fillRect(x, y + 5, w, 6);
  ctx.fillRect(x, y + 14, w, 4);
  ctx.fillStyle = hullColor;
  ctx.fillRect(x, y + 5, (w * Math.max(0, hull)) / Math.max(1, maxHull), 6);
  ctx.fillStyle = '#67e8f9';
  ctx.fillRect(x, y + 14, (w * Math.max(0, shield)) / Math.max(1, maxShield), 4);
  ctx.fillStyle = 'rgba(148,163,184,0.9)';
  ctx.font = '9px ui-monospace, Menlo, monospace';
  ctx.fillText(`HULL ${hull}/${maxHull}  SHIELD ${shield}/${maxShield}`, x, y + 30);
}
```
