# NEW EDEN // PY-CORE: Milestone 1 (Playable MVP) + upgrade passes 1–3 + Combat & Cutaway v1

An EVE-inspired, Python-learning RPG. Short micro-missions, instant stat payoff,
plain-English errors. Real Python runs in the browser via Pyodide; no backend.

## Run it

```bash
npm install      # also copies the Pyodide runtime into public/pyodide
npm run dev      # http://localhost:5173
npm run build    # type-check + production build into dist/
npm run preview  # serve dist/
```

Node 18+ required. Python runs fully offline from `public/pyodide`, inside a Web Worker. The Monaco editor loads
from the jsDelivr CDN; if it can't load within 8 s the console falls back to a plain textarea
(Ctrl/Cmd+Enter and Tab still work). Set `VITE_PYODIDE_INDEX_URL` to load Pyodide from elsewhere.

## Starting state

| Field | Value |
|---|---|
| Ship | IMS Rustbucket (Frigate) |
| ISK | 100 |
| Hull | 45/100 |
| Capacitor | 20/100 |
| reactorPower | 0 |
| navOnline / shieldsOnline / hudEnhanced | false |
| XP | 0 |

## Core loop

1. Bridge HUD: top bar (ship, ISK, XP, Python status), left tabs (Mission / Shipyard),
   center Python console, right telemetry + event log.
2. **MISSION 01 "Cold Boot"**: AURA briefing, three objectives that tick ✓/✗ after each run,
   collapsible hint.
3. **Run Code** (button or Ctrl/Cmd+Enter) executes the code in a fresh Python namespace and checks:
   - `ship_name` exists, is `str`, and is not blank
   - `reactor_power` exists, is `int` (not `bool`/`float`), and equals `100`
   - `shields_online` exists, is `bool`, and equals `True`
4. **Success**: `ship.name = ship_name`, `reactorPower = 100`, `shieldsOnline = true`, green log entry.
   `+500 ISK / +100 XP` are paid on the first clear only; replays still apply ship effects.
5. **Failure**: progress is never reset. The log shows either a translated Python error
   (line number, offending line, likely fix) or each check as ✓/✗ with a one-line `Fix:` example.
   The error line is also marked in Monaco.
6. **Shipyard**: "Basic Thrusters & HUD" (Navigation, 250 ISK) sets `navOnline`, `hudEnhanced`,
   and repairs +25 hull (45 → 70). One purchase only; the buy button explains any ISK shortfall.
7. **Reset Code** restores the starter code. **Reset save** (two clicks) wipes all progress.

All state persists to `localStorage` (`py-core-save`) via zustand `persist`.

## Architecture

```
src/
  types/game.ts            Shared types
  data/missions.ts         Mission definitions: checks, hint, starter code, reward, effects
  data/upgrades.ts         Shipyard catalogue
  engine/pythonWorker.ts   Web Worker: Pyodide boot + per-run harness
  engine/pythonRunner.ts   Worker lifecycle, 2000 ms timeout, plain-English error translation
  engine/missionValidator.ts  Per-variable checks with beginner-friendly diagnostics
  store/useGameStore.ts    Zustand store + persistence; reward de-duplication; purchases
  components/              TopBar, ShipTelemetryPanel, MissionBriefPanel, CodeConsolePanel,
                           EventLogPanel, ShipyardPanel
```

Adding a mission: append a `Mission` to `data/missions.ts` with its `checks`, `starterCode`,
`reward`, and `applyEffects`. The validator and UI are data-driven.

## Error translations covered

Run timeout, missing colon, missing indented block, misaligned indentation, `=` vs `==`,
dict KeyError, missing value after `=`, unclosed string, unexpected indentation, curly quotes, lowercase
`true/false`, unquoted text (NameError), `input()` use, wrong type (quoted numbers/booleans,
`100.0`, `1` for `True`), wrong value, blank string, missing or misspelled variable.

## Upgrade pass 1

### Python worker + 2000 ms timeout
- `engine/pythonWorker.ts` owns Pyodide; `engine/pythonRunner.ts` talks to it by message.
- Each run gets 2000 ms (timer starts only once Pyodide is booted). On timeout the worker is
  terminated, a fresh one boots in the background, and the log explains the likely endless loop.
  The UI never freezes and the editor code is untouched.
