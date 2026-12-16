// Main-thread facade for the Python core. Pyodide lives in a Web Worker (pythonWorker.ts);
// every run gets a 2000 ms budget, after which the worker is terminated and rebuilt.

import type { FunctionCall, PythonErrorInfo, PythonRunResult, PythonStatus } from '../types/game';
import type { WorkerRequest, WorkerResponse } from './pythonWorker';

export const RUN_TIMEOUT_MS = 2000;

const PYODIDE_BASE: string =
  (import.meta.env.VITE_PYODIDE_INDEX_URL as string | undefined) ?? `${import.meta.env.BASE_URL}pyodide/`;

let worker: Worker | null = null;
let readyPromise: Promise<void> | null = null;
let nextRunId = 1;
const pending = new Map<number, (msg: WorkerResponse) => void>();

let status: PythonStatus = 'idle';
const listeners = new Set<(s: PythonStatus) => void>();

function setStatus(next: PythonStatus) {
  status = next;
  listeners.forEach((fn) => fn(next));
}

export function getPythonStatus(): PythonStatus {
  return status;
}

export function onPythonStatus(fn: (s: PythonStatus) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function destroyWorker() {
  worker?.terminate();
  worker = null;
  readyPromise = null;
  pending.clear();
}

/** Starts (or reuses) the Python worker and waits until Pyodide is booted. Safe to call many times. */
export function loadPython(): Promise<void> {
  if (readyPromise) return readyPromise;
  setStatus('loading');

  const w = new Worker(new URL('./pythonWorker.ts', import.meta.url), { type: 'module' });
  worker = w;

  readyPromise = new Promise<void>((resolve, reject) => {
    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.type === 'ready') {
        setStatus('ready');
        resolve();
      } else if (msg.type === 'init-error') {
        reject(new Error(msg.message));
      } else if (msg.type === 'result' || msg.type === 'run-error') {
        pending.get(msg.id)?.(msg);
        pending.delete(msg.id);
      }
    };
    w.onerror = (e) => {
      e.preventDefault();
      reject(new Error(e.message || 'Python worker crashed.'));
    };
    const indexURL = new URL(PYODIDE_BASE, window.location.href).href;
    w.postMessage({ type: 'init', indexURL } satisfies WorkerRequest);
  }).catch((err: unknown) => {
    if (worker === w) destroyWorker();
    setStatus('failed');
    throw err;
  });

  return readyPromise;
}

function timeoutResult(): PythonRunResult {
  return {
    ok: false,
    stdout: '',
    vars: {},
    calls: {},
    error: {
      type: 'TimeoutError',
      message: `Execution exceeded ${RUN_TIMEOUT_MS} ms`,
      line: null,
      text: null,
    },
  };
}

/**
 * Runs player code in a fresh Python namespace, reads back the named variables, and calls any
 * requested player-defined functions with test arguments.
 * Never throws for Python errors or timeouts; throws only if the Python core can't start.
 */
export async function runPython(code: string, probeNames: string[], calls: FunctionCall[] = []): Promise<PythonRunResult> {
  await loadPython();
  const w = worker;
  if (!w) throw new Error('Python core is not available.');

  const id = nextRunId++;
  return new Promise<PythonRunResult>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      // The worker is stuck (e.g. an infinite loop): kill it and boot a clean one in the background.
      destroyWorker();
      loadPython().catch(() => undefined);
      resolve(timeoutResult());
    }, RUN_TIMEOUT_MS);

    pending.set(id, (msg) => {
      window.clearTimeout(timer);
      if (msg.type === 'result') {
        const parsed = JSON.parse(msg.raw) as Omit<PythonRunResult, 'stdout'>;
        resolve({ ...parsed, stdout: msg.stdout });
      } else if (msg.type === 'run-error') {
        reject(new Error(msg.message));
      }
    });

    w.postMessage({ type: 'run', id, code, names: probeNames, calls } satisfies WorkerRequest);
  });
}

