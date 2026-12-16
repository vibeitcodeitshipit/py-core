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