- Every run still uses a fresh Python namespace. Lists and dicts are now probed too.

### HUD and upgrade cues
- Telemetry: Hull and Capacitor bars; Reactor, Shields and Nav & HUD status pills.
- With `hudEnhanced`, an **Enhanced Telemetry** grid appears (hull integrity, capacitor, reactor
  output, threat/evasion, ore hold, cargo, missions cleared). Before that, a locked teaser shows.
- Installing an upgrade flashes an "Upgrade installed" banner. Shipyard cards preview each change
  as before → after and show an ISK progress bar when you can't afford them yet.

### Missions 02–04, switcher, two-step help
| Mission | Concept | Checks | Reward |
|---|---|---|---|
| 02 Proximity Alert | if / else | `threat_level` int 1–10; `evade_thrusters` == `threat_level >= 5`; code has `if threat_level…:` + `else:` | 600 ISK / 125 XP |
| 03 Belt Sweep | for loops | `ore_yields == [120, 85, 210, 95]`; `total_ore == 510`; `for … in ore_yields:`; `total_ore +=` | 750 ISK / 150 XP |
| 04 Cargo Manifest | dicts | `tritanium_count == 200` read via `cargo_bay["tritanium"]`; `cargo_bay == {"tritanium": 250, "pyerite": 75}` updated via its key | 900 ISK / 175 XP |

- Code-shape checks ignore comments, so typing the answer directly (e.g. `total_ore = 510`) is caught.
- Mission switcher lists all missions with concept, reward, and ✓ when cleared. Drafts are saved per mission.
- Help is two steps: **Give me a nudge** (one sentence), then **Show full hint** (worked example).
- Mission effects feed the HUD: threat level/evasion (02), ore hold (03), cargo (04).

### Save compatibility
The save key stays `py-core-save` at version 1. A custom `merge` fills new ship fields with
defaults, so Milestone 1 saves load with ISK, XP, completed missions and drafts intact.

## Upgrade pass 2: modules, functions, ship classes

### Shipyard modules
| Module | Slot | Price | Effect |
|---|---|---|---|
| Basic Thrusters & HUD | Navigation | 250 | Nav online, Enhanced HUD, +25 hull |
| Reinforced Bulkheads | Defense | 450 | Max hull +50 (100 → 150), +50 hull |
| Capacitor Booster I | Core | 600 | Max capacitor +80 (100 → 180), refill to full |
| Civilian Pulse Laser | Weapons | 850 | +25 DPS, Weapons pill + Enhanced Telemetry weapon readout |

Max boosts apply before repairs/refills. The spec said "+80 (to 100)" for the booster; this build reads it as +80 to 180.

### Function checks (Missions 05–07)
`FunctionCheck` calls a player-defined function after their code runs, with deep-copied test arguments,
inside the same worker and 2000 ms budget. Each call reports missing / not a function / crashed (translated
error with line) / returned value. Extra help: `None` → "add a return line", case-only string mismatch,
short list → "return is indented inside the loop".

| Mission | Concept | Calls | Reward |
|---|---|---|---|
| 05 Shield Harmonics | def & return | `calc_shield_boost(20, 10) == 50`, `(0, 15) == 45` | 1000 ISK / 200 XP |
| 06 Target Lock Filter | functions + loops | `get_hostiles([10, 75, 50, 30, 90]) == [75, 50, 90]`, `([5, 20]) == []` | 1200 ISK / 250 XP |
| 07 Pirate Skirmish | dicts + if + def | `fire_solution({"distance": 12, "shield": 40}) == "FIRE"`, `(20, 30)` and `(10, 60)` → `"HOLD"` | 1500 ISK / 350 XP |

Clearing 05–07 adds the function to the ship's subroutine list (shown in Enhanced Telemetry).

### Ship class
Derived from installed modules: 0 → Rookie Frigate (Rustbucket), 1–2 → Refitted Frigate,
3+ → Assault Destroyer. Shown in the top bar and as a tier meter on Ship Telemetry; a promotion
flashes a banner and logs an event.