/** Turns a Python error into a short, plain-English diagnostic with a likely fix. */
export function explainPythonError(err: PythonErrorInfo): { title: string; lines: string[] } {
  const where = err.line ? ` on line ${err.line}` : '';
  const lines: string[] = [];

  if (err.type === 'TimeoutError') {
    return {
      title: `Run stopped after ${RUN_TIMEOUT_MS / 1000} seconds`,
      lines: [
        'Your code took too long, so the Python core was restarted. Your code is still in the editor.',
        'This is usually a loop that never ends, like while True: with no break, or a while loop whose condition never becomes False.',
      ],
    };
  }

  if (err.text) lines.push(`>  ${err.text.trim()}`);

  const msg = err.message ?? '';
  const nameMatch = /name '([^']+)' is not defined/.exec(msg);

  if (err.type === 'SyntaxError' || err.type === 'IndentationError' || err.type === 'TabError') {
    const text = (err.text ?? '').trim();
    if (/expected an indented block/i.test(msg)) {
      lines.push('A line ending in a colon (:) needs at least one indented line under it. Indent the next line with 4 spaces.');
    } else if (/=\s*$/.test(text)) {
      lines.push('Nothing comes after the = sign. Put a value there, like 100 or "Rustbucket".');
    } else if (/unterminated string|EOL while scanning/i.test(msg)) {
      lines.push('A string is missing its closing quote. Text needs a quote on both sides: "like this".');
    } else if (/expected ':'/i.test(msg)) {
      lines.push('This line needs a colon (:) at the end. if, else, and for lines always end with a colon.');
    } else if (/unindent does not match|inconsistent use of tabs/i.test(msg)) {
      lines.push('The indentation here does not line up with the lines above. Use 4 spaces for each level.');
    } else if (err.type !== 'SyntaxError' || /indent/i.test(msg)) {
      lines.push('Unexpected indentation. Only lines inside an if, else, or for block should be indented.');
    } else if (/invalid character/i.test(msg)) {
      lines.push('There is a character Python does not accept, often a curly quote. Use straight quotes: "like this".');
    } else if (/invalid syntax. Maybe you meant '==' or ':=' instead of '='/i.test(msg)) {
      lines.push('Use == to compare two values (a single = stores a value).');
    } else {
      lines.push(`Python could not read this line: ${msg}.`);
      lines.push('Check for typos, missing quotes, a missing colon, or a missing = sign.');
    }
    return { title: `Syntax error${where}`, lines };
  }

  if (err.type === 'NameError' && nameMatch) {
    const name = nameMatch[1];
    if (name === 'true' || name === 'false' || name === 'TRUE' || name === 'FALSE') {
      const fixed = name.toLowerCase() === 'true' ? 'True' : 'False';
      lines.push(`Python booleans start with a capital letter. Write ${fixed}, not ${name}.`);
    } else {
      lines.push(`Python doesn't know the name ${name}. If it's meant to be text, put it in quotes: "${name}".`);
      lines.push('If it is a variable, make sure it is spelled the same everywhere and set before it is used.');
    }
    return { title: `Unknown name${where}`, lines };
  }

  if (/\binput\s*\(/.test(err.text ?? '') || (err.type === 'OSError' && /stdin|Errno 29/i.test(msg))) {
    lines.push("input() isn't available in the ship console. Set values directly, like reactor_power = 100.");
    return { title: `No keyboard input${where}`, lines };
  }

  if (err.type === 'KeyError') {
    lines.push(`The dictionary has no key ${msg}. Keys must match exactly, including quotes and spelling.`);
    return { title: `Missing dictionary key${where}`, lines };
  }

  const friendly: Record<string, string> = {
    TypeError: 'Two values of different types were combined, or something was called the wrong way.',
    ValueError: 'A value has the right type but the wrong content.',
    ZeroDivisionError: 'The code divides by zero.',
    AttributeError: 'The code uses a method or property that this value does not have.',
    IndexError: 'The code reads past the end of a list.',
  };
  lines.push(`${err.type}: ${msg}`);
  if (friendly[err.type]) lines.push(friendly[err.type]);
  return { title: `Python stopped${where}`, lines };
}
