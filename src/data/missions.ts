import type { Mission, ProbedVars } from '../types/game';

const intValue = (vars: ProbedVars, name: string): number | null => {
  const v = vars[name];
  return v && v.type === 'int' && typeof v.value === 'number' ? v.value : null;
};

export const MISSION_01: Mission = {
  id: 'm01-cold-boot',
  code: 'MISSION 01',
  title: 'Cold Boot',
  concept: 'Variables',
  briefing: [
    "Morning, pilot. AURA here. The Rustbucket is dark: reactor at zero, shields offline, and the registry doesn't even know her name.",
    'Ship systems read their settings from Python variables. Set three of them and I can bring her online.',
  ],
  checks: [
    {
      variable: 'ship_name',
      expectedType: 'str',
      rule: { kind: 'nonEmpty' },
      objective: 'Name your ship: set `ship_name` to some text (a string in quotes).',
      example: 'ship_name = "Rustbucket"',
    },
    {
      variable: 'reactor_power',
      expectedType: 'int',
      rule: { kind: 'equals', value: 100 },
      objective: 'Spin up the reactor: set `reactor_power` to the whole number `100`.',
      example: 'reactor_power = 100',
    },
    {
      variable: 'shields_online',
      expectedType: 'bool',
      rule: { kind: 'equals', value: true },
      objective: 'Raise shields: set `shields_online` to `True`.',
      example: 'shields_online = True',
    },
  ],
  nudge: 'Each line needs a value after the = sign. Text goes in quotes, numbers do not.',
  hint: [
    'A variable is a name, then =, then a value:  speed = 5',
    'Text (a str) goes in quotes: "Rustbucket"',
    'Numbers (an int) have no quotes: 100',
    'Booleans are True or False, capital first letter, no quotes.',
  ].join('\n'),
  starterCode: [
    '# MISSION 01: Cold Boot',
    '# Set the three ship variables below, then press Run (Ctrl/Cmd + Enter).',
    '',
    'ship_name = ',
    'reactor_power = ',
    'shields_online = ',
    '',
  ].join('\n'),
  reward: { isk: 500, xp: 100 },
  applyEffects: (_ship, vars) => ({
    name: String(vars.ship_name?.value ?? '').trim(),
    reactorPower: 100,
    shieldsOnline: true,
  }),
  successMessage: 'Reactor at 100%. Shields up. Registry updated. Welcome aboard.',
  successDetails: (ship) => [`Ship registered as "${ship.name}".`, `Reactor ${ship.reactorPower}% · Shields ONLINE`],
};

export const MISSION_02: Mission = {
  id: 'm02-proximity-alert',
  code: 'MISSION 02',
  title: 'Proximity Alert',
  concept: 'if / else',
  briefing: [
    'Contact on the overview. Something is drifting toward us, and I need you to decide how we react.',
    'Rate the threat from 1 to 10. At 5 or higher, arm the evasive thrusters. Below that, keep them off. Write it as an if/else so the ship can decide for itself next time.',
  ],
  checks: [
    {
      variable: 'threat_level',
      expectedType: 'int',
      rule: { kind: 'range', min: 1, max: 10 },
      objective: 'Rate the contact: set `threat_level` to a whole number from `1` to `10`.',
      example: 'threat_level = 7',
    },
    {
      variable: 'evade_thrusters',
      expectedType: 'bool',
      rule: {
        kind: 'computed',
        expected: (vars) => {
          const t = intValue(vars, 'threat_level');
          return t !== null && t >= 1 && t <= 10 ? t >= 5 : null;
        },
        describe: 'True when threat_level is 5 or more, otherwise False',
        blockedMessage: 'evade_thrusters depends on threat_level. Fix threat_level first (a whole number from 1 to 10).',
      },
      objective: 'Use `if`/`else` to set `evade_thrusters` to `True` when `threat_level >= 5`, otherwise `False`.',
      example: 'if threat_level >= 5:\n    evade_thrusters = True\nelse:\n    evade_thrusters = False',
    },
  ],
  sourceChecks: [
    {
      id: 'uses-if-else',
      pattern: /^\s*if\b[^\n]*threat_level[^\n]*:[\s\S]*^\s*else\s*:/m,
      objective: 'Make the decision with an `if threat_level ...:` line and an `else:` line.',
      failMessage: 'The decision needs to be an if/else that checks threat_level, so the ship can decide for any threat level.',
      passMessage: 'Decision made with if/else.',
      example: 'if threat_level >= 5:\n    ...\nelse:\n    ...',
    },
  ],
  nudge: 'The if line asks a yes/no question about threat_level and ends with a colon. The lines under it are indented.',
  hint: [
    'An if/else picks one of two paths:',
    '',
    'if threat_level >= 5:',
    '    evade_thrusters = True',
    'else:',
    '    evade_thrusters = False',
    '',
    '>= means "greater than or equal to".',
    'Indent the lines inside each block with 4 spaces.',
    'Try different threat_level values to watch the decision change.',
  ].join('\n'),
  starterCode: [
    '# MISSION 02: Proximity Alert',
    '# Rate the threat (1-10), then use if/else to set evade_thrusters.',
    '',
    'threat_level = 7',
    '',
    'if threat_level >= 5:',
    '    evade_thrusters = ',
    'else:',
    '    evade_thrusters = ',
    '',
  ].join('\n'),
  reward: { isk: 600, xp: 125 },
  applyEffects: (_ship, vars) => ({
    threatLevel: intValue(vars, 'threat_level'),
    evasiveManeuvers: vars.evade_thrusters?.value === true,
  }),
  successMessage: 'Threat logic installed. The ship reacts on its own now.',
  successDetails: (ship) => [
    `Threat level ${ship.threatLevel}/10 · Evasive thrusters ${ship.evasiveManeuvers ? 'ARMED' : 'STANDBY'}`,
  ],
};

