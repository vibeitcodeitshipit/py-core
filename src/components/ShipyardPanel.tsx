import { missingRequirements, shipClassFor, UPGRADES } from '../data/upgrades';
import { playError, playSuccess } from '../engine/soundEffects';
import { useGameStore } from '../store/useGameStore';
import type { ShipState, Upgrade } from '../types/game';

/** "Before → after" lines so the player sees exactly what an upgrade changes. */
function previewChanges(u: Upgrade, ship: ShipState): { label: string; from: string; to: string }[] {
  const rows: { label: string; from: string; to: string }[] = [];
  const fx = u.effects;
  if (fx.navOnline !== undefined && fx.navOnline !== ship.navOnline)
    rows.push({ label: 'Navigation', from: ship.navOnline ? 'ONLINE' : 'OFFLINE', to: fx.navOnline ? 'ONLINE' : 'OFFLINE' });
  if (fx.hudEnhanced !== undefined && fx.hudEnhanced !== ship.hudEnhanced)
    rows.push({ label: 'HUD', from: ship.hudEnhanced ? 'Enhanced' : 'Standard', to: fx.hudEnhanced ? 'Enhanced' : 'Standard' });

  const maxHull = Math.max(ship.maxHull + (fx.maxHullBoost ?? 0), fx.setMaxHull ?? 0);
  if (maxHull !== ship.maxHull) rows.push({ label: 'Max hull', from: `${ship.maxHull}`, to: `${maxHull}` });
  const hull = fx.fullRepair ? maxHull : Math.min(maxHull, ship.hull + (fx.hullRepair ?? 0));
  if (hull !== ship.hull) rows.push({ label: 'Hull', from: `${ship.hull}/${ship.maxHull}`, to: `${hull}/${maxHull}` });

  const maxCap = Math.max(ship.maxCapacitor + (fx.maxCapacitorBoost ?? 0), fx.setMaxCapacitor ?? 0);
  if (maxCap !== ship.maxCapacitor) rows.push({ label: 'Max capacitor', from: `${ship.maxCapacitor}`, to: `${maxCap}` });
  const cap = fx.capacitorRefill ? maxCap : Math.min(maxCap, ship.capacitor + (fx.capacitorBoost ?? 0));
  if (cap !== ship.capacitor) rows.push({ label: 'Capacitor', from: `${ship.capacitor}/${ship.maxCapacitor}`, to: `${cap}/${maxCap}` });

  if (fx.dpsBoost) rows.push({ label: 'Weapons', from: `${ship.dps} DPS`, to: `${ship.dps + fx.dpsBoost} DPS` });
  return rows;
}

