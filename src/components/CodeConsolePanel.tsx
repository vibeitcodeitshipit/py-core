import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor, { loader, type OnMount } from '@monaco-editor/react';
import { DRILL_ID, resolveMission } from '../data/drills';
import { MISSIONS } from '../data/missions';
import { UPGRADES } from '../data/upgrades';
import { explainPythonError, RUN_TIMEOUT_MS, runPython } from '../engine/pythonRunner';
import { callsFor, probeNamesFor, validateMission } from '../engine/missionValidator';
import { playClick, playError, playSuccess } from '../engine/soundEffects';
import { useGameStore } from '../store/useGameStore';

type EditorMode = 'loading' | 'monaco' | 'fallback';
type MonacoInstance = Parameters<OnMount>[1];
type EditorInstance = Parameters<OnMount>[0];

const MONACO_TIMEOUT_MS = 8000;
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export default function CodeConsolePanel() {
  const missionId = useGameStore((s) => s.activeMissionId);
  const drill = useGameStore((s) => s.drill);
  // Rebuilt only when the mission or drill changes, so run() stays stable between renders.
  const mission = useMemo(() => resolveMission(missionId, drill) ?? MISSIONS[0], [missionId, drill?.template, drill?.seed]); // eslint-disable-line react-hooks/exhaustive-deps
  const isDrill = missionId === DRILL_ID;
  const code = useGameStore((s) => s.drafts[missionId] ?? mission.starterCode);
  const running = useGameStore((s) => s.running);
  const storedResult = useGameStore((s) => s.lastResult);
  const lastResult = storedResult?.missionId === missionId ? storedResult : null;
  const { setDraft, resetDraft, addLog, setLastResult, setRunning, completeMission, completeDrill } = useGameStore.getState();

  const [mode, setMode] = useState<EditorMode>('loading');
  const editorRef = useRef<EditorInstance | null>(null);
  const monacoRef = useRef<MonacoInstance | null>(null);

  // Load Monaco from its CDN; fall back to a plain textarea if it fails or stalls.
  useEffect(() => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        setMode('fallback');
      }
    }, MONACO_TIMEOUT_MS);
    const p = loader.init();
    p.then(() => {
      if (!settled) {
        settled = true;
        setMode('monaco');
      }
    }).catch(() => {
      if (!settled) {
        settled = true;
        setMode('fallback');
      }
    });
    return () => window.clearTimeout(timer);
  }, []);

  const setErrorMarker = useCallback((line: number | null, message: string | null) => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!monaco || !model) return;
    if (!line || !message) {
      monaco.editor.setModelMarkers(model, 'py-core', []);
      return;
    }
    const safeLine = Math.min(Math.max(line, 1), model.getLineCount());
    monaco.editor.setModelMarkers(model, 'py-core', [
      {
        startLineNumber: safeLine,
        endLineNumber: safeLine,
        startColumn: 1,
        endColumn: model.getLineMaxColumn(safeLine),
        message,
        severity: monaco.MarkerSeverity.Error,
      },
    ]);
  }, []);

  const run = useCallback(async () => {
    const state = useGameStore.getState();
    if (state.running) return;
    const source = state.drafts[missionId] ?? mission.starterCode;
    setRunning(true);
    playClick();
    setErrorMarker(null, null);
    try {
      const res = await runPython(source, probeNamesFor(mission), callsFor(mission));
      if (res.stdout.trim()) {
        const out = res.stdout.trimEnd().split('\n');
        addLog('output', 'Console output', out.length > 20 ? [...out.slice(0, 20), `… (${out.length - 20} more lines)`] : out);
      }
      const v = validateMission(mission, res, source);
      setLastResult(v);

      if (v.pythonError) {
        const ex = explainPythonError(v.pythonError);
        playError();
        addLog('error', ex.title, ex.lines);
        if (v.pythonError.type === 'TimeoutError') addLog('system', 'Python core restarted. Ready for the next run.');
        setErrorMarker(v.pythonError.line, ex.lines.filter((l) => !l.startsWith('>')).join(' '));
        return;
      }

      if (v.passed && isDrill) {
        playSuccess();
        const paid = completeDrill();
        const after = useGameStore.getState();
        addLog(
          'success',
          `Quick Drill cleared. ${mission.successMessage}`,
          paid
            ? [
                `+${mission.reward.isk} ISK   +${mission.reward.xp} XP`,
                `Drills cleared: ${after.drillsCleared} · Streak: ${after.streakDays} day${after.streakDays === 1 ? '' : 's'}`,
                'Warmed up. Press Quick Drill for another, or head back to your mission.',
              ]
            : ['Already cleared. Press Quick Drill for a fresh one.'],
        );
        return;
      }

      if (v.passed) {
        playSuccess();
        const firstClear = completeMission(missionId, res.vars);
        const after = useGameStore.getState();
        const lines = mission.successDetails(after.ship);
        if (firstClear) {
          lines.unshift(`+${mission.reward.isk} ISK   +${mission.reward.xp} XP`);
          const affordable = UPGRADES.filter((u) => !after.ownedUpgrades.includes(u.id) && u.price <= after.pilot.isk);
          const nextMission = MISSIONS.find((m) => !after.completedMissions.includes(m.id));
          if (affordable.length) lines.push(`Next: open the Shipyard. You can afford ${affordable[0].name}.`);
          else if (nextMission) lines.push(`Next: ${nextMission.code} "${nextMission.title}" is waiting in the mission list.`);
          else lines.push('All missions cleared. Fly safe, pilot.');
        } else {
          lines.push('Replay clean. Reward already claimed for this mission.');
        }
        addLog('success', `${mission.code} complete. ${mission.successMessage}`, lines);
        return;
      }

      playError();
      const failed = v.checks.filter((c) => !c.passed);
      const lines: string[] = [];
      for (const c of v.checks) {
        if (c.passed) lines.push(`✓ ${c.message}`);
        else {
          lines.push(`✗ ${c.message}`);
          if (c.fix) lines.push(`Fix: ${c.fix}`);
        }
      }
      addLog(
        'error',
        `${failed.length} of ${v.checks.length} check${v.checks.length === 1 ? '' : 's'} failed. Progress kept.`,
        lines,
      );
    } catch (err) {
      playError();
      addLog('error', 'Python core is not available.', [
        'Reload the page to retry. Your code and progress are saved.',
        String(err instanceof Error ? err.message : err),
      ]);
    } finally {
      setRunning(false);
    }
  }, [mission, missionId, isDrill, addLog, completeMission, completeDrill, setLastResult, setRunning, setErrorMarker]);

  // Keep the latest run() reachable from Monaco's command, which is registered once.
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  }, [run]);

  // A different mission (or a new drill) has its own code, so clear any old error marker.
  useEffect(() => {
    setErrorMarker(null, null);
  }, [missionId, drill?.seed, setErrorMarker]);

  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => void runRef.current());
    editor.focus();
  };

  const reset = () => {
    resetDraft(missionId);
    setLastResult(null);
    setErrorMarker(null, null);
    addLog('system', 'Console reset to starter code.');
  };

  const statusLine = (() => {
    if (running) return { text: `Executing… (stops after ${RUN_TIMEOUT_MS / 1000}s)`, cls: 'text-warn' };
    if (!lastResult) return { text: 'Ready. Edit the code, then run it.', cls: 'text-slate-500' };
    if (lastResult.pythonError?.type === 'TimeoutError')
      return { text: 'Stopped: took longer than 2 seconds. See Event Log.', cls: 'text-alert' };
    if (lastResult.pythonError)
      return {
        text: `Python error${lastResult.pythonError.line ? ` on line ${lastResult.pythonError.line}` : ''}. See Event Log.`,
        cls: 'text-alert',
      };
    if (lastResult.passed) return { text: 'All checks passed.', cls: 'text-ok' };
    const n = lastResult.checks.filter((c) => !c.passed).length;
    return { text: `${n} check${n === 1 ? '' : 's'} failed. See Event Log.`, cls: 'text-alert' };
  })();

  return (
    <div className={`panel flex min-h-0 flex-1 flex-col ${lastResult?.passed ? 'shadow-glow-ok' : ''}`}>
      <div className="panel-header">
        <span className="panel-title">Python Console</span>
        <span className="font-mono text-[11px] text-slate-500">{isDrill ? 'quick_drill.py' : `${mission.code.toLowerCase().replace(' ', '_')}.py`}</span>
      </div>

      <div className="relative min-h-[260px] flex-1 bg-[#0b111b]">
        {mode === 'monaco' && (
          <Editor
            height="100%"
            defaultLanguage="python"
            path={isDrill ? `${missionId}-${drill?.seed}.py` : `${missionId}.py`}
            theme="vs-dark"
            value={code}
            onChange={(v) => setDraft(missionId, v ?? '')}
            onMount={onMount}
            options={{
              fontSize: 15,
              lineHeight: 24,
              fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, Menlo, monospace',
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              padding: { top: 12, bottom: 12 },
              renderLineHighlight: 'line',
              tabSize: 4,
              automaticLayout: true,
              wordWrap: 'on',
            }}
            loading={<div className="p-4 font-mono text-xs text-slate-500">Loading editor…</div>}
          />
        )}
        {mode === 'loading' && <div className="p-4 font-mono text-xs text-slate-500">Loading editor…</div>}
        {mode === 'fallback' && (
          <textarea
            aria-label="Python code"
            spellCheck={false}
            autoFocus
            value={code}
            onChange={(e) => setDraft(missionId, e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void run();
              } else if (e.key === 'Tab') {
                e.preventDefault();
                const t = e.currentTarget;
                const { selectionStart: s, selectionEnd: end } = t;
                const next = code.slice(0, s) + '    ' + code.slice(end);
                setDraft(missionId, next);
                requestAnimationFrame(() => t.setSelectionRange(s + 4, s + 4));
              }
            }}
            className="absolute inset-0 h-full w-full resize-none bg-transparent p-4 font-mono text-[15px] leading-6 text-slate-100 outline-none"
          />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hull-600/70 px-4 py-3">
        <p className={`font-mono text-xs ${statusLine.cls}`} aria-live="polite">
          {statusLine.text}
          {mode === 'fallback' && <span className="ml-2 text-slate-600">(basic editor)</span>}
        </p>
        <div className="flex items-center gap-2">
          <button className="btn-ghost" onClick={reset} disabled={running}>
            Reset Code
          </button>
          <button className="btn-primary min-w-[148px]" onClick={() => void run()} disabled={running}>
            {running ? 'Running…' : 'Run Code'}
            {!running && <span className="kbd">{isMac ? '⌘' : 'Ctrl'}+↵</span>}
          </button>
        </div>
      </div>
    </div>
  );
}
