// Sector Ops: repeatable income runs between missions and fights.
// Mining runs the player's refine_ore() on a 3-node asteroid sweep; salvage scans a derelict.

import { useEffect, useReducer, useRef, useState } from 'react';
import {
  MINING_COST,
  MINING_DURATION_MS,
  OPS_STARTER_CODE,
  SALVAGE_COST,
  STATION_FEE,
  miningIsk,
  planMiningRun,
  rollSalvage,
  testRefine,
} from '../engine/sectorOps';
import { playClick, playError, playSuccess } from '../engine/soundEffects';
import { playerStatsFromShip } from '../engine/combatSim';
import { useGameStore } from '../store/useGameStore';
import type { OpsAnimation } from '../types/game';
import PyEditor from './PyEditor';
import ShipCutawayView from './ShipCutawayView';

interface OpsLogLine {
  id: number;
  tone: 'ok' | 'warn' | 'alert' | 'info';
  text: string;
  sub?: string[];
}

// Module-level so a run keeps animating and paying out if you switch tabs mid-run.
let currentRun: OpsAnimation | null = null;
let opsLog: OpsLogLine[] = [];
let logId = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
function pushLog(line: Omit<OpsLogLine, 'id'>) {
  opsLog = [...opsLog.slice(-40), { ...line, id: ++logId }];
  notify();
}
function setRun(run: OpsAnimation | null) {
  currentRun = run;
  notify();
}

const TONE: Record<OpsLogLine['tone'], string> = { ok: 'text-ok', warn: 'text-warn', alert: 'text-alert', info: 'text-slate-300' };