## Upgrade pass 3: focus polish

### Sound (`engine/soundEffects.ts`)
Web Audio synth tones only, through a quiet master gain and a low-pass filter: soft tick on Run,
rising two-note chime on a pass, drill clear, purchase or import, and a low muted double pulse on
errors. Toggle **♪ Sound on/off** in the top bar; the choice is stored in `localStorage` under
`py-core-sound` (separate from the game save). Audio starts on the first click, as browsers require.

### Quick Drill (`data/drills.ts`)
**⚡ Quick Drill** above the mission list builds a random 1–3 line exercise from five templates
(variables, if/else, for, dicts, def) with randomized values, never the same topic twice in a row.
It uses the normal console, checks, nudge/hint and error help. Clearing a drill pays +100 ISK / +25 XP
once per drill, adds to **drills cleared**, and updates the **daily streak** (consecutive local days with
at least one drill; shown as 🔥 Nd in the top bar). Only the template id + seed is saved.

### Progress strip and endgame module
The top bar shows one segment per story mission (`X/7 missions`). The spec said /10; it counts the
real mission list, so it grows automatically when missions are added.
**Cruiser Reactor & Aegis Array** (Core, 2,500 ISK) sets max hull 250 and max capacitor 200, fills
both, and promotes the class to **Tech-II Cruiser**. It unlocks after the other four modules are fitted,
so its "max out" values can't be overtaken by a later purchase.

### Export / Import
**Export** downloads `py-core-save.json` (the exact `py-core-save` contents). **Import** reads such a
file, checks it has ship and pilot data, then loads it through the same merge that upgrades old saves.
An invalid file is rejected and current progress is left untouched.

## Combat & Cutaway v1

A **Tactical Combat** tab (next to Bridge) runs fights driven by two player-written functions:

```python
def allocate_power(reactor_output, ship_status) -> {"weapons": int, "shields": int, "helm": int}
def select_action(ship_status, enemy_status) -> "FIRE" | "BOOST_SHIELD" | "EVADE"
```

**Each tick** (`engine/combatSim.ts`): `allocate_power` runs in the Python worker → power is clamped to the
reactor (trimmed from the largest system, with a note) → weapons charge (20 + 15/power), shields regenerate
(2/power) → `select_action` runs with the updated status → the action resolves (FIRE needs 100% charge;
damage 10 + 0.6×DPS + 3/weapons power; BOOST_SHIELD +6 +3/power; EVADE +20% dodge) → the enemy regenerates,
charges and fires (dodge chance 3% + 6% per helm power, halved without navigation). The RNG is seeded per
fight and tick. A Python error, wrong return shape or timeout pauses the fight without advancing the tick.

`ship_status`: hull, max_hull, shield, max_shield, weapon_charge, reactor_output, evasion (%), tick.
`enemy_status`: name, hull, max_hull, shield, max_shield, weapon_charge.

**Ship stats** come from the save: reactor 3 (+3 after Mission 01 sets reactor_power 100, +2 Capacitor Booster,
+4 Cruiser Reactor), shield 10 (30 with shields online, +20 Cruiser), hull = current ship hull, DPS from the laser.

**Encounters** (`data/encounters.ts`): Pirate Scout (300 ISK / 50 XP), Pirate Cutter (650 / 100),
Raider Frigate (1200 / 180), paid on every victory. With the starter code a base ship beats the Scout and
Cutter, and wins about 1 in 5 Raider fights; a fully fitted ship wins all three.
**Hull at 1 or less** triggers an emergency warp: the fight ends, the hull is patched to 50%, nothing else is lost.
Victory carries the fight's hull back to the ship; **Repair** docks and fixes hull for 1 ISK a point.

**Controls**: Engage, ❚❚ Pause, ▶| Step Tick (+1), ▶▶ Auto-Tick (1.5 s), Break off (keeps damage taken).
The subroutine editor has **Apply code** (Ctrl/Cmd+Enter), which test-calls both functions and only loads
code that works; "Unapplied changes" shows when the editor differs from what the ship runs.