export default function ShipyardPanel() {
  const isk = useGameStore((s) => s.pilot.isk);
  const owned = useGameStore((s) => s.ownedUpgrades);
  const ship = useGameStore((s) => s.ship);
  const purchaseUpgrade = useGameStore((s) => s.purchaseUpgrade);
  const addLog = useGameStore((s) => s.addLog);

  const buy = (u: Upgrade) => {
    const classBefore = shipClassFor(owned);
    const res = purchaseUpgrade(u.id);
    if (res.ok) {
      const classAfter = shipClassFor([...owned, u.id]);
      playSuccess();
      addLog('success', `Installed ${u.name} on ${ship.name}.`, [
        `-${u.price} ISK`,
        ...u.effectsSummary.map((e) => `✓ ${e}`),
        ...(u.effects.hudEnhanced ? ['Enhanced Telemetry is now live on the ship panel.'] : []),
        ...(u.effects.dpsBoost ? ['Weapons are now live on the ship panel.'] : []),
      ]);
      if (classAfter.tier > classBefore.tier) {
        addLog('success', `Ship class promoted: ${classAfter.title}`, [`${ship.name} is no longer ${/^[AEIOU]/i.test(classBefore.short) ? 'an' : 'a'} ${classBefore.short}.`]);
      }
    } else if (res.reason === 'insufficient_isk') {
      playError();
      addLog('warn', `Not enough ISK for ${u.name}.`, [`Need ${u.price} ISK, you have ${isk}.`, 'Clear a mission to earn more.']);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <span className="panel-title">
          Shipyard <span className="text-slate-500">· {owned.length}/{UPGRADES.length} fitted</span>
        </span>
        <span className="font-mono text-xs text-isk">{isk.toLocaleString()} ISK</span>
      </div>
      <div className="space-y-3 p-3">
        {UPGRADES.map((u) => {
          const isOwned = owned.includes(u.id);
          const short = u.price - isk;
          const affordable = short <= 0;
          const missing = missingRequirements(u, owned);
          const locked = missing.length > 0;
          const changes = previewChanges(u, ship);
          const classNow = shipClassFor(owned);
          const classNext = shipClassFor([...owned, u.id]);
          if (classNext.tier > classNow.tier) changes.push({ label: 'Ship class', from: classNow.short, to: classNext.short });
          const endgame = Boolean(u.requires?.length);
          return (
            <div
              key={u.id}
              className={`rounded-md border p-3 transition-colors ${
                isOwned
                  ? 'border-ok/50 bg-ok/5 shadow-glow-ok'
                  : endgame
                    ? 'border-fuchsia-400/50 bg-fuchsia-400/[0.05]'
                    : affordable
                      ? 'border-aura/50 bg-hull-800/60 shadow-glow'
                      : 'border-hull-600 bg-hull-800/60'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500">
                    Slot: {u.slot}
                    {endgame && <span className="ml-2 text-fuchsia-300">· Endgame</span>}
                  </div>
                  <h3 className="font-semibold text-slate-100">{u.name}</h3>
                </div>
                <div className="whitespace-nowrap font-mono text-sm font-semibold text-isk">{u.price.toLocaleString()} ISK</div>
              </div>
              <p className="mt-1.5 text-sm text-slate-400">{u.description}</p>

              {isOwned ? (
                <ul className="mt-2 space-y-0.5">
                  {u.effectsSummary.map((e) => (
                    <li key={e} className="font-mono text-[12px] text-ok">
                      ✓ {e}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mt-2 rounded border border-hull-600 bg-hull-900/70 p-2">
                  <div className="mb-1 font-mono text-[9px] uppercase tracking-[0.2em] text-slate-500">On install</div>
                  {changes.map((c) => (
                    <div key={c.label} className="flex items-center justify-between font-mono text-[12px]">
                      <span className="text-slate-400">{c.label}</span>
                      <span>
                        <span className="text-slate-500">{c.from}</span>
                        <span className="mx-1.5 text-slate-600">→</span>
                        <span className="font-semibold text-aura">{c.to}</span>
                      </span>
                    </div>
                  ))}
                  {u.effects.hudEnhanced && !ship.hudEnhanced && (
                    <div className="mt-1 font-mono text-[11px] text-aura">+ Unlocks Enhanced Telemetry readouts</div>
                  )}
                </div>
              )}

              <div className="mt-3">
                {isOwned ? (
                  <div className="rounded bg-ok/15 py-1.5 text-center font-mono text-xs font-semibold uppercase tracking-widest text-ok">
                    ✓ Installed
                  </div>
                ) : locked ? (
                  <div className="rounded border border-dashed border-hull-600 px-2 py-1.5 text-center font-mono text-[11px] text-slate-400">
                    🔒 Fit these first: {missing.map((m) => m.name).join(', ')}
                    <div className="mt-0.5 text-slate-600">
                      {(u.requires?.length ?? 0) - missing.length}/{u.requires?.length} modules fitted
                    </div>
                  </div>
                ) : (
                  <>
                    <button className="btn-primary w-full" onClick={() => buy(u)} disabled={!affordable}>
                      {affordable ? `Buy and install · ${u.price} ISK` : 'Not enough ISK'}
                    </button>
                    {!affordable && (
                      <div className="mt-2">
                        <div className="h-1.5 overflow-hidden rounded-full bg-hull-700">
                          <div className="h-full rounded-full bg-isk/70" style={{ width: `${Math.min(100, (isk / u.price) * 100)}%` }} />
                        </div>
                        <p className="mt-1 text-center font-mono text-[11px] text-slate-500">
                          {isk}/{u.price} ISK · clear a mission to earn the other {short}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
