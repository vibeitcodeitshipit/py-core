import { useState } from 'react';
import { DRILL_ID, DRILL_REWARD, resolveMission } from '../data/drills';
import { getMission, MISSIONS } from '../data/missions';
import { formatCall, formatPy } from '../engine/missionValidator';
import { useGameStore } from '../store/useGameStore';
import type { Mission } from '../types/game';

/** Renders `backtick` segments as inline code. */
function RichText({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('`') && p.endsWith('`') ? (
          <code key={i} className="rounded bg-hull-700 px-1 py-px font-mono text-[12px] text-aura">
            {p.slice(1, -1)}
          </code>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function MissionSwitcher() {
  const activeId = useGameStore((s) => s.activeMissionId);
  const completed = useGameStore((s) => s.completedMissions);
  const setActiveMission = useGameStore((s) => s.setActiveMission);
  const running = useGameStore((s) => s.running);

  return (
    <nav aria-label="Missions" className="panel p-1.5">
      <ul className="space-y-1">
        {MISSIONS.map((m, i) => {
          const done = completed.includes(m.id);
          const active = m.id === activeId;
          return (
            <li key={m.id}>
              <button
                onClick={() => setActiveMission(m.id)}
                disabled={running}
                aria-current={active ? 'true' : undefined}
                className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors disabled:cursor-wait ${
                  active ? 'bg-hull-700 ring-1 ring-aura/40' : 'hover:bg-hull-800'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border font-mono text-[10px] font-bold ${
                    done ? 'border-ok bg-ok/15 text-ok' : active ? 'border-aura text-aura' : 'border-hull-600 text-slate-500'
                  }`}
                >
                  {done ? '✓' : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm font-medium ${active ? 'text-slate-100' : 'text-slate-300'}`}>{m.title}</span>
                  <span className="block font-mono text-[10px] uppercase tracking-widest text-slate-500">{m.concept}</span>
                </span>
                {!done && <span className="font-mono text-[10px] text-isk">+{m.reward.isk}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function QuickDrillButton() {
  const startDrill = useGameStore((s) => s.startDrill);
  const running = useGameStore((s) => s.running);
  const inDrill = useGameStore((s) => s.activeMissionId === DRILL_ID);
  return (
    <button
      onClick={startDrill}
      disabled={running}
      className="group flex w-full items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn/[0.06] px-3 py-2 text-left transition-colors hover:border-warn/70 hover:bg-warn/10 disabled:cursor-wait disabled:opacity-60"
    >
      <span>
        <span className="block text-sm font-semibold text-warn">⚡ {inDrill ? 'New Quick Drill' : 'Quick Drill'}</span>
        <span className="block font-mono text-[10px] uppercase tracking-widest text-slate-500">3-minute warm-up · random topic</span>
      </span>
      <span className="font-mono text-[11px] text-slate-400">
        <span className="text-isk">+{DRILL_REWARD.isk}</span> · <span className="text-aura">+{DRILL_REWARD.xp} XP</span>
      </span>
    </button>
  );
}

/** Two-step help: a small nudge first, then the full hint with an example. */
function HelpSteps({ mission }: { mission: Mission }) {
  const [level, setLevel] = useState<0 | 1 | 2>(0);
  return (
    <div className="rounded-md border border-hull-600 bg-hull-800/60">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="font-mono text-xs uppercase tracking-widest text-slate-400">Stuck?</span>
        {level === 0 && (
          <button onClick={() => setLevel(1)} className="rounded border border-aura/40 px-2 py-0.5 font-mono text-[11px] text-aura hover:bg-aura/10">
            Give me a nudge
          </button>
        )}
        {level === 1 && (
          <button onClick={() => setLevel(2)} className="rounded border border-warn/40 px-2 py-0.5 font-mono text-[11px] text-warn hover:bg-warn/10">
            Show full hint
          </button>
        )}
        {level === 2 && (
          <button onClick={() => setLevel(0)} className="font-mono text-[11px] text-slate-500 hover:text-slate-300">
            Hide help
          </button>
        )}
      </div>
      {level >= 1 && (
        <div className="animate-rise border-t border-hull-600 px-3 py-2">
          <div className="mb-1 font-mono text-[9px] uppercase tracking-[0.2em] text-aura">Nudge</div>
          <p className="text-sm leading-relaxed text-slate-300">{mission.nudge}</p>
        </div>
      )}
      {level === 2 && (
        <div className="animate-rise border-t border-hull-600 px-3 py-2">
          <div className="mb-1 font-mono text-[9px] uppercase tracking-[0.2em] text-warn">Full hint</div>
          <pre className="whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-slate-300">{mission.hint}</pre>
        </div>
      )}
    </div>
  );
}

export default function MissionBriefPanel() {
  const missionId = useGameStore((s) => s.activeMissionId);
  const drill = useGameStore((s) => s.drill);
  const storyCompleted = useGameStore((s) => s.completedMissions.includes(missionId));
  const lastResult = useGameStore((s) => s.lastResult);
  const exitDrill = useGameStore((s) => s.exitDrill);
  const returnMissionId = useGameStore((s) => s.returnMissionId);
  const mission = resolveMission(missionId, drill);
  if (!mission) return null;
  const isDrill = mission.id === DRILL_ID;
  const completed = isDrill ? Boolean(drill?.cleared) : storyCompleted;
  const returnTitle = getMission(returnMissionId)?.title ?? 'missions';

  const result = lastResult && lastResult.missionId === mission.id && !lastResult.pythonError ? lastResult : null;
  const statusFor = (id: string): 'pending' | 'pass' | 'fail' => {
    const c = result?.checks.find((x) => x.id === id);
    if (!c) return 'pending';
    return c.passed ? 'pass' : 'fail';
  };

  const objectives = [
    ...mission.checks.map((c) => ({ id: c.variable, text: c.objective })),
    ...(mission.functionChecks ?? []).map((c) => ({
      id: c.id,
      text: c.objective ?? `\`${formatCall(c.fn, c.args)}\` returns \`${formatPy(c.expected)}\``,
    })),
    ...(mission.sourceChecks ?? []).map((c) => ({ id: c.id, text: c.objective })),
  ];

  return (
    <div className="space-y-3">
      <QuickDrillButton />
      <MissionSwitcher />

      <article className={`panel ${isDrill ? 'border-warn/40' : ''}`}>
        <div className="panel-header">
          <span className={`panel-title ${isDrill ? '!text-warn' : ''}`}>{isDrill ? '⚡ ' : ''}{mission.code}</span>
          {completed ? (
            <span className="rounded bg-ok/15 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-ok">✓ Complete</span>
          ) : (
            <span className="font-mono text-[11px] text-slate-400">
              <span className="text-isk">+{mission.reward.isk} ISK</span> · <span className="text-aura">+{mission.reward.xp} XP</span>
            </span>
          )}
        </div>

        <div className="space-y-4 p-4">
          <div>
            <h2 className="text-xl font-bold text-slate-100">“{mission.title}”</h2>
            <div className="font-mono text-[10px] uppercase tracking-widest text-slate-500">Concept: {mission.concept}</div>
          </div>

          <div className="space-y-2 border-l-2 border-aura/50 pl-3">
            <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-aura">AURA</div>
            {mission.briefing.map((p, i) => (
              <p key={i} className="text-sm leading-relaxed text-slate-300">
                {p}
              </p>
            ))}
          </div>

          <div>
            <h3 className="mb-2 font-mono text-[11px] uppercase tracking-[0.18em] text-slate-400">Objectives</h3>
            <ul className="space-y-2">
              {objectives.map((o) => {
                const st = statusFor(o.id);
                const icon = st === 'pass' ? '✓' : st === 'fail' ? '✗' : '○';
                const color = st === 'pass' ? 'text-ok' : st === 'fail' ? 'text-alert' : 'text-slate-500';
                return (
                  <li key={o.id} className="flex gap-2.5 text-sm leading-snug text-slate-300">
                    <span className={`mt-px w-4 shrink-0 text-center font-mono font-bold ${color}`} aria-label={st}>
                      {icon}
                    </span>
                    <span>
                      <RichText text={o.text} />
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          <HelpSteps key={isDrill ? `drill-${drill?.seed}` : mission.id} mission={mission} />

          {isDrill && (
            <button onClick={exitDrill} className="btn-ghost w-full text-xs">
              ← Back to “{returnTitle}”
            </button>
          )}
        </div>
      </article>
    </div>
  );
}
