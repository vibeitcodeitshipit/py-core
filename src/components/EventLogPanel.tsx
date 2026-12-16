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
