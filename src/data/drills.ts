// "3-Minute Warm-Up" Quick Drills: small randomized exercises built from templates.
// Only the template id + seed is saved; the drill is rebuilt from them on load.

import { getMission } from './missions';
import type { Mission } from '../types/game';

export const DRILL_ID = 'quick-drill';
export const DRILL_REWARD = { isk: 100, xp: 25 };

export interface DrillState {
  template: string;
  seed: number;
  cleared: boolean;
}

/** Small deterministic RNG so a saved seed always rebuilds the same drill. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
  };
}

type R = ReturnType<typeof rng>;

const CALLSIGNS = ['Vanguard', 'Kestrel', 'Nomad', 'Ember', 'Wraith', 'Halcyon'] as const;
const ORES = ['veldspar', 'scordite', 'pyroxeres', 'kernite', 'omber'] as const;

const base = (title: string, concept: string): Pick<
  Mission,
  'id' | 'code' | 'title' | 'concept' | 'reward' | 'applyEffects' | 'successDetails' | 'checks'
> => ({
  id: DRILL_ID,
  code: 'QUICK DRILL',
  title,
  concept,
  reward: DRILL_REWARD,
  applyEffects: () => ({}),
  successDetails: () => [],
  checks: [],
});

interface Template {
  id: string;
  build: (r: R) => Mission;
}

const TEMPLATES: Template[] = [
  {
    id: 'vars',
    build: (r) => {
      const fuel = r.int(20, 95);
      const callsign = r.pick(CALLSIGNS);
      return {
        ...base('Warm-up: variables', 'Variables'),
        briefing: [`Quick one. Log the refuel: set fuel to ${fuel} and callsign to "${callsign}".`],
        checks: [
          { variable: 'fuel', expectedType: 'int', rule: { kind: 'equals', value: fuel }, objective: `Set \`fuel\` to \`${fuel}\`.`, example: `fuel = ${fuel}` },
          {
            variable: 'callsign',
            expectedType: 'str',
            rule: { kind: 'equals', value: callsign },
            objective: `Set \`callsign\` to the text \`"${callsign}"\`.`,
            example: `callsign = "${callsign}"`,
          },
        ],
        nudge: 'Numbers go in bare, text goes in quotes.',
        hint: `fuel = ${fuel}\ncallsign = "${callsign}"`,
        starterCode: '# QUICK DRILL: variables\nfuel = \ncallsign = \n',
        successMessage: 'Refuel logged.',
      };
    },
  },
  {
    id: 'ifelse',
    build: (r) => {
      const limit = r.pick([40, 50, 60, 70]);
      const speed = r.int(limit - 25, limit + 25);
      return {
        ...base('Warm-up: if / else', 'if / else'),
        briefing: [`Warp drive needs speed ${limit} or more. Set warp_ready to True or False with an if/else.`],
        probes: ['speed'],
        checks: [
          {
            variable: 'warp_ready',
            expectedType: 'bool',
            rule: {
              kind: 'computed',
              expected: (vars) => (vars.speed?.type === 'int' && typeof vars.speed.value === 'number' ? vars.speed.value >= limit : null),
              describe: `True when speed is ${limit} or more, otherwise False`,
              blockedMessage: 'Keep speed as a whole number so warp_ready can be checked against it.',
            },
            objective: `Set \`warp_ready\` to \`True\` when \`speed >= ${limit}\`, otherwise \`False\`.`,
            example: `if speed >= ${limit}:\n    warp_ready = True\nelse:\n    warp_ready = False`,
          },
        ],
        sourceChecks: [
          {
            id: 'drill-if',
            pattern: /^\s*if\b[^\n]*speed[^\n]*:[\s\S]*^\s*else\s*:/m,
            objective: 'Decide with `if speed ...:` and `else:`.',
            failMessage: 'Use an if/else that checks speed.',
            passMessage: 'Decision made with if/else.',
            example: `if speed >= ${limit}:`,
          },
        ],
        nudge: 'The if line ends with a colon, and the lines under if and else are indented.',
        hint: `if speed >= ${limit}:\n    warp_ready = True\nelse:\n    warp_ready = False`,
        starterCode: `# QUICK DRILL: if / else\nspeed = ${speed}\n\n`,
        successMessage: 'Warp check wired.',
      };
    },
  },
  {
    id: 'forloop',
    build: (r) => {
      const hits = [r.int(5, 40), r.int(5, 40), r.int(5, 40), r.int(5, 40)];
      const total = hits.reduce((a, b) => a + b, 0);
      return {
        ...base('Warm-up: for loop', 'for loops'),
        briefing: [`Our drones landed ${hits.length} hits. Add them up into total_damage with a for loop.`],
        checks: [
          {
            variable: 'total_damage',
            expectedType: 'int',
            rule: { kind: 'equals', value: total },
            objective: `Sum \`drone_hits\` into \`total_damage\` (should be \`${total}\`).`,
            example: 'total_damage += hit',
          },
        ],
        sourceChecks: [
          {
            id: 'drill-for',
            pattern: /^\s*for\s+\w+\s+in\s+drone_hits\s*:/m,
            objective: 'Use `for hit in drone_hits:`.',
            failMessage: 'Use a for loop over drone_hits.',
            passMessage: 'Looping over drone_hits.',
            example: 'for hit in drone_hits:',
          },
        ],
        nudge: 'Start at 0 and add one hit per pass of the loop.',
        hint: 'total_damage = 0\nfor hit in drone_hits:\n    total_damage += hit',
        starterCode: `# QUICK DRILL: for loop\ndrone_hits = [${hits.join(', ')}]\ntotal_damage = 0\n\n`,
        successMessage: 'Damage report filed.',
      };
    },
  },
  {
    id: 'dict',
    build: (r) => {
      const a = r.pick(ORES);
      const oreB = r.pick(ORES.filter((o) => o !== a));
      const qa = r.int(10, 90);
      const qb = r.int(10, 90);
      return {
        ...base('Warm-up: dictionaries', 'Dictionaries'),
        briefing: [`Read how much ${oreB} is in the hold and store it in ore_amount.`],
        checks: [
          {
            variable: 'ore_amount',
            expectedType: 'int',
            rule: { kind: 'equals', value: qb },
            objective: `Set \`ore_amount\` to \`hold["${oreB}"]\` (\`${qb}\`).`,
            example: `ore_amount = hold["${oreB}"]`,
          },
        ],
        sourceChecks: [
          {
            id: 'drill-key',
            pattern: new RegExp(`ore_amount\\s*=\\s*hold\\s*(\\[\\s*["']${oreB}["']\\s*\\]|\\.get\\(\\s*["']${oreB}["'])`),
            objective: 'Read it with a key lookup, not by typing the number.',
            failMessage: `Read the value with hold["${oreB}"] instead of typing it.`,
            passMessage: 'Read the value by its key.',
            example: `ore_amount = hold["${oreB}"]`,
          },
        ],
        nudge: 'Square brackets with the key name in quotes read a value from a dict.',
        hint: `ore_amount = hold["${oreB}"]`,
        starterCode: `# QUICK DRILL: dictionaries\nhold = {"${a}": ${qa}, "${oreB}": ${qb}}\n\n`,
        successMessage: 'Hold scanned.',
      };
    },
  },
  {
    id: 'def',
    build: (r) => {
      const factor = r.int(2, 5);
      const x = r.int(3, 12);
      return {
        ...base('Warm-up: def', 'def & return'),
        briefing: [`Write amplify(signal) that returns signal multiplied by ${factor}.`],
        functionChecks: [
          { id: 'drill-fn-a', fn: 'amplify', args: [x], expected: x * factor, params: ['signal'] },
          { id: 'drill-fn-b', fn: 'amplify', args: [0], expected: 0, params: ['signal'] },
        ],
        nudge: 'The function body needs a return line that uses signal.',
        hint: `def amplify(signal):\n    return signal * ${factor}`,
        starterCode: '# QUICK DRILL: def\ndef amplify(signal):\n    return 0\n',
        successMessage: 'Signal amplifier compiled.',
      };
    },
  },
];

export function newDrill(previous?: DrillState | null): DrillState {
  // Avoid serving the same concept twice in a row.
  const pool = TEMPLATES.filter((t) => t.id !== previous?.template);
  const template = pool[Math.floor(Math.random() * pool.length)];
  return { template: template.id, seed: Math.floor(Math.random() * 2 ** 31), cleared: false };
}

export function buildDrill(drill: DrillState): Mission | undefined {
  const t = TEMPLATES.find((x) => x.id === drill.template);
  return t?.build(rng(drill.seed));
}

/** The mission the console and briefing should show right now (a drill or a story mission). */
export function resolveMission(activeMissionId: string, drill: DrillState | null): Mission | undefined {
  if (activeMissionId === DRILL_ID) return drill ? buildDrill(drill) : undefined;
  return getMission(activeMissionId);
}

/** Local calendar day, e.g. "2026-12-16". */
export function today(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function yesterday(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return today(d);
}
