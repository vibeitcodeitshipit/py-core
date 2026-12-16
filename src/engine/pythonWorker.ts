// Web Worker that owns the Pyodide runtime, so player code never blocks the UI.
// The main thread (pythonRunner.ts) terminates and recreates this worker on timeout.

import type { PyodideAPI } from 'pyodide';
import type { FunctionCall } from '../types/game';

export type WorkerRequest =
  | { type: 'init'; indexURL: string }
  | { type: 'run'; id: number; code: string; names: string[]; calls: FunctionCall[] };

export type WorkerResponse =
  | { type: 'ready' }
  | { type: 'init-error'; message: string }
  | { type: 'result'; id: number; raw: string; stdout: string }
  | { type: 'run-error'; id: number; message: string };

// Minimal typing for the worker global scope (the project compiles against the DOM lib).
const ctx = self as unknown as {
  postMessage: (msg: WorkerResponse) => void;
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
};

// Python-side harness: compiles and runs the player's code in a fresh namespace,
// then reports errors and the requested variables back as JSON.
const HARNESS = String.raw`
import json as _json
import copy as _copy
import traceback as _traceback

def _pycore_probe(v):
    entry = {"type": type(v).__name__, "repr": repr(v)[:160]}
    if v is None or isinstance(v, (bool, int, float, str)):
        entry["value"] = v
    elif isinstance(v, (list, tuple, dict)):
        try:
            entry["value"] = _json.loads(_json.dumps(v))
        except Exception:
            pass
    return entry

def _pycore_error(e, lines):
    line = None
    for frame in _traceback.extract_tb(e.__traceback__):
        if frame.filename == "<console>":
            line = frame.lineno
    text = lines[line - 1] if line and 0 < line <= len(lines) else None
    return {"type": type(e).__name__, "message": str(e), "line": line, "text": text}

def _pycore_run(src, names, calls_json):
    ns = {"__name__": "__main__"}
    result = {"ok": True, "error": None, "vars": {}, "calls": {}}
    lines = src.splitlines()
    try:
        code = compile(src, "<console>", "exec")
        exec(code, ns)
    except SyntaxError as e:
        result["ok"] = False
        result["error"] = {
            "type": type(e).__name__,
            "message": e.msg,
            "line": e.lineno,
            "text": (e.text or "").rstrip("\n") or None,
        }
    except BaseException as e:
        result["ok"] = False
        result["error"] = _pycore_error(e, lines)
    for n in names:
        if n in ns:
            result["vars"][n] = _pycore_probe(ns[n])
    if result["ok"]:
        # Call player-defined functions with test arguments (fresh copies each time).
        for c in _json.loads(calls_json):
            name = c["fn"]
            if name not in ns:
                result["calls"][c["id"]] = {"status": "missing"}
                continue
            fn = ns[name]
            if not callable(fn):
                result["calls"][c["id"]] = {"status": "not_callable", "type": type(fn).__name__}
                continue
            try:
                value = fn(*_copy.deepcopy(c["args"]))
                result["calls"][c["id"]] = {"status": "ok", "result": _pycore_probe(value)}
            except BaseException as e:
                result["calls"][c["id"]] = {"status": "error", "error": _pycore_error(e, lines)}
    return _json.dumps(result)
`;

let pyodide: PyodideAPI | null = null;
let loading: Promise<PyodideAPI> | null = null;

function boot(indexURL: string): Promise<PyodideAPI> {
  if (loading) return loading;
  loading = (async () => {
    const mod = (await import(/* @vite-ignore */ `${indexURL}pyodide.mjs`)) as {
      loadPyodide: (opts: { indexURL: string }) => Promise<PyodideAPI>;
    };
    const py = await mod.loadPyodide({ indexURL });
    py.runPython(HARNESS);
    // input() has no console to read from here, so make it fail with a clear error.
    py.setStdin({ error: true });
    pyodide = py;
    return py;
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

ctx.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === 'init') {
    try {
      await boot(msg.indexURL);
      ctx.postMessage({ type: 'ready' });
    } catch (err) {
      ctx.postMessage({ type: 'init-error', message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (msg.type === 'run') {
    const py = pyodide;
    if (!py) {
      ctx.postMessage({ type: 'run-error', id: msg.id, message: 'Python core is not loaded yet.' });
      return;
    }
    const out: string[] = [];
    py.setStdout({ batched: (s: string) => out.push(s) });
    py.setStderr({ batched: (s: string) => out.push(s) });
    const run = py.globals.get('_pycore_run') as ((src: string, names: unknown, calls: string) => string) & {
      destroy?: () => void;
    };
    const names = py.toPy(msg.names) as { destroy?: () => void };
    try {
      const raw = run(msg.code, names, JSON.stringify(msg.calls));
      ctx.postMessage({ type: 'result', id: msg.id, raw, stdout: out.join('\n') });
    } catch (err) {
      ctx.postMessage({ type: 'run-error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      names.destroy?.();
      run.destroy?.();
    }
  }
};
