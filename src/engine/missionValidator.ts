// Checks the player's Python namespace (and code shape) against a mission's objectives
// and explains every failure in plain English.

import { explainPythonError } from './pythonRunner';
import type {
  CallResult,
  CheckResult,
  FunctionCall,
  FunctionCheck,
  Mission,
  ProbedVariable,
  ProbedVars,
  PyValue,
  PythonRunResult,
  SourceCheck,
  ValidationResult,
  VariableCheck,
} from '../types/game';

const TYPE_WORDS: Record<string, string> = {
  str: 'text (str)',
  int: 'a whole number (int)',
  float: 'a decimal number (float)',
  bool: 'True/False (bool)',
  NoneType: 'None',
  list: 'a list',
  dict: 'a dictionary (dict)',
  tuple: 'a tuple',
  set: 'a set',
};

const typeWord = (t: string) => TYPE_WORDS[t] ?? t;

/** Quotes a string the way Python's repr() does (single quotes). */
const pyStr = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** Formats a value the way Python would print it. */
export function formatPy(value: PyValue): string {
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'string') return pyStr(value);
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return `[${value.map(formatPy).join(', ')}]`;
  return `{${Object.entries(value)
    .map(([k, v]) => `${pyStr(k)}: ${formatPy(v)}`)
    .join(', ')}}`;
}

/** Deep equality that ignores dict key order. */
function canonical(v: PyValue): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.keys(v)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
    .join(',')}}`;
}

const sameValue = (a: PyValue | undefined, b: PyValue) => a !== undefined && canonical(a) === canonical(b);

/** Removes # comments (outside of strings) so source checks only see real code. */
export function stripComments(src: string): string {
  return src
    .split('\n')
    .map((line) => {
      let quote: string | null = null;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '#') return line.slice(0, i);
      }
      return line;
    })
    .join('\n');
}

/** Extra advice for the most common beginner type mix-ups. */
function typeMismatchAdvice(check: VariableCheck, found: ProbedVariable): string | null {
  const v = found.value;
  if (found.type === 'str' && typeof v === 'string') {
    const t = v.trim();
    if (check.expectedType === 'int' && /^-?\d+$/.test(t)) return 'It is in quotes, so Python sees text. Remove the quotes.';
    if (check.expectedType === 'float' && /^-?\d+(\.\d+)?$/.test(t)) return 'It is in quotes, so Python sees text. Remove the quotes.';
    if (check.expectedType === 'bool' && /^(true|false)$/i.test(t)) return 'It is in quotes, so Python sees text. Remove the quotes and write True or False.';
  }
  if (check.expectedType === 'int' && found.type === 'float') return 'Drop the decimal point to make it a whole number.';
  if (check.expectedType === 'int' && found.type === 'bool') return 'True/False are booleans, not numbers. Use a number instead.';
  if (check.expectedType === 'bool' && (found.type === 'int' || found.type === 'float')) return 'Use the keyword True or False instead of a number.';
  if (check.expectedType === 'str') return 'Wrap the value in quotes to make it text.';
  if (check.expectedType === 'list' && found.type === 'tuple') return 'Use square brackets [ ] for a list, not round ones.';
  if (check.expectedType === 'dict') return 'A dictionary uses curly braces: {"key": value}.';
  return null;
}

export function evaluateCheck(check: VariableCheck, vars: ProbedVars): CheckResult {
  const name = check.variable;
  const found = vars[name];
  const fail = (message: string): CheckResult => ({ id: name, passed: false, message, fix: check.example });
  const pass = (): CheckResult => ({ id: name, passed: true, message: `${name} = ${found!.repr}` });

  if (!found) {
    return fail(`${name} is missing. Create it on its own line (check the spelling, it must match exactly).`);
  }

  if (found.type !== check.expectedType) {
    const advice = typeMismatchAdvice(check, found);
    return fail(
      `${name} is ${found.repr}, which is ${typeWord(found.type)}. It needs to be ${typeWord(check.expectedType)}.${advice ? ' ' + advice : ''}`,
    );
  }

  const rule = check.rule;
  switch (rule.kind) {
    case 'nonEmpty': {
      const v = found.value;
      const empty =
        v == null ||
        (typeof v === 'string' && v.trim() === '') ||
        (Array.isArray(v) && v.length === 0) ||
        (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);
      return empty ? fail(`${name} is empty. Give it a value.`) : pass();
    }
    case 'equals':
      return sameValue(found.value, rule.value)
        ? pass()
        : fail(`${name} is ${found.repr}, but it needs to be exactly ${formatPy(rule.value)}.`);
    case 'range': {
      const n = found.value;
      return typeof n === 'number' && n >= rule.min && n <= rule.max
        ? pass()
        : fail(`${name} is ${found.repr}, but it needs to be between ${rule.min} and ${rule.max}.`);
    }
    case 'computed': {
      const expected = rule.expected(vars);
      if (expected === null) return fail(rule.blockedMessage);
      return sameValue(found.value, expected)
        ? pass()
        : fail(`${name} is ${found.repr}, but it should be ${formatPy(expected)}. Rule: ${rule.describe}.`);
    }
  }
}

export function evaluateSourceCheck(check: SourceCheck, code: string): CheckResult {
  const passed = check.pattern.test(stripComments(code));
  return passed
    ? { id: check.id, passed: true, message: check.passMessage }
    : { id: check.id, passed: false, message: check.failMessage, fix: check.example };
}

/** Formats a call the way it would be typed, e.g. calc_shield_boost(20, 10). */
export function formatCall(fn: string, args: PyValue[]): string {
  return `${fn}(${args.map(formatPy).join(', ')})`;
}

export function evaluateFunctionCheck(check: FunctionCheck, calls: Record<string, CallResult>): CheckResult {
  const call = formatCall(check.fn, check.args);
  const signature = `def ${check.fn}(${check.params.join(', ')}):`;
  const r = calls[check.id];
  const fail = (message: string, fix?: string): CheckResult => ({ id: check.id, passed: false, message, fix });

  if (!r || r.status === 'missing') {
    return fail(`${check.fn} isn't defined. Create it with def, spelled exactly like this.`, signature);
  }
  if (r.status === 'not_callable') {
    return fail(`${check.fn} is ${typeWord(r.type)}, not a function. Define it with def instead of =.`, signature);
  }
  if (r.status === 'error') {
    const ex = explainPythonError(r.error);
    const detail = ex.lines.filter((l) => !l.startsWith('>')).join(' ');
    const where = r.error.line ? ` (line ${r.error.line})` : '';
    return fail(`${call} crashed${where}. ${detail}`);
  }

  const got = r.result;
  if (sameValue(got.value, check.expected)) {
    return { id: check.id, passed: true, message: `${call} returned ${got.repr}` };
  }
  if (got.type === 'NoneType') {
    return fail(`${call} returned None, meaning nothing came back. Add a return line that sends back the answer.`, `return ...`);
  }
  let advice = '';
  if (typeof got.value === 'string' && typeof check.expected === 'string' && got.value.toLowerCase() === check.expected.toLowerCase()) {
    advice = ' Check the capital letters: strings must match exactly.';
  } else if (typeof check.expected === 'number' && got.type === 'str') {
    advice = ' It returned text. Return the number itself, without quotes.';
  } else if (Array.isArray(check.expected) && got.type !== 'list') {
    advice = ' It should return a list.';
  } else if (Array.isArray(check.expected) && Array.isArray(got.value) && got.value.length < check.expected.length) {
    advice = ' The list came back short. If return is indented inside the for loop, the function stops after the first item. Line return up with for.';
  } else if (isDict(check.expected) && isDict(got.value)) {
    advice = ' ' + dictDiff(got.value, check.expected);
  }
  return fail(`${call} returned ${got.repr}, but it should return ${formatPy(check.expected)}.${advice}`);
}