export default function SectorOpsPanel() {
  const ship = useGameStore((s) => s.ship);
  const owned = useGameStore((s) => s.ownedUpgrades);
  const isk = useGameStore((s) => s.pilot.isk);
  const opsCode = useGameStore((s) => s.opsCode);
  const record = useGameStore((s) => s.opsRecord);
  const inFight = useGameStore((s) => s.combat?.status === 'active' || s.combat?.status === 'ready');
  const { setOpsCode, spendCapacitor, grantOpsReward, stationService, addLog } = useGameStore.getState();

  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [planning, setPlanning] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listeners.add(rerender);
    return () => {
      listeners.delete(rerender);
    };
  }, []);
  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'end' });
  }, [opsLog.length]);

  const running = Boolean(currentRun) || planning;
  const blocked = running || inFight;
  const idle = playerStatsFromShip(ship, owned);
  const fee = isk < STATION_FEE ? 0 : STATION_FEE;
  const topped = ship.hull >= ship.maxHull && ship.capacitor >= ship.maxCapacitor;

  const launchMining = async () => {
    if (blocked) return;
    if (ship.capacitor < MINING_COST) {
      playError();
      pushLog({
        tone: 'alert',
        text: `Not enough capacitor: mining needs ${MINING_COST} GJ, you have ${ship.capacitor}.`,
        sub: ['Dock at the station to recharge.'],
      });
      return;
    }
    playClick();
    setPlanning(true);
    try {
      const plan = await planMiningRun(useGameStore.getState().opsCode, useGameStore.getState().ship);
      if (!plan.ok || plan.error) {
        playError();
        pushLog({ tone: 'alert', text: plan.error?.title ?? 'Mining run aborted.', sub: plan.error?.lines });
        addLog('error', plan.error?.title ?? 'Mining run aborted.', plan.error?.lines);
        return;
      }
      if (!spendCapacitor(MINING_COST)) {
        playError();
        pushLog({ tone: 'alert', text: 'Capacitor dropped below the run cost. Run cancelled.' });
        return;
      }
      setRun({ kind: 'mining', start: performance.now(), duration: MINING_DURATION_MS, clean: true });
      pushLog({
        tone: 'info',
        text: `Mining sweep launched (-${MINING_COST} capacitor). Nodes: ${plan.nodes.map((n) => `[${n.join(', ')}]`).join(' ')}`,
      });
      window.setTimeout(() => {
        grantOpsReward({ kind: 'mining', isk: plan.isk, xp: 0, ore: plan.total });
        setRun(null);
        playSuccess();
        const lines = [
          ...plan.refined.map((r, i) => `Node ${i + 1}: refine_ore → ${r} ore`),
          `+${plan.isk} ISK · +${plan.total} ore to the hold`,
          ...plan.notes,
        ];
        pushLog({ tone: 'ok', text: `Mining run complete: ${plan.total} ore refined, +${plan.isk} ISK.`, sub: lines });
        addLog('success', `Mining run complete: +${plan.isk} ISK.`, lines);
      }, MINING_DURATION_MS);
    } finally {
      setPlanning(false);
    }
  };

  const launchSalvage = () => {
    if (blocked) return;
    if (ship.capacitor < SALVAGE_COST) {
      playError();
      pushLog({
        tone: 'alert',
        text: `Not enough capacitor: salvage needs ${SALVAGE_COST} GJ, you have ${ship.capacitor}.`,
        sub: ['Dock at the station to recharge.'],
      });
      return;
    }
    if (!spendCapacitor(SALVAGE_COST)) return;
    playClick();
    const roll = rollSalvage(ship);
    setRun({ kind: 'salvage', start: performance.now(), duration: roll.duration, clean: ship.hudEnhanced });
    pushLog({
      tone: 'info',
      text: `Salvage scan started (-${SALVAGE_COST} capacitor). ${ship.hudEnhanced ? 'HUD+ locks a clean scan.' : 'No HUD+: the scan is slow and noisy.'}`,
    });
    window.setTimeout(() => {
      grantOpsReward({ kind: 'salvage', isk: roll.isk, xp: roll.xp, ore: 0 });
      setRun(null);
      playSuccess();
      const lines = [`Recovered ${roll.find}.`, `+${roll.isk} ISK · +${roll.xp} XP · no hull damage`];
      pushLog({ tone: 'ok', text: `Salvage complete: +${roll.isk} ISK, +${roll.xp} XP.`, sub: lines });
      addLog('success', `Salvage complete: +${roll.isk} ISK, +${roll.xp} XP.`, lines);
    }, roll.duration);
  };

  const dock = () => {
    if (running) return;
    const paid = stationService();
    playSuccess();
    const text =
      paid > 0
        ? `Docked: hull and capacitor topped off for ${paid} ISK.`
        : 'Docked: low funds, so the station crew topped you off for free.';
    pushLog({ tone: 'ok', text });
    addLog('success', text);
  };

  const test = async () => {
    setTestMsg(null);
    const res = await testRefine(opsCode);
    setTestMsg(res);
    if (res.ok) playSuccess();
    else playError();
  };

  const hudLabel = ship.hudEnhanced ? 'HUD+ online' : 'no HUD+';

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
      <section className="flex min-h-0 flex-col gap-3 lg:col-span-4">
        <div className="panel">
          <div className="panel-header">
            <span className="panel-title">Sector Ops</span>
            <span className="font-mono text-[11px] text-slate-500">
              {record.miningRuns} mined · {record.salvageRuns} salvaged
            </span>
          </div>
          <div className="space-y-2 p-3">
            <div className="flex items-center justify-between font-mono text-[11px] text-slate-400">
              <span>
                Capacitor <span className={ship.capacitor < MINING_COST ? 'text-warn' : 'text-aura'}>{ship.capacitor}</span>/
                {ship.maxCapacitor} · Hull {ship.hull}/{ship.maxHull}
              </span>
              <span>Ore {ship.oreHold}</span>
            </div>

            <OpsCard
              title="Asteroid Belt Mining Run"
              blurb="Sweep 3 rock nodes. Your refine_ore() decides how much ore you keep."
              cost={MINING_COST}
              reward={`+${miningIsk(ship)} ISK`}
              detail={`150–350 ISK, scales with DPS ${ship.dps} and ${hudLabel}`}
              disabled={blocked || ship.capacitor < MINING_COST}
              onClick={() => void launchMining()}
              tone="isk"
            />
            <OpsCard
              title="Derelict Salvage Scan"
              blurb={ship.hudEnhanced ? 'HUD+ gives a fast, clean scan.' : 'Works without HUD+, but slower and leaner.'}
              cost={SALVAGE_COST}
              reward={ship.hudEnhanced ? '+180–250 ISK' : '+120–190 ISK'}
              detail={`${ship.hudEnhanced ? '+20–30' : '+10–20'} XP · no hull risk · ${ship.hudEnhanced ? '1.8 s' : '3.2 s'}`}
              disabled={blocked || ship.capacitor < SALVAGE_COST}
              onClick={launchSalvage}
              tone="aura"
            />
            {inFight && <p className="font-mono text-[11px] text-warn">Finish or break off your fight in Tactical Combat first.</p>}

            <button
              className="flex w-full items-center justify-between rounded-md border border-ok/40 px-3 py-2 text-left text-sm text-ok hover:bg-ok/10 disabled:cursor-not-allowed disabled:opacity-40"
              disabled={running || topped}
              onClick={dock}
              title="Tops off hull and capacitor"
            >
              <span className="font-semibold">Repair &amp; Recharge at Station</span>
              <span className="font-mono text-[11px]">
                {topped ? 'already full' : fee === 0 ? 'FREE (low funds)' : `${STATION_FEE} ISK`}
              </span>
            </button>
          </div>
        </div>

        <div className="panel flex min-h-[300px] flex-1 flex-col">
          <div className="panel-header">
            <span className="panel-title">Refinery Code</span>
            <span className="font-mono text-[10px] uppercase tracking-widest text-slate-500">refine_ore(yield_list)</span>
          </div>
          <div className="relative min-h-[200px] flex-1 bg-[#0b111b]">
            <PyEditor value={opsCode} onChange={setOpsCode} onSubmit={() => void test()} path="refinery.py" ariaLabel="Refinery code" />
          </div>
          {testMsg && (
            <div className={`border-t border-hull-600/70 px-3 py-2 font-mono text-[11px] ${testMsg.ok ? 'text-ok' : 'text-alert'}`}>
              {testMsg.lines.map((l, i) => (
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
                setOpsCode(OPS_STARTER_CODE);
                setTestMsg(null);
              }}
            >
              Reset to default
            </button>
            <button className="btn-primary" onClick={() => void test()} title="Try refine_ore on a sample node (Ctrl/Cmd+Enter)">
              Test refine_ore
            </button>
          </div>
        </div>
      </section>

      <section className="flex min-h-0 flex-col gap-3 lg:col-span-8">
        <ShipCutawayView
          combat={null}
          encounter={null}
          idleShip={{ ...idle, power: { weapons: 0, shields: 0, helm: 0 } }}
          shipName={ship.name}
          opsRun={currentRun}
        />
        <div className="panel flex min-h-[200px] flex-1 flex-col">
          <div className="panel-header">
            <span className="panel-title">Ops Log</span>
            <span className="font-mono text-[11px] text-isk">{record.iskEarned} ISK earned from ops</span>
          </div>
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3 font-mono text-[12px]" aria-live="polite">
            {opsLog.length === 0 && (
              <p className="text-slate-500">
                Pick a run. Mining calls your refine_ore() once per asteroid node with a list of chunk sizes, so you can change the rules
                and watch the result. If refine_ore crashes, the run aborts and no capacitor is spent.
              </p>
            )}
            {planning && <p className="text-slate-400">Running refine_ore on the belt…</p>}
            {opsLog.map((l) => (
              <div key={l.id} className="animate-rise">
                <div className={TONE[l.tone]}>{l.text}</div>
                {l.sub?.map((s, i) => (
                  <div key={i} className="pl-4 text-[11px] text-slate-400">
                    ↳ {s}
                  </div>
                ))}
              </div>
            ))}
            <div ref={logEnd} />
          </div>
        </div>
      </section>
    </div>
  );
}

function OpsCard(props: {
  title: string;
  blurb: string;
  cost: number;
  reward: string;
  detail: string;
  disabled: boolean;
  onClick: () => void;
  tone: 'isk' | 'aura';
}) {
  return (
    <button
      onClick={props.onClick}
      disabled={props.disabled}
      className={`flex w-full flex-col gap-1 rounded-md border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        props.tone === 'isk' ? 'border-isk/40 hover:bg-isk/[0.06]' : 'border-aura/40 hover:bg-aura/[0.06]'
      }`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-100">{props.title}</span>
        <span className="whitespace-nowrap font-mono text-[11px] text-isk">{props.reward}</span>
      </span>
      <span className="text-[11px] text-slate-400">{props.blurb}</span>
      <span className="flex justify-between font-mono text-[10px] text-slate-500">
        <span>{props.detail}</span>
        <span className="text-warn">-{props.cost} cap</span>
      </span>
    </button>
  );
}
