import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { today, yesterday } from '../data/drills';
import { MISSIONS } from '../data/missions';
import { shipClassFor } from '../data/upgrades';
import { getPythonStatus, onPythonStatus } from '../engine/pythonRunner';
import { isSoundEnabled, playError, playSuccess, setSoundEnabled, subscribeSound } from '../engine/soundEffects';
import { exportSave, importSave } from '../store/saveTransfer';
import { useGameStore } from '../store/useGameStore';
import type { PythonStatus } from '../types/game';

const STATUS_STYLE: Record<PythonStatus, { label: string; dot: string }> = {
  idle: { label: 'Python core idle', dot: 'bg-slate-500' },
  loading: { label: 'Booting Python core…', dot: 'bg-warn animate-pulse' },
  ready: { label: 'Python core ready', dot: 'bg-ok' },
  failed: { label: 'Python core offline', dot: 'bg-alert' },
};

const CLASS_BADGE = [
  'text-slate-500',
  'border border-aura/40 text-aura',
  'border border-isk/50 bg-isk/10 text-isk',
  'border border-fuchsia-400/60 bg-fuchsia-400/10 text-fuchsia-300',
] as const;

function usePythonStatus(): PythonStatus {
  const [status, setStatus] = useState<PythonStatus>(getPythonStatus());
  useEffect(() => onPythonStatus(setStatus), []);
  return status;
}

function MissionStrip() {
  const completed = useGameStore((s) => s.completedMissions);
  const done = MISSIONS.filter((m) => completed.includes(m.id)).length;
  return (
    <div className="flex items-center gap-2" title={`${done} of ${MISSIONS.length} missions cleared`}>
      <div className="flex gap-0.5" role="progressbar" aria-label="Missions cleared" aria-valuenow={done} aria-valuemin={0} aria-valuemax={MISSIONS.length}>
        {MISSIONS.map((m) => {
          const isDone = completed.includes(m.id);
          return (
            <span
              key={m.id}
              title={`${m.code}: ${m.title}${isDone ? ' ✓' : ''}`}
              className={`h-2.5 w-4 rounded-[2px] transition-colors duration-500 ${isDone ? 'bg-ok shadow-[0_0_6px_rgba(52,211,153,0.6)]' : 'bg-hull-600'}`}
            />
          );
        })}
      </div>
      <span className="font-mono text-[11px] tabular-nums text-slate-400">
        <span className={done === MISSIONS.length ? 'text-ok' : 'text-slate-200'}>{done}</span>/{MISSIONS.length} missions
      </span>
    </div>
  );
}

function SmallButton({ children, onClick, title, active }: { children: React.ReactNode; onClick: () => void; title: string; active?: boolean }) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={`rounded px-2 py-1 font-mono text-[11px] uppercase tracking-widest transition-colors ${
        active ? 'text-aura hover:text-cyan-300' : 'text-slate-500 hover:text-slate-300'
      }`}
    >
      {children}
    </button>
  );
}