export const MISSION_03: Mission = {
  id: 'm03-belt-sweep',
  code: 'MISSION 03',
  title: 'Belt Sweep',
  concept: 'for loops',
  briefing: [
    "We're parked in an asteroid belt. The mining scanner returned a yield for each rock, but nobody totalled them.",
    'Loop over every yield and add it up. Adding them one at a time with a for loop works whether there are four rocks or four thousand.',
  ],
  checks: [
    {
      variable: 'ore_yields',
      expectedType: 'list',
      rule: { kind: 'equals', value: [120, 85, 210, 95] },
      objective: 'Keep the scan results: `ore_yields = [120, 85, 210, 95]`.',
      example: 'ore_yields = [120, 85, 210, 95]',
    },
    {
      variable: 'total_ore',
      expectedType: 'int',
      rule: { kind: 'equals', value: 510 },
      objective: 'Add every yield into `total_ore` (it should come to `510`).',
      example: 'total_ore = total_ore + ore',
    },
  ],
  sourceChecks: [
    {
      id: 'uses-for-loop',
      pattern: /^\s*for\s+\w+\s+in\s+ore_yields\s*:/m,
      objective: 'Use a `for ... in ore_yields:` loop.',
      failMessage: 'Use a for loop over ore_yields, so the total works for any scan.',
      passMessage: 'Looping over ore_yields.',
      example: 'for ore in ore_yields:',
    },
    {
      id: 'accumulates-total',
      pattern: /total_ore\s*(\+=|=\s*total_ore\s*\+)/,
      objective: 'Inside the loop, add each yield to `total_ore`.',
      failMessage: 'total_ore should grow inside the loop, for example total_ore += ore. Typing 510 directly does not count.',
      passMessage: 'total_ore grows inside the loop.',
      example: '    total_ore += ore',
    },
  ],
  nudge: 'Start total_ore at 0. The loop hands you one yield at a time. What do you do with each one?',
  hint: [
    'A for loop runs its indented block once per item:',
    '',
    'total_ore = 0',
    'for ore in ore_yields:',
    '    total_ore += ore',
    '',
    'total_ore += ore is short for total_ore = total_ore + ore.',
    'Add print(total_ore) inside the loop to watch it grow.',
  ].join('\n'),
  starterCode: [
    '# MISSION 03: Belt Sweep',
    '# Add up every yield in ore_yields using a for loop.',
    '',
    'ore_yields = [120, 85, 210, 95]',
    'total_ore = 0',
    '',
    'for ore in ore_yields:',
    '    # add this rock\'s ore to total_ore',
    '    pass',
    '',
    'print("Total ore:", total_ore)',
    '',
  ].join('\n'),
  reward: { isk: 750, xp: 150 },
  applyEffects: (_ship, vars) => ({ oreHold: intValue(vars, 'total_ore') ?? 0 }),
  successMessage: 'Belt swept. Ore hold updated.',
  successDetails: (ship) => [`Ore hold: ${ship.oreHold} units`],
};

