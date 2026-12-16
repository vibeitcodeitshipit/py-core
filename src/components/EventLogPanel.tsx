import { useEffect, useRef } from 'react';
import { useGameStore } from '../store/useGameStore';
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

export default function EventLogPanel() {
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
