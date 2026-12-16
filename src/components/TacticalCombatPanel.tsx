// Tactical Combat: pick a pirate, then Step or Auto-Tick through a fight that runs your Python.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ENCOUNTERS, getEncounter } from '../data/encounters';
import { createCombat, playerStatsFromShip, runCombatTick, testCombatCode } from '../engine/combatSim';
import { playClick, playError, playSuccess } from '../engine/soundEffects';
import { REPAIR_ISK_PER_POINT, useGameStore } from '../store/useGameStore';
import type { TickReport } from '../types/game';
import PyEditor from './PyEditor';
import ShipCutawayView from './ShipCutawayView';

const AUTO_TICK_MS = 1500;

function reportTone(r: TickReport): string {
  if (/destroyed!/.test(r.summary)) return 'text-ok';
  if (/Emergency warp/.test(r.summary)) return 'text-warn';
  if (r.enemyShot?.result === 'hull') return 'text-alert';
  if (r.playerShot && r.playerShot.result !== 'miss') return 'text-aura';
  return 'text-slate-300';
}

export default function TacticalCombatPanel() {
  const ship = useGameStore((s) => s.ship);
  const owned = useGameStore((s) => s.ownedUpgrades);
  const isk = useGameStore((s) => s.pilot.isk);
  const combat = useGameStore((s) => s.combat);
  const settled = useGameStore((s) => s.combatSettled);
  const record = useGameStore((s) => s.combatRecord);
  const draft = useGameStore((s) => s.combatDraft);
  const code = useGameStore((s) => s.combatCode);
  const { setCombatDraft, applyCombatCode, resetCombatCode, startCombat, setCombat, settleCombat, leaveCombat, repairHull, addLog } =
    useGameStore.getState();

  const [selected, setSelected] = useState(ENCOUNTERS[0].id);
  const [auto, setAuto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applyMsg, setApplyMsg] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const busyRef = useRef(false);
  const logEnd = useRef<HTMLDivElement>(null);

  const encounter = getEncounter(combat?.encounterId ?? selected) ?? ENCOUNTERS[0];
  const fighting = Boolean(combat && (combat.status === 'ready' || combat.status === 'active'));
  const over = Boolean(combat && (combat.status === 'victory' || combat.status === 'retreat'));
  const dirty = draft !== code;
  const idle = playerStatsFromShip(ship, owned);

  const step = useCallback(async () => {
    const s = useGameStore.getState();
    const c = s.combat;
    if (busyRef.current || !c || (c.status !== 'ready' && c.status !== 'active')) return;
    const enc = getEncounter(c.encounterId);
    if (!enc) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const next = await runCombatTick(c, enc, s.combatCode);
      // Ignore the result if the fight was abandoned while Python was running.
      if (useGameStore.getState().combat !== c) return;
      setCombat(next);
      if (next.codeError) {
        setAuto(false);
        playError();
        addLog('error', `Combat paused: ${next.codeError.title}`, next.codeError.lines);
        return;
      }
      const rep = next.reports[next.reports.length - 1];
      if (rep?.playerShot && rep.playerShot.result !== 'miss') playClick();
      if (next.status === 'victory') {
        setAuto(false);
        settleCombat();
        playSuccess();
        addLog('success', `Victory over the ${enc.name} in ${next.tick} ticks.`, [
          `+${enc.reward.isk} ISK   +${enc.reward.xp} XP`,
          `Hull ${next.player.hull}/${next.player.maxHull} carried back to the ship.`,
        ]);
      } else if (next.status === 'retreat') {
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
  }, [addLog, setCombat, settleCombat]);

  // Auto-Tick: one tick every 1.5 s while running.
  useEffect(() => {
    if (!auto) return;
    void step();
    const id = window.setInterval(() => void step(), AUTO_TICK_MS);
    return () => window.clearInterval(id);
  }, [auto, step]);

  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'end' });
  }, [combat?.reports.length, combat?.codeError]);

  // Stop auto-tick if the fight goes away (e.g. after a reset).
  useEffect(() => {
    if (!fighting) setAuto(false);
  }, [fighting]);

  const apply = async () => {
    if (auto) return;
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
        if (combat?.codeError) setCombat({ ...combat, codeError: null });
      } else playError();
    } catch (err) {
      setApplyMsg({ ok: false, lines: [String(err instanceof Error ? err.message : err)] });
    } finally {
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
                  <button className="btn-ghost" onClick={() => setAuto(false)} disabled={!auto} title="Pause">
                    ❚❚ Pause
                  </button>
                  <button className="btn-ghost" onClick={() => void step()} disabled={auto || busy} title="Run exactly one tick">
                    ▶| Step Tick (+1)
                  </button>
                  <button
                    className={`btn ${auto ? 'bg-warn/20 text-warn' : 'btn-primary'}`}
                    onClick={() => setAuto((a) => !a)}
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
        />
        <div className="panel flex min-h-[200px] flex-1 flex-col">
          <div className="panel-header">
            <span className="panel-title">Tick Breakdown</span>
            {over && combat && (
              <span className={`font-mono text-[11px] ${combat.status === 'victory' ? 'text-ok' : 'text-warn'}`}>
                {combat.status === 'victory' ? `Victory · +${encounter.reward.isk} ISK +${encounter.reward.xp} XP` : 'Emergency warp · hull patched to 50%'}
                {settled ? '' : '…'}
              </span>
            )}
          </div>
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3 font-mono text-[12px]" aria-live="polite">
            {!combat && (
              <p className="text-slate-500">
                Pick an encounter and press Engage. Each tick runs allocate_power, then select_action, then the enemy acts. Step one tick at a
                time to see exactly what your code did.
              </p>
            )}
            {combat?.status === 'ready' && combat.reports.length === 0 && (
              <p className="text-slate-400">
                {encounter.name} on scan. Press <span className="text-slate-200">Step Tick</span> or <span className="text-slate-200">Auto-Tick</span>.
              </p>
            )}
            {combat?.reports.map((r) => (
              <div key={r.tick} className="animate-rise">
                <div className={reportTone(r)}>{r.summary}</div>
                {r.notes.map((n, i) => (
                  <div key={i} className="pl-4 text-[11px] text-warn/90">
                    ↳ {n}
                  </div>
                ))}
              </div>
            ))}
            {combat?.codeError && (
              <div className="rounded border border-alert/40 bg-alert/10 p-2">
                <div className="font-semibold text-alert">{combat.codeError.title}</div>
                {combat.codeError.lines.map((l, i) => (
                  <div key={i} className="whitespace-pre-wrap text-slate-300">
                    {l}
                  </div>
                ))}
                <div className="mt-1 text-aura">Fix the code, press Apply, then Step again. The tick did not advance.</div>
              </div>
            )}
            <div ref={logEnd} />
          </div>
        </div>
      </section>
    </div>
  );
}