const isDict = (v: PyValue | undefined): v is { [key: string]: PyValue } => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Names the keys that differ between two dicts, e.g. "reward is '900' (text) but should be 900." */
function dictDiff(got: { [key: string]: PyValue }, want: { [key: string]: PyValue }): string {
  const out: string[] = [];
  for (const k of Object.keys(want)) {
    if (!(k in got)) out.push(`key '${k}' is missing`);
    else if (canonical(got[k]) !== canonical(want[k])) {
      const g = got[k];
      const kind = typeof g === 'string' && typeof want[k] === 'number' ? ' (text, needs int())' : '';
      out.push(`'${k}' is ${formatPy(g)}${kind} but should be ${formatPy(want[k])}`);
    }
  }
  for (const k of Object.keys(got)) if (!(k in want)) out.push(`extra key '${k}'`);
  return out.length ? `Differences: ${out.join('; ')}.` : '';
}

export function callsFor(mission: Mission): FunctionCall[] {
  return (mission.functionChecks ?? []).map((c) => ({ id: c.id, fn: c.fn, args: c.args }));
}

export function validateMission(mission: Mission, run: PythonRunResult, code: string): ValidationResult {
  if (!run.ok && run.error) {
    return { missionId: mission.id, passed: false, pythonError: run.error, checks: [] };
  }
  const checks = [
    ...mission.checks.map((c) => evaluateCheck(c, run.vars)),
    ...(mission.functionChecks ?? []).map((c) => evaluateFunctionCheck(c, run.calls ?? {})),
    ...(mission.sourceChecks ?? []).map((c) => evaluateSourceCheck(c, code)),
  ];
  return { missionId: mission.id, passed: checks.every((c) => c.passed), pythonError: null, checks };
}

export function probeNamesFor(mission: Mission): string[] {
  return [...new Set([...mission.checks.map((c) => c.variable), ...(mission.probes ?? [])])];
}