export const MISSION_04: Mission = {
  id: 'm04-cargo-manifest',
  code: 'MISSION 04',
  title: 'Cargo Manifest',
  concept: 'Dictionaries',
  briefing: [
    'Station customs wants our manifest before we dock. Cargo is tracked in a dictionary: each mineral name maps to a unit count.',
    'Log the tritanium count as it is now, then load the 50 extra units the station is selling us.',
  ],
  checks: [
    {
      variable: 'cargo_bay',
      expectedType: 'dict',
      rule: { kind: 'equals', value: { tritanium: 250, pyerite: 75 } },
      objective: 'Add `50` to `cargo_bay["tritanium"]` (200 → 250). Leave pyerite at 75.',
      example: 'cargo_bay["tritanium"] += 50',
    },
    {
      variable: 'tritanium_count',
      expectedType: 'int',
      rule: { kind: 'equals', value: 200 },
      objective: 'Read the starting tritanium into `tritanium_count` (`200`) before you add to it.',
      example: 'tritanium_count = cargo_bay["tritanium"]',
    },
  ],
  sourceChecks: [
    {
      id: 'reads-key',
      pattern: /tritanium_count\s*=\s*cargo_bay\s*(\[\s*["']tritanium["']\s*\]|\.get\(\s*["']tritanium["'])/,
      objective: 'Get the count with a key lookup: `cargo_bay["tritanium"]`.',
      failMessage: 'Read tritanium_count from the dictionary with cargo_bay["tritanium"] instead of typing the number.',
      passMessage: 'Looked up cargo_bay["tritanium"].',
      example: 'tritanium_count = cargo_bay["tritanium"]',
    },
    {
      id: 'updates-key',
      pattern: /cargo_bay\s*\[\s*["']tritanium["']\s*\]\s*(\+=|=(?!=))/,
      objective: 'Update the value through its key: `cargo_bay["tritanium"] += 50`.',
      failMessage: 'Change the tritanium value through its key, for example cargo_bay["tritanium"] += 50.',
      passMessage: 'Updated cargo_bay["tritanium"].',
      example: 'cargo_bay["tritanium"] += 50',
    },
  ],
  nudge: 'Square brackets with a key name read a value: cargo_bay["pyerite"] gives 75. The same brackets on the left of = change it.',
  hint: [
    'Read a value by its key:',
    '    tritanium_count = cargo_bay["tritanium"]',
    '',
    'Change a value by its key:',
    '    cargo_bay["tritanium"] += 50',
    '',
    'Order matters: read the count first, then add.',
    'If you add first, tritanium_count will say 250 instead of 200.',
  ].join('\n'),
  starterCode: [
    '# MISSION 04: Cargo Manifest',
    '# 1) Save the current tritanium count  2) Load 50 more tritanium',
    '',
    'cargo_bay = {"tritanium": 200, "pyerite": 75}',
    '',
    '# Step 1: read the tritanium count from cargo_bay',
    'tritanium_count = 0',
    '',
    '# Step 2: add 50 to the tritanium in cargo_bay',
    '',
    '',
    'print(cargo_bay)',
    '',
  ].join('\n'),
  reward: { isk: 900, xp: 175 },
  applyEffects: (_ship, vars) => {
    const v = vars.cargo_bay?.value;
    const cargo: Record<string, number> = {};
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k, n] of Object.entries(v)) if (typeof n === 'number') cargo[k] = n;
    }
    return { cargo };
  },
  successMessage: 'Manifest filed. Customs cleared us to dock.',
  successDetails: (ship) => [
    `Cargo: ${Object.entries(ship.cargo)
      .map(([k, n]) => `${k} ${n}`)
      .join(' · ')}`,
  ],
};

/** Returns ship effects that add a player-written function to the subroutine list. */
const installSubroutine = (name: string) => (ship: { subroutines: string[] }) => ({
  subroutines: ship.subroutines.includes(name) ? ship.subroutines : [...ship.subroutines, name],
});

export const MISSION_05: Mission = {
  id: 'm05-shield-harmonics',
  code: 'MISSION 05',
  title: 'Shield Harmonics',
  concept: 'def & return',
  briefing: [
    'Pirate scouts are probing our frequency. Write a function calc_shield_boost(current_shield, energy_spent) that returns current_shield + (energy_spent * 3).',
    'A function is a reusable subroutine: I hand it numbers, it hands back an answer. I will test it with a few readings of my own.',
  ],
  checks: [],
  functionChecks: [
    { id: 'boost-20-10', fn: 'calc_shield_boost', args: [20, 10], expected: 50, params: ['current_shield', 'energy_spent'] },
    { id: 'boost-0-15', fn: 'calc_shield_boost', args: [0, 15], expected: 45, params: ['current_shield', 'energy_spent'] },
  ],
  nudge: 'Replace the 0 after return with a calculation that uses both parameter names.',
  hint: [
    'return sends a value back to whoever called the function:',
    '',
    'def calc_shield_boost(current_shield, energy_spent):',
    '    return current_shield + (energy_spent * 3)',
    '',
    'The parameters are filled in by each call:',
    'calc_shield_boost(20, 10) runs with current_shield = 20, energy_spent = 10.',
    'Try print(calc_shield_boost(20, 10)) under the function to test it.',
  ].join('\n'),
  starterCode: [
    'def calc_shield_boost(current_shield, energy_spent):',
    '    # Return the boosted shield value',
    '    return 0',
    '',
  ].join('\n'),
  reward: { isk: 1000, xp: 200 },
  applyEffects: (ship) => ({ shieldsOnline: true, ...installSubroutine('calc_shield_boost')(ship) }),
  successMessage: 'Shield harmonics tuned. Scouts lost our frequency.',
  successDetails: (ship) => [`Subroutine loaded: calc_shield_boost · ${ship.subroutines.length} total`],
};

export const MISSION_06: Mission = {
  id: 'm06-target-lock-filter',
  code: 'MISSION 06',
  title: 'Target Lock Filter',
  concept: 'Functions + loops',
  briefing: [
    'Multiple radar contacts detected. Write a function get_hostiles(contacts) that takes a list of threat scores and returns a new list containing only scores >= 50.',
    'Loop over the contacts, keep the dangerous ones, and hand the list back.',
  ],
  checks: [],
  functionChecks: [
    { id: 'hostiles-mixed', fn: 'get_hostiles', args: [[10, 75, 50, 30, 90]], expected: [75, 50, 90], params: ['contacts'] },
    { id: 'hostiles-none', fn: 'get_hostiles', args: [[5, 20]], expected: [], params: ['contacts'] },
  ],
  nudge: 'Inside a for loop over contacts, use an if to decide which scores get added to hostiles with .append().',
  hint: [
    'def get_hostiles(contacts):',
    '    hostiles = []',
    '    for score in contacts:',
    '        if score >= 50:',
    '            hostiles.append(score)',
    '    return hostiles',
    '',
    'Watch the indentation: the if is inside the for, and return is outside the loop',
    '(lined up with "for"), so it runs once after every contact is checked.',
  ].join('\n'),
  starterCode: [
    'def get_hostiles(contacts):',
    '    hostiles = []',
    '    # Loop through contacts and append scores >= 50',
    '    return hostiles',
    '',
  ].join('\n'),
  reward: { isk: 1200, xp: 250 },
  applyEffects: (ship) => installSubroutine('get_hostiles')(ship),
  successMessage: 'Target filter online. Only real threats get locked.',
  successDetails: (ship) => [`Subroutine loaded: get_hostiles · ${ship.subroutines.length} total`],
};

export const MISSION_07: Mission = {
  id: 'm07-pirate-skirmish',
  code: 'MISSION 07',
  title: 'Pirate Skirmish',
  concept: 'Boss: dicts + if + def',
  briefing: [
    "A Serpentis scout is jamming our guns! Write a function fire_solution(target) where target is a dict like {'distance': 12, 'shield': 40}. Return 'FIRE' if target['distance'] <= 15 and target['shield'] < 50, otherwise return 'HOLD'.",
    'Everything you have learned in one function. Get it right and the guns are ours again.',
  ],
  checks: [],
  functionChecks: [
    { id: 'fire-close-weak', fn: 'fire_solution', args: [{ distance: 12, shield: 40 }], expected: 'FIRE', params: ['target'] },
    { id: 'hold-far', fn: 'fire_solution', args: [{ distance: 20, shield: 30 }], expected: 'HOLD', params: ['target'] },
    { id: 'hold-shielded', fn: 'fire_solution', args: [{ distance: 10, shield: 60 }], expected: 'HOLD', params: ['target'] },
  ],
  nudge: 'Both conditions must be true to fire. Python joins two conditions with the word and.',
  hint: [
    'def fire_solution(target):',
    '    if target["distance"] <= 15 and target["shield"] < 50:',
    '        return "FIRE"',
    '    else:',
    '        return "HOLD"',
    '',
    'target["distance"] reads a value from the dict, like in Mission 04.',
    'and is True only when both sides are True.',
    '"FIRE" and "HOLD" must be capitals, exactly.',
  ].join('\n'),
  starterCode: [
    'def fire_solution(target):',
    '    # Return "FIRE" or "HOLD"',
    '    return "HOLD"',
    '',
  ].join('\n'),
  reward: { isk: 1500, xp: 350 },
  applyEffects: (ship) => installSubroutine('fire_solution')(ship),
  successMessage: 'Fire solution locked. The Serpentis scout broke off and ran.',
  successDetails: (ship) => [
    `Subroutine loaded: fire_solution · ${ship.subroutines.length} total`,
    ship.dps > 0 ? `Weapons hot: ${ship.dps} DPS` : 'Tip: fit a Civilian Pulse Laser in the Shipyard to give the guns some bite.',
  ],
};

export const MISSION_08: Mission = {
  id: 'm08-subspace-decryption',
  code: 'MISSION 08',
  title: 'Subspace Decryption',
  concept: 'String methods',
  briefing: [
    "An encrypted Concord beacon arrived garbled: '  jita-4::safe::900  '. Write a function parse_beacon(raw) that strips whitespace, splits by '::', and returns a dict: {'system': 'JITA-4', 'status': 'SAFE', 'reward': 900} (with reward as an int).",
    'Clean it, cut it, shape it. I will feed it a second beacon too, so it has to work for any message.',
  ],
  checks: [],
  functionChecks: [
    {
      id: 'beacon-jita',
      fn: 'parse_beacon',
      args: ['  jita-4::safe::900  '],
      expected: { system: 'JITA-4', status: 'SAFE', reward: 900 },
      params: ['raw'],
    },
    {
      id: 'beacon-amarr',
      fn: 'parse_beacon',
      args: ['amarr::war::1200'],
      expected: { system: 'AMARR', status: 'WAR', reward: 1200 },
      params: ['raw'],
    },
  ],
  nudge: 'Three fixes: .strip() the raw text first, .upper() the two words, and int() the reward.',
  hint: [
    'def parse_beacon(raw):',
    '    parts = raw.strip().split("::")',
    '    return {',
    '        "system": parts[0].upper(),',
    '        "status": parts[1].upper(),',
    '        "reward": int(parts[2]),',
    '    }',
    '',
    '.strip() removes spaces at both ends. .split("::") cuts the text into a list.',
    'int("900") turns the text "900" into the number 900.',
  ].join('\n'),
  starterCode: [
    'def parse_beacon(raw):',
    '    # 1) strip the spaces  2) split on "::"  3) build the dict',
    '    parts = raw.split("::")',
    '    return {"system": parts[0], "status": parts[1], "reward": parts[2]}',
    '',
  ].join('\n'),
  reward: { isk: 1400, xp: 300 },
  applyEffects: (ship) => installSubroutine('parse_beacon')(ship),
  successMessage: 'Beacon decrypted. Jita-4 reads safe.',
  successDetails: (ship) => [`Subroutine loaded: parse_beacon · ${ship.subroutines.length} total`],
};

export const MISSION_09: Mission = {
  id: 'm09-damaged-sensor-buffer',
  code: 'MISSION 09',
  title: 'Damaged Sensor Buffer',
  concept: 'try / except',
  briefing: [
    "Corrupted telemetry packets sometimes contain text like 'ERR' instead of numbers. Write a function safe_read_readings(packets) that converts valid numeric strings in a list to integers and skips any invalid strings using try/except.",
    'int("ERR") crashes. Catch the crash, skip the bad packet, keep going.',
  ],
  checks: [],
  functionChecks: [
    {
      id: 'readings-mixed',
      fn: 'safe_read_readings',
      args: [['120', 'ERR', '45', 'N/A', '300']],
      expected: [120, 45, 300],
      params: ['packets'],
    },
    { id: 'readings-zero', fn: 'safe_read_readings', args: [['7', 'oops', '0']], expected: [7, 0], params: ['packets'] },
  ],
  sourceChecks: [
    {
      id: 'uses-try-except',
      pattern: /^\s*try\s*:[\s\S]*^\s*except\b/m,
      objective: 'Handle bad packets with `try:` and `except ValueError:`.',
      failMessage: 'Use a try/except block so a bad packet is caught instead of crashing.',
      passMessage: 'Bad packets are caught with try/except.',
      example: 'try:\n    clean.append(int(p))\nexcept ValueError:\n    pass',
    },
  ],
  nudge: 'Put the int() conversion inside try:. If it fails, except ValueError: runs instead, and you just move on.',
  hint: [
    'def safe_read_readings(packets):',
    '    clean = []',
    '    for p in packets:',
    '        try:',
    '            clean.append(int(p))',
    '        except ValueError:',
    '            pass',
    '    return clean',
    '',
    'pass means "do nothing": the bad packet is skipped.',
  ].join('\n'),
  starterCode: [
    'def safe_read_readings(packets):',
    '    clean = []',
    '    # Loop through packets, convert each to int inside try/except ValueError',
    '    return clean',
    '',
  ].join('\n'),
  reward: { isk: 1600, xp: 350 },
  applyEffects: (ship) => installSubroutine('safe_read_readings')(ship),
  successMessage: 'Sensor buffer stable. Garbage packets dropped cleanly.',
  successDetails: (ship) => [`Subroutine loaded: safe_read_readings · ${ship.subroutines.length} total`],
};

export const MISSION_10: Mission = {
  id: 'm10-fleet-warp-calculator',
  code: 'MISSION 10',
  title: 'Fleet Warp Calculator',
  concept: 'List comprehensions',
  briefing: [
    "Upgrade our nav computer to filter warp-ready drones in one clean pass. Write a function warp_ready_names(drones) that takes a list of dicts like [{'name': 'Hornet-1', 'fuel': 80}, {'name': 'Hobgoblin-2', 'fuel': 20}] and returns a list of names where fuel >= 50.",
    'One line, one list comprehension. That is the Pythonic way.',
  ],
  checks: [],
  functionChecks: [
    {
      id: 'warp-mixed',
      fn: 'warp_ready_names',
      args: [
        [
          { name: 'Hornet-1', fuel: 80 },
          { name: 'Hobgoblin-2', fuel: 20 },
          { name: 'Vespa-3', fuel: 55 },
        ],
      ],
      expected: ['Hornet-1', 'Vespa-3'],
      params: ['drones'],
    },
    { id: 'warp-empty', fn: 'warp_ready_names', args: [[]], expected: [], params: ['drones'] },
  ],
  sourceChecks: [
    {
      id: 'uses-comprehension',
      pattern: /\[[^\n]*\bfor\b[^\n]*\bin\b[^\n]*\]/,
      objective: 'Build the list with a list comprehension: `[... for d in drones if ...]`.',
      failMessage: 'Use a list comprehension, e.g. [d["name"] for d in drones if d["fuel"] >= 50].',
      passMessage: 'Built with a list comprehension.',
      example: 'return [d["name"] for d in drones if d["fuel"] >= 50]',
    },
  ],
  nudge: 'A list comprehension reads: [what to keep  for each item in list  if condition].',
  hint: [
    'def warp_ready_names(drones):',
    '    return [d["name"] for d in drones if d["fuel"] >= 50]',
    '',
    'Same as a for loop with an if and .append(), squeezed into one line:',
    '    names = []',
    '    for d in drones:',
    '        if d["fuel"] >= 50:',
    '            names.append(d["name"])',
  ].join('\n'),
  starterCode: [
    'def warp_ready_names(drones):',
    '    # Return the names of drones with fuel >= 50, using a list comprehension',
    '    return []',
    '',
  ].join('\n'),
  reward: { isk: 2000, xp: 500 },
  applyEffects: (ship) => installSubroutine('warp_ready_names')(ship),
  successMessage: 'Nav computer upgraded. Fleet warp list computes in one pass.',
  successDetails: (ship) => [`Subroutine loaded: warp_ready_names · ${ship.subroutines.length} total`],
};

export const MISSIONS: Mission[] = [
  MISSION_01,
  MISSION_02,
  MISSION_03,
  MISSION_04,
  MISSION_05,
  MISSION_06,
  MISSION_07,
  MISSION_08,
  MISSION_09,
  MISSION_10,
];

export function getMission(id: string): Mission | undefined {
  return MISSIONS.find((m) => m.id === id);
}
