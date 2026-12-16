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
export type ShipRoom = 'reactor' | 'shields' | 'helm' | 'weapons' | 'cargo';

export interface PowerAllocation {
  weapons: number;
  shields: number;
  helm: number;
}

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

/** What happened in one tick, for the log and for the cutaway animations. */
export interface TickReport {
  tick: number;
  power: PowerAllocation;
  action: CombatAction | 'HOLD';
  /** One-line breakdown, e.g. "Tick 04: Power [W:2 S:2 H:1] | Action: FIRE -> Hit enemy shields for 24 dmg | Enemy fired -> Evaded!" */
  summary: string;
  /** Extra notes (power trimmed, invalid action, etc.). */
  notes: string[];
  playerShot: null | { result: 'miss' | 'shield' | 'hull'; damage: number };
  enemyShot: null | { result: 'evaded' | 'miss' | 'shield' | 'hull'; damage: number; room: ShipRoom | null };
  shieldBoost: number;
  evading: boolean;
}

export type CombatStatus = 'ready' | 'active' | 'victory' | 'retreat';

export interface CombatState {
  encounterId: string;
  status: CombatStatus;
  tick: number;
  seed: number;
  player: PlayerCombatStats;
  enemy: CombatantState;
  power: PowerAllocation;
  reports: TickReport[];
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
