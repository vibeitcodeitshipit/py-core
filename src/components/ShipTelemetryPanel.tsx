import { useEffect, useRef, useState } from 'react';
import { MISSIONS } from '../data/missions';
import { SHIP_CLASS_TIERS, shipClassFor } from '../data/upgrades';
import { useGameStore } from '../store/useGameStore';

/** True for ~`ms` after `value` changes (skips the first render). */
function usePulse(value: unknown, ms = 1200): boolean {
  const first = useRef(true);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setOn(true);
    const t = window.setTimeout(() => setOn(false), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return on;
}

function Bar({ label, value, max, color, showPct }: { label: string; value: number; max: number; color: string; showPct: boolean }) {
  const pct = Math.round((value / max) * 100);
  const flash = usePulse(value);
  return (
    <div className={`rounded-md px-2 py-1.5 ${flash ? 'animate-flash' : ''}`}>
      <div className="mb-1 flex items-baseline justify-between font-mono text-xs">
        <span className="uppercase tracking-widest text-slate-400">{label}</span>
        <span className="tabular-nums text-slate-200">
          {value}/{max}
          {showPct && <span className="ml-2 text-aura">{pct}%</span>}
        </span>
      </div>
      <div
        className="h-2.5 overflow-hidden rounded-full bg-hull-700"
        role="meter"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={max}
      >
        <div className={`h-full rounded-full transition-[width] duration-700 ease-out ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

type PillTone = 'off' | 'on' | 'boost';

function StatusPill({ label, state, tone }: { label: string; state: string; tone: PillTone }) {
  const flash = usePulse(state);
  const toneCls =
    tone === 'boost'
      ? 'border-aura/60 bg-aura/10 text-aura'
      : tone === 'on'
        ? 'border-ok/50 bg-ok/10 text-ok'
        : 'border-hull-600 bg-hull-800/70 text-slate-500';
  const dot = tone === 'boost' ? 'bg-aura shadow-[0_0_8px_#22d3ee]' : tone === 'on' ? 'bg-ok shadow-[0_0_8px_#34d399]' : 'bg-slate-600';
  return (
    <div className={`flex flex-col gap-0.5 rounded-md border px-2 py-1.5 ${toneCls} ${flash ? 'animate-flash' : ''}`}>
      <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-slate-400">{label}</span>
      <span className="flex items-center gap-1.5 font-mono text-[11px] font-semibold">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
        {state}
      </span>
    </div>
  );
}

function Readout({ label, value, tone = 'text-slate-200' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded border border-aura/15 bg-hull-800/70 px-2 py-1.5">
      <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-slate-500">{label}</div>
      <div className={`font-mono text-xs font-semibold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}

const CLASS_TEXT = ['text-slate-300', 'text-aura', 'text-isk', 'text-fuchsia-300'] as const;
const CLASS_BAR = ['bg-slate-500', 'bg-aura', 'bg-isk', 'bg-fuchsia-400'] as const;

export default function ShipTelemetryPanel() {
  const ship = useGameStore((s) => s.ship);
  const cleared = useGameStore((s) => s.completedMissions.length);
  const upgradePulse = useGameStore((s) => s.upgradePulse);
  const shipClass = shipClassFor(useGameStore((s) => s.ownedUpgrades));
  const promoted = usePulse(shipClass.tier, 4000);
  const installed = usePulse(upgradePulse, 3500);

  const hullPct = Math.round((ship.hull / ship.maxHull) * 100);
  const capPct = Math.round((ship.capacitor / ship.maxCapacitor) * 100);
  const hullColor = hullPct >= 70 ? 'bg-ok' : hullPct >= 40 ? 'bg-warn' : 'bg-alert';
  const navState = ship.navOnline && ship.hudEnhanced ? 'NAV + HUD+' : ship.navOnline ? 'NAV ONLINE' : 'OFFLINE';
  const navTone: PillTone = ship.navOnline && ship.hudEnhanced ? 'boost' : ship.navOnline ? 'on' : 'off';
  const cargoUnits = Object.values(ship.cargo).reduce((a, b) => a + b, 0);

  return (
    <div className={`panel shrink-0 transition-shadow duration-500 ${ship.hudEnhanced ? 'shadow-glow' : ''}`}>
      <div className="panel-header">
        <span className="panel-title">Ship Telemetry</span>
        {ship.hudEnhanced ? (
          <span className="rounded border border-aura/50 bg-aura/10 px-1.5 py-px font-mono text-[10px] uppercase tracking-widest text-aura">
            HUD+ Enhanced
          </span>
        ) : (
          <span className="font-mono text-[10px] uppercase tracking-widest text-slate-600">Standard HUD</span>
        )}
      </div>

      {installed && (
        <div className="animate-rise border-b border-aura/30 bg-aura/10 px-4 py-1.5 text-center font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-aura">
          ▲ Upgrade installed
        </div>
      )}

      <div
        className={`flex items-center justify-between border-b px-4 py-2 ${
          shipClass.tier === 3
            ? 'border-fuchsia-400/40 bg-fuchsia-400/[0.07]'
            : shipClass.tier === 2
              ? 'border-isk/30 bg-isk/[0.06]'
              : shipClass.tier === 1 ? 'border-aura/20 bg-aura/[0.04]' : 'border-hull-600/70'
        } ${promoted ? 'animate-flash' : ''}`}
      >
        <div>
          <div className="font-mono text-[9px] uppercase tracking-[0.2em] text-slate-500">Ship class</div>
          <div className={`text-sm font-bold ${CLASS_TEXT[shipClass.tier]}`}>
            {shipClass.title}
          </div>
        </div>
        <div className="flex gap-1" aria-label={`Class tier ${shipClass.tier + 1} of ${SHIP_CLASS_TIERS}`}>
          {Array.from({ length: SHIP_CLASS_TIERS }, (_, t) => (
            <span key={t} className={`h-2 w-4 rounded-sm ${t <= shipClass.tier ? CLASS_BAR[shipClass.tier] : 'bg-hull-700'}`} />
          ))}
        </div>
      </div>
      {promoted && shipClass.tier > 0 && (
        <div
          className={`animate-rise border-b px-4 py-1.5 text-center font-mono text-[11px] font-semibold uppercase tracking-[0.2em] ${
            shipClass.tier === 3 ? 'border-fuchsia-400/40 bg-fuchsia-400/10 text-fuchsia-300' : 'border-isk/30 bg-isk/10 text-isk'
          }`}
        >
          ★ Class promoted: {shipClass.short}
        </div>
      )}

      <div className="space-y-1 p-2">
        <Bar label="Hull" value={ship.hull} max={ship.maxHull} color={hullColor} showPct={ship.hudEnhanced} />
        <Bar label="Capacitor" value={ship.capacitor} max={ship.maxCapacitor} color="bg-sky-400" showPct={ship.hudEnhanced} />

        <div className="grid grid-cols-2 gap-1.5 px-2 pb-1 pt-2">
          <StatusPill label="Reactor" state={ship.reactorPower > 0 ? `${ship.reactorPower}%` : 'COLD'} tone={ship.reactorPower > 0 ? 'on' : 'off'} />
          <StatusPill label="Shields" state={ship.shieldsOnline ? 'ONLINE' : 'OFFLINE'} tone={ship.shieldsOnline ? 'on' : 'off'} />
          <StatusPill label="Nav & HUD" state={navState} tone={navTone} />
          <StatusPill label="Weapons" state={ship.dps > 0 ? `ARMED · ${ship.dps} DPS` : 'UNARMED'} tone={ship.dps > 0 ? 'boost' : 'off'} />
        </div>

        {ship.hudEnhanced ? (
          <section className={`mx-2 mb-1 mt-2 rounded-md border border-aura/30 bg-aura/[0.04] p-2 ${installed ? 'animate-flash' : ''}`}>
            <h4 className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-aura">Enhanced Telemetry</h4>
            <div className="grid grid-cols-2 gap-1.5">
              <Readout
                label="Hull integrity"
                value={`${hullPct}% ${hullPct >= 70 ? 'STABLE' : 'BREACHED'}`}
                tone={hullPct >= 70 ? 'text-ok' : 'text-warn'}
              />
              <Readout label="Capacitor" value={`${capPct}% ${capPct < 30 ? 'LOW' : 'OK'}`} tone={capPct < 30 ? 'text-warn' : 'text-ok'} />
              <Readout label="Reactor output" value={`${ship.reactorPower} MW`} tone="text-isk" />
              <Readout
                label="Threat / evasion"
                value={ship.threatLevel === null ? 'NO CONTACT' : `${ship.threatLevel}/10 · ${ship.evasiveManeuvers ? 'ARMED' : 'STANDBY'}`}
                tone={ship.threatLevel !== null && ship.threatLevel >= 5 ? 'text-alert' : 'text-slate-200'}
              />
              <Readout label="Ore hold" value={`${ship.oreHold} units`} />
              <Readout label="Cargo" value={cargoUnits ? `${cargoUnits} units` : 'EMPTY'} />
              <Readout
                label="Weapon"
                value={ship.dps > 0 ? `Pulse laser · ${ship.dps} DPS` : 'NONE FITTED'}
                tone={ship.dps > 0 ? 'text-alert' : 'text-slate-500'}
              />
              <Readout
                label="Subroutines"
                value={ship.subroutines.length ? `${ship.subroutines.length} loaded` : 'NONE'}
                tone={ship.subroutines.length ? 'text-aura' : 'text-slate-500'}
              />
              <div className="col-span-2">
                <Readout label="Missions cleared" value={`${cleared}/${MISSIONS.length}`} tone="text-aura" />
              </div>
            </div>
          </section>
        ) : (
          <div className="mx-2 mb-1 mt-2 rounded-md border border-dashed border-hull-600 px-3 py-2 text-center font-mono text-[11px] text-slate-500">
            🔒 Enhanced Telemetry offline. Install <span className="text-slate-300">Basic Thrusters &amp; HUD</span> in the Shipyard.
          </div>
        )}
      </div>
    </div>
  );
}
