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