export default function TopBar() {
  const ship = useGameStore((s) => s.ship);
  const pilot = useGameStore((s) => s.pilot);
  const owned = useGameStore((s) => s.ownedUpgrades);
  const drillsCleared = useGameStore((s) => s.drillsCleared);
  const streakDays = useGameStore((s) => s.streakDays);
  const lastDrillDay = useGameStore((s) => s.lastDrillDay);
  const resetGame = useGameStore((s) => s.resetGame);
  const addLog = useGameStore((s) => s.addLog);
  const status = usePythonStatus();
  const sound = useSyncExternalStore(subscribeSound, isSoundEnabled);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const shipClass = shipClassFor(owned);
  // A streak only counts if the last drill was today or yesterday.
  const streak = lastDrillDay === today() || lastDrillDay === yesterday() ? streakDays : 0;

  useEffect(() => {
    if (!confirmReset) return;
    const t = window.setTimeout(() => setConfirmReset(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirmReset]);

  const onExport = () => {
    exportSave();
    addLog('system', 'Save exported as py-core-save.json.', ['Keep it somewhere safe. Import it in any browser to continue.']);
  };

  const onImportFile = async (file: File | undefined) => {
    if (!file) return;
    const res = await importSave(await file.text());
    if (res.ok) {
      playSuccess();
      addLog('success', `Save imported from ${file.name}.`, [`${res.isk.toLocaleString()} ISK · ${res.xp.toLocaleString()} XP · ${res.missions} missions cleared`]);
    } else {
      playError();
      addLog('error', 'Save not imported. Your current progress is unchanged.', [res.reason]);
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const st = STATUS_STYLE[status];

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-hull-600/70 bg-hull-900/90 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="font-mono text-sm font-bold tracking-[0.2em] text-slate-100">
          NEW EDEN <span className="text-aura">//</span> PY-CORE
        </div>
        <div className="hidden h-5 w-px bg-hull-600 sm:block" />
        <div className="text-sm text-slate-300">
          <span className="font-semibold text-slate-100">{ship.name}</span>
          <span
            key={shipClass.tier}
            className={`ml-2 inline-block animate-rise rounded px-1.5 py-px font-mono text-[11px] uppercase tracking-widest ${CLASS_BADGE[shipClass.tier]}`}
            title="Ship class: install Shipyard modules to promote it"
          >
            {shipClass.title}
          </span>
          {ship.hudEnhanced && <span className="ml-2 rounded border border-aura/40 px-1.5 py-px font-mono text-[10px] text-aura">HUD+</span>}
        </div>
        <div className="hidden h-5 w-px bg-hull-600 md:block" />
        <MissionStrip />
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-sm">
        <div className="flex items-center gap-2 text-xs text-slate-400" title={st.label}>
          <span className={`h-2 w-2 rounded-full ${st.dot}`} />
          <span className="hidden xl:inline">{st.label}</span>
        </div>
        <Stat label="ISK" value={pilot.isk.toLocaleString()} className="text-isk" />
        <Stat label="XP" value={pilot.xp.toLocaleString()} className="text-aura" />
        <div
          className="flex items-baseline gap-1.5 rounded-md border border-hull-600/70 bg-hull-800 px-2.5 py-1"
          title={`Daily streak: ${streak} day${streak === 1 ? '' : 's'} in a row with a Quick Drill. Drills cleared: ${drillsCleared}.`}
        >
          <span className={streak > 0 ? 'text-warn' : 'text-slate-600'} aria-hidden>
            🔥
          </span>
          <span key={`s${streak}`} className={`animate-rise font-semibold tabular-nums ${streak > 0 ? 'text-warn' : 'text-slate-500'}`}>
            {streak}d
          </span>
          <span className="text-[10px] text-slate-600">·</span>
          <span key={`d${drillsCleared}`} className="animate-rise font-semibold tabular-nums text-slate-200">
            {drillsCleared}
          </span>
          <span className="text-[10px] uppercase tracking-widest text-slate-500">drills</span>
        </div>

        <div className="flex items-center">
          <SmallButton
            onClick={() => setSoundEnabled(!sound)}
            title={sound ? 'Sound on: click to mute' : 'Sound off: click to turn on'}
            active={sound}
          >
            {sound ? '♪ Sound on' : '♪ Sound off'}
          </SmallButton>
          <SmallButton onClick={onExport} title="Download your progress as py-core-save.json">
            Export
          </SmallButton>
          <SmallButton onClick={() => fileRef.current?.click()} title="Load progress from a py-core-save.json file">
            Import
          </SmallButton>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            aria-hidden
            tabIndex={-1}
            onChange={(e) => void onImportFile(e.target.files?.[0])}
          />
          <button
            onClick={() => {
              if (confirmReset) {
                resetGame();
                setConfirmReset(false);
              } else setConfirmReset(true);
            }}
            className={`rounded px-2 py-1 text-[11px] uppercase tracking-widest transition-colors ${
              confirmReset ? 'bg-alert/20 text-alert' : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {confirmReset ? 'Click again to wipe save' : 'Reset save'}
          </button>
        </div>
      </div>
    </header>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className: string }) {
  return (
    <div className="flex items-baseline gap-1.5 rounded-md border border-hull-600/70 bg-hull-800 px-2.5 py-1">
      <span className="text-[10px] uppercase tracking-widest text-slate-500">{label}</span>
      <span key={value} className={`animate-rise font-semibold tabular-nums ${className}`}>
        {value}
      </span>
    </div>
  );
}
