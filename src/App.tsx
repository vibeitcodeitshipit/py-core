import { useEffect } from 'react';
import TopBar from './components/TopBar';
import ShipTelemetryPanel from './components/ShipTelemetryPanel';
import MissionBriefPanel from './components/MissionBriefPanel';
import CodeConsolePanel from './components/CodeConsolePanel';
import EventLogPanel from './components/EventLogPanel';
import ShipyardPanel from './components/ShipyardPanel';
import TacticalCombatPanel from './components/TacticalCombatPanel';
import SectorOpsPanel from './components/SectorOpsPanel';
import { loadPython } from './engine/pythonRunner';
import { useGameStore, type LeftTab, type MainView } from './store/useGameStore';

const TABS: { id: LeftTab; label: string }[] = [
  { id: 'mission', label: 'Mission' },
  { id: 'shipyard', label: 'Shipyard' },
];

const VIEWS: { id: MainView; label: string }[] = [
  { id: 'bridge', label: 'Bridge' },
  { id: 'ops', label: 'Sector Ops' },
  { id: 'combat', label: 'Tactical Combat' },
];

function ViewTabs() {
  const view = useGameStore((s) => s.view);
  const setView = useGameStore((s) => s.setView);
  const inFight = useGameStore((s) => s.combat?.status === 'active' || s.combat?.status === 'ready');
  return (
    <nav role="tablist" aria-label="Main view" className="flex gap-1 border-b border-hull-600/70 bg-hull-900/60 px-3 pt-2">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          role="tab"
          aria-selected={view === v.id}
          onClick={() => setView(v.id)}
          className={`rounded-t-md border border-b-0 px-4 py-1.5 font-mono text-xs font-semibold uppercase tracking-widest transition-colors ${
            view === v.id ? 'border-hull-600 bg-hull-800 text-aura' : 'border-transparent text-slate-500 hover:text-slate-300'
          }`}
        >
          {v.label}
          {v.id === 'combat' && inFight && (
            <span className="ml-2 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-alert align-middle" />
          )}
        </button>
      ))}
    </nav>
  );
}

export default function App() {
  const leftTab = useGameStore((s) => s.leftTab);
  const setLeftTab = useGameStore((s) => s.setLeftTab);
  const addLog = useGameStore((s) => s.addLog);
  const view = useGameStore((s) => s.view);

  // Warm up the Python core in the background so the first Run is instant.
  useEffect(() => {
    loadPython().catch((err: unknown) => {
      addLog('error', 'Python core failed to boot.', [
        'Check your connection and reload the page. Your progress is saved.',
        String(err instanceof Error ? err.message : err),
      ]);
    });
  }, [addLog]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopBar />
      <ViewTabs />
      {view === 'combat' ? (
        <main className="flex min-h-0 flex-1 flex-col p-3">
          <TacticalCombatPanel />
        </main>
      ) : view === 'ops' ? (
        <main className="flex min-h-0 flex-1 flex-col p-3">
          <SectorOpsPanel />
        </main>
      ) : (
        <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-12">
          <section className="flex min-h-0 flex-col gap-3 lg:col-span-3">
            <div role="tablist" aria-label="Left panel" className="flex gap-1 rounded-lg border border-hull-600/70 bg-hull-900/80 p-1">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={leftTab === t.id}
                  onClick={() => setLeftTab(t.id)}
                  className={`flex-1 rounded-md px-3 py-1.5 font-mono text-xs font-semibold uppercase tracking-widest transition-colors ${
                    leftTab === t.id ? 'bg-hull-700 text-aura' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{leftTab === 'mission' ? <MissionBriefPanel /> : <ShipyardPanel />}</div>
          </section>

          <section className="flex min-h-[420px] flex-col lg:col-span-6 lg:min-h-0">
            <CodeConsolePanel />
          </section>

          <section className="flex min-h-0 flex-col gap-3 lg:col-span-3">
            <ShipTelemetryPanel />
            <EventLogPanel />
          </section>
        </main>
      )}
    </div>
  );
}
