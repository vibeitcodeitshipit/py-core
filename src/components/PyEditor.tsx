// Small reusable Python editor: Monaco when it loads, a plain textarea otherwise.

import { useEffect, useRef, useState } from 'react';
import Editor, { loader, type OnMount } from '@monaco-editor/react';

interface Props {
  value: string;
  onChange: (code: string) => void;
  /** Called on Ctrl/Cmd + Enter. */
  onSubmit?: () => void;
  path: string;
  readOnly?: boolean;
  ariaLabel: string;
}

export default function PyEditor({ value, onChange, onSubmit, path, readOnly, ariaLabel }: Props) {
  const [mode, setMode] = useState<'loading' | 'monaco' | 'fallback'>('loading');
  const submitRef = useRef(onSubmit);
  submitRef.current = onSubmit;

  useEffect(() => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        setMode('fallback');
      }
    }, 8000);
    loader
      .init()
      .then(() => {
        if (!settled) {
          settled = true;
          setMode('monaco');
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          setMode('fallback');
        }
      });
    return () => window.clearTimeout(timer);
  }, []);

  const onMount: OnMount = (editor, monaco) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => submitRef.current?.());
  };

  if (mode === 'monaco') {
    return (
      <Editor
        height="100%"
        defaultLanguage="python"
        theme="vs-dark"
        path={path}
        value={value}
        onChange={(v) => onChange(v ?? '')}
        onMount={onMount}
        options={{
          fontSize: 13,
          lineHeight: 20,
          fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, Menlo, monospace',
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          padding: { top: 8, bottom: 8 },
          tabSize: 4,
          automaticLayout: true,
          readOnly,
          wordWrap: 'on',
        }}
        loading={<div className="p-3 font-mono text-xs text-slate-500">Loading editor…</div>}
      />
    );
  }
  if (mode === 'loading') return <div className="p-3 font-mono text-xs text-slate-500">Loading editor…</div>;
  return (
    <textarea
      aria-label={ariaLabel}
      spellCheck={false}
      readOnly={readOnly}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          submitRef.current?.();
        } else if (e.key === 'Tab') {
          e.preventDefault();
          const t = e.currentTarget;
          const { selectionStart: s, selectionEnd: end } = t;
          onChange(value.slice(0, s) + '    ' + value.slice(end));
          requestAnimationFrame(() => t.setSelectionRange(s + 4, s + 4));
        }
      }}
      className="h-full w-full resize-none bg-transparent p-3 font-mono text-[13px] leading-5 text-slate-100 outline-none"
    />
  );
}