**Cutaway** (`components/ShipCutawayView.tsx`, Canvas 2D): oblique-projected, extruded hulls with bevels and
drop shadows, three-layer parallax starfield and drifting nebulae. Player rooms: Reactor (core glow + colored
power pips), Shields (emitter arcs + translucent bubble scaled to shield), Helm (pips + engine plumes that flare
on EVADE), Weapons (turret + charge bar), Cargo/Hull (integrity bar, cracks and sparks when low). Per tick:
outgoing/incoming bolts, shield ripples, hull sparks with a red room highlight, cyan highlight on newly powered
rooms, evasive drift, explosion on victory, warp streaks on retreat. Hover a room for its live numbers.
Honors `prefers-reduced-motion`. Live fights aren't saved: a reload ends the fight with no penalty.

## Sector Ops & Missions 08–10

**Sector Ops** is a third main tab (Bridge · Sector Ops · Tactical Combat) for repeatable income between
missions and fights. Engine: `engine/sectorOps.ts`; UI: `components/SectorOpsPanel.tsx`.

| Run | Cost | Reward | Notes |
| --- | --- | --- | --- |
| Asteroid Belt Mining Run | 15 capacitor | 150–350 ISK + refined ore to the hold | `150 + 200 × min(1, 0.5·min(1, dps/25) + 0.5·hudEnhanced)`. 3.6 s sweep over 3 nodes. |
| Derelict Salvage Scan | 10 capacitor | 180–250 ISK + 20–30 XP with HUD+, else 120–190 ISK + 10–20 XP | No hull risk. 1.8 s clean scan with HUD+, 3.2 s noisy scan without. |
| Repair & Recharge at Station | 50 ISK (free under 50 ISK) | hull and capacitor to max | Disabled when already full. |

**refine_ore(yield_list)**: each mining node is a list of 4–5 chunk sizes (5–60). The run calls the player's
`refine_ore` once per node in the Python worker. The editor starts with a working default (keep chunks ≥ 20);
if the function isn't defined at all, the same default runs in JS. The return must be an `int`; negatives count
as 0 and anything above the raw ore is capped with a note. If the code errors, times out or returns the wrong
type, the run aborts with a plain-English message **before** any capacitor is spent. **Test refine_ore**
dry-runs it on `[12, 45, 8, 30, 52]`. Runs block while a fight is active. A run keeps going if you switch tabs.

**Cutaway**: `ShipCutawayView` takes an optional `opsRun` (`{kind, start, duration, clean}`). Mining draws three
rotating asteroids, a wobbling beam from the weapons bay to the active node (which shrinks as it's mined), and
ore pulses arcing back to the cargo room. Salvage draws a grey derelict with a cyan scan sweep (jittery and
two-pass without HUD+) and scrap pulses to cargo.

**Save**: new persisted fields `opsCode` and `opsRecord` (`miningRuns`, `salvageRuns`, `iskEarned`) are filled
in by `merge`; `view` can now be `'ops'`. Persist version stays 1.

| Mission | Concept | Checks | Reward |
| --- | --- | --- | --- |
| 08 Subspace Decryption | string methods | `parse_beacon("  jita-4::safe::900  ") == {"system": "JITA-4", "status": "SAFE", "reward": 900}`, plus `"amarr::war::1200"` | 1400 ISK / 300 XP |
| 09 Damaged Sensor Buffer | try / except | `safe_read_readings(["120","ERR","45","N/A","300"]) == [120, 45, 300]`, plus `["7","oops","0"]` → `[7, 0]`; source must use `try:` … `except` | 1600 ISK / 350 XP |
| 10 Fleet Warp Calculator | list comprehensions | `warp_ready_names([...Hornet-1 80, Hobgoblin-2 20, Vespa-3 55]) == ["Hornet-1", "Vespa-3"]`, plus `[]` → `[]`; source must use a comprehension | 2000 ISK / 500 XP |

Dict mismatches now list each wrong key, e.g. `'reward' is '900' (text, needs int()) but should be 900`.
The top-bar strip now shows 10 real missions.

## Known limits

- Monaco needs network access to jsDelivr; offline play uses the textarea fallback.
