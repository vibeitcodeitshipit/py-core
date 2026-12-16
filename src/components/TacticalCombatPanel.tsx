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
