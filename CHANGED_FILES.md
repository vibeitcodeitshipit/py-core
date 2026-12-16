# PY-CORE Combat & Cutaway v1: new and changed files

Paste each file at its path. New this round: src/data/encounters.ts, src/engine/combatSim.ts, src/components/ShipCutawayView.tsx, src/components/TacticalCombatPanel.tsx, src/components/PyEditor.tsx. Everything else is unchanged from pass 3.

## `src/App.tsx`

```tsx
import { useEffect } from 'react';
import TopBar from './components/TopBar';
import ShipTelemetryPanel from './components/ShipTelemetryPanel';
import MissionBriefPanel from './components/MissionBriefPanel';
import CodeConsolePanel from './components/CodeConsolePanel';
import EventLogPanel from './components/EventLogPanel';
import ShipyardPanel from './components/ShipyardPanel';
import TacticalCombatPanel from './components/TacticalCombatPanel';
import { loadPython } from './engine/pythonRunner';
import { useGameStore, type LeftTab, type MainView } from './store/useGameStore';

const TABS: { id: LeftTab; label: string }[] = [
  { id: 'mission', label: 'Mission' },
  { id: 'shipyard', label: 'Shipyard' },
];

const VIEWS: { id: MainView; label: string }[] = [
  { id: 'bridge', label: 'Bridge' },
  { id: 'combat', label: 'Tactical Combat' },
];

function ViewTabs() {
  const view = useGameStore((s) => s.view);
  const setView = useGameStore((s) => s.setView);
  const inFight = useGameStore((s) => s.combat?.status === 'active' || s.combat?.status === 'ready');
  return (
    <nav role="tablist" aria-label="Main view" className="flex gap-1 border-b border-hull-600/70 bg-hull-900/60 px-3 pt-2">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          role="tab"
          aria-selected={view === v.id}
          onClick={() => setView(v.id)}
          className={`rounded-t-md border border-b-0 px-4 py-1.5 font-mono text-xs font-semibold uppercase tracking-widest transition-colors ${
            view === v.id ? 'border-hull-600 bg-hull-800 text-aura' : 'border-transparent text-slate-500 hover:text-slate-300'
          }`}
        >
          {v.label}
          {v.id === 'combat' && inFight && (
            <span className="ml-2 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-alert align-middle" />
          )}
        </button>
      ))}
    </nav>
  );
}

export default function App() {
  const leftTab = useGameStore((s) => s.leftTab);
  const setLeftTab = useGameStore((s) => s.setLeftTab);
  const addLog = useGameStore((s) => s.addLog);
  const view = useGameStore((s) => s.view);

  // Warm up the Python core in the background so the first Run is instant.
  useEffect(() => {
    loadPython().catch((err: unknown) => {
      addLog('error', 'Python core failed to boot.', [
        'Check your connection and reload the page. Your progress is saved.',
        String(err instanceof Error ? err.message : err),
      ]);
    });
  }, [addLog]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopBar />
      <ViewTabs />
      {view === 'combat' ? (
        <main className="flex min-h-0 flex-1 flex-col p-3">
          <TacticalCombatPanel />
        </main>
      ) : (
        <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-12">
          <section className="flex min-h-0 flex-col gap-3 lg:col-span-3">
            <div role="tablist" aria-label="Left panel" className="flex gap-1 rounded-lg border border-hull-600/70 bg-hull-900/80 p-1">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={leftTab === t.id}
                  onClick={() => setLeftTab(t.id)}
                  className={`flex-1 rounded-md px-3 py-1.5 font-mono text-xs font-semibold uppercase tracking-widest transition-colors ${
                    leftTab === t.id ? 'bg-hull-700 text-aura' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{leftTab === 'mission' ? <MissionBriefPanel /> : <ShipyardPanel />}</div>
          </section>

          <section className="flex min-h-[420px] flex-col lg:col-span-6 lg:min-h-0">
            <CodeConsolePanel />
          </section>

          <section className="flex min-h-0 flex-col gap-3 lg:col-span-3">
            <ShipTelemetryPanel />
            <EventLogPanel />
          </section>
        </main>
      )}
    </div>
  );
}
```

## `src/components/PyEditor.tsx`

```tsx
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
```

## `src/components/ShipCutawayView.tsx`

```tsx
// 2.5D cutaway of the player's ship (left) and the enemy (right), drawn on a canvas.
// The deck is projected obliquely and extruded for depth; rooms light up from live combat state,
// and each tick report plays bolts, shield ripples, sparks, evasive drift and engine flares.

import { useEffect, useRef, useState } from 'react';
import type { CombatState, EncounterDef, PowerAllocation, ShipRoom, TickReport } from '../types/game';

const W = 960;
const H = 400;
const DEPTH = 24;
const SCALE = 1.3;
const SKEW_X = 0.35;
const SQUASH_Y = 0.62;

type Pt = [number, number];

interface ViewShip {
  hull: number;
  maxHull: number;
  shield: number;
  maxShield: number;
  charge: number;
  reactor: number;
  power: PowerAllocation;
  dps: number;
}

export interface CutawayProps {
  combat: CombatState | null;
  encounter: EncounterDef | null;
  /** Ship stats shown when no fight is running. */
  idleShip: ViewShip;
  shipName: string;
}

// ── Geometry (deck coordinates; x = length toward the nose, y = beam) ──
const PLAYER_HULL: Pt[] = [
  [0, 32], [34, 6], [120, 0], [228, 12], [300, 60], [228, 108], [120, 120], [34, 114], [0, 88],
];
const PLAYER_ROOMS: Record<ShipRoom, { rect: [number, number, number, number]; label: string }> = {
  helm: { rect: [16, 36, 70, 84], label: 'HELM' },
  cargo: { rect: [78, 16, 142, 56], label: 'CARGO' },
  reactor: { rect: [78, 64, 142, 104], label: 'REACTOR' },
  shields: { rect: [150, 22, 208, 98], label: 'SHIELDS' },
  weapons: { rect: [216, 40, 268, 80], label: 'WEAPONS' },
};
const ENEMY_HULL: Pt[] = [
  [0, 60], [60, 8], [150, 0], [210, 20], [240, 4], [250, 60], [240, 116], [210, 100], [150, 120], [60, 112],
];
const ENEMY_ROOMS: [number, number, number, number][] = [
  [30, 44, 80, 76],
  [92, 22, 150, 58],
  [92, 62, 150, 98],
  [162, 30, 226, 90],
];

const PLAYER_ORIGIN: Pt = [72, 150];
const ENEMY_ORIGIN: Pt = [556, 150];

function project(o: Pt, p: Pt, dy = 0): Pt {
  return [o[0] + (p[0] + p[1] * SKEW_X) * SCALE, o[1] + p[1] * SQUASH_Y * SCALE + dy];
}
function rectPts(r: [number, number, number, number]): Pt[] {
  return [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
}
function pathOf(ctx: CanvasRenderingContext2D, pts: Pt[]) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}
function centerOf(pts: Pt[]): Pt {
  return [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
}
function inside(pt: Pt, poly: Pt[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const ease = (t: number) => 1 - (1 - t) * (1 - t);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

// ── Background ──
interface Star { x: number; y: number; r: number; speed: number; a: number }
function makeStars(): Star[] {
  const stars: Star[] = [];
  const layers = [ { n: 90, r: 0.6, speed: 4, a: 0.35 }, { n: 50, r: 1, speed: 10, a: 0.55 }, { n: 20, r: 1.5, speed: 22, a: 0.8 } ];
  for (const l of layers) for (let i = 0; i < l.n; i++) stars.push({ x: Math.random() * W, y: Math.random() * H, r: l.r, speed: l.speed, a: l.a * (0.6 + Math.random() * 0.4) });
  return stars;
}

interface Spark { x: number; y: number; vx: number; vy: number; born: number; life: number; color: string }
interface Fx { report: TickReport; start: number }

export default function ShipCutawayView({ combat, encounter, idleShip, shipName }: CutawayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const stars = useRef<Star[]>(makeStars());
  const sparks = useRef<Spark[]>([]);
  const fx = useRef<Fx | null>(null);
  const lastTick = useRef<number>(-1);
  const endAt = useRef<{ status: string; start: number } | null>(null);
  const roomPolys = useRef<{ room: ShipRoom; poly: Pt[] }[]>([]);
  const props = useRef({ combat, encounter, idleShip, shipName });
  props.current = { combat, encounter, idleShip, shipName };
  const [hover, setHover] = useState<{ room: ShipRoom; x: number; y: number } | null>(null);
  const hoverRef = useRef(hover);
  hoverRef.current = hover;

  // Queue animations when a new tick report arrives.
  useEffect(() => {
    const rep = combat?.reports[combat.reports.length - 1];
    if (!combat || !rep) {
      lastTick.current = combat ? combat.tick : -1;
      if (!combat || combat.status === 'ready') endAt.current = null;
      return;
    }
    if (rep.tick !== lastTick.current) {
      lastTick.current = rep.tick;
      fx.current = { report: rep, start: performance.now() };
    }
    if ((combat.status === 'victory' || combat.status === 'retreat') && endAt.current?.status !== combat.status) {
      endAt.current = { status: combat.status, start: performance.now() + 1100 };
    }
  }, [combat]);

  // Render loop.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    let scale = 1;

    const resize = () => {
      const w = wrapRef.current?.clientWidth ?? W;
      const dpr = window.devicePixelRatio || 1;
      scale = w / W;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(H * scale * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${H * scale}px`;
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (wrapRef.current) ro.observe(wrapRef.current);

    const spawnSparks = (x: number, y: number, color: string, n: number, now: number) => {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = 40 + Math.random() * 140;
        sparks.current.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, born: now, life: 350 + Math.random() * 400, color });
      }
    };
    const fired = new Set<string>();

    const draw = (now: number) => {
      const { combat: c, encounter: enc, idleShip: idle } = props.current;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const t = now / 1000;

      // Space background with parallax stars and drifting nebula.
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#060a12');
      bg.addColorStop(1, '#0a0f1c');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      const neb = (x: number, y: number, r: number, col: string) => {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, col);
        g.addColorStop(1, 'transparent');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      };
      neb(260 + Math.sin(t * 0.05) * 30, 90, 260, 'rgba(34,211,238,0.07)');
      neb(760 + Math.cos(t * 0.04) * 30, 320, 280, 'rgba(168,85,247,0.08)');
      neb(520, 40, 200, 'rgba(245,158,11,0.04)');
      for (const s of stars.current) {
        const x = (((s.x - (reduced ? 0 : t * s.speed)) % W) + W) % W;
        ctx.globalAlpha = s.a * (0.75 + 0.25 * Math.sin(t * 2 + s.x));
        ctx.fillStyle = '#dbeafe';
        ctx.fillRect(x, s.y, s.r, s.r);
      }
      ctx.globalAlpha = 1;

      const ship: ViewShip = c
        ? { ...c.player, power: c.power, dps: c.player.dps }
        : idle;
      const rep = fx.current?.report ?? null;
      const el = fx.current ? now - fx.current.start : 99999;
      const end = endAt.current;
      const endT = end ? clamp01((now - end.start) / 1200) : 0;

      // Player offsets: idle bob, evasive drift, warp-out on retreat.
      let pdx = 0;
      let pdy = reduced ? 0 : Math.sin(t * 1.2) * 3;
      if (rep?.evading && el < 1300) pdy += -Math.sin(clamp01(el / 1300) * Math.PI) * 26;
      if (end?.status === 'retreat' && now > end.start) pdx = -ease(endT) * 700;
      const po: Pt = [PLAYER_ORIGIN[0] + pdx, PLAYER_ORIGIN[1] + pdy];

      const enemyAlive = Boolean(c && enc) && !(end?.status === 'victory' && endT >= 1);
      const eo: Pt = [ENEMY_ORIGIN[0], ENEMY_ORIGIN[1] + (reduced ? 0 : Math.sin(t * 1.05 + 1) * 3)];

      // ── Player ship ──
      const helmPower = ship.power.helm;
      const flare = (rep?.evading && el < 1300 ? 1.8 : 1) * (0.6 + helmPower * 0.25);
      // Engine plumes
      for (const yy of [46, 74]) {
        const [x, y] = project(po, [0, yy]);
        const len = 30 + flare * 26 + (reduced ? 0 : Math.sin(t * 20 + yy) * 4);
        const g = ctx.createLinearGradient(x, y, x - len, y);
        g.addColorStop(0, 'rgba(125,211,252,0.95)');
        g.addColorStop(0.4, 'rgba(56,189,248,0.45)');
        g.addColorStop(1, 'rgba(56,189,248,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(x + 2, y - 7);
        ctx.lineTo(x - len, y);
        ctx.lineTo(x + 2, y + 7);
        ctx.closePath();
        ctx.fill();
      }
      drawSlab(ctx, po, PLAYER_HULL, ['#2b3a52', '#1a2436', '#0d131e'], '#5b7aa6');

      // Rooms
      const polys: { room: ShipRoom; poly: Pt[] }[] = [];
      const hitRoom = rep?.enemyShot?.result === 'hull' && el > 1050 && el < 2200 ? rep.enemyShot.room : null;
      const prevPower = c && c.reports.length > 1 ? c.reports[c.reports.length - 2].power : null;
      (Object.keys(PLAYER_ROOMS) as ShipRoom[]).forEach((room) => {
        const def = PLAYER_ROOMS[room];
        const poly = rectPts(def.rect).map((p) => project(po, p));
        polys.push({ room, poly });
        const lit = roomLevel(room, ship);
        pathOf(ctx, poly);
        const base = ROOM_COLORS[room];
        ctx.fillStyle = `rgba(${base},${0.12 + 0.3 * lit})`;
        ctx.fill();
        // Highlight: damaged (red) or newly powered (cyan).
        const powered =
          rep && prevPower && el < 1200 && (room === 'weapons' || room === 'shields' || room === 'helm')
            ? rep.power[room] > prevPower[room]
            : false;
        ctx.lineWidth = hitRoom === room ? 2.5 : 1.2;
        ctx.strokeStyle = hitRoom === room ? `rgba(248,113,113,${0.6 + 0.4 * Math.sin(now / 60)})` : powered ? 'rgba(103,232,249,0.95)' : `rgba(${base},0.55)`;
        ctx.stroke();
        if (hoverRef.current?.room === room) {
          ctx.strokeStyle = 'rgba(255,255,255,0.8)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        const [cx, cy] = centerOf(poly);
        drawRoomDetail(ctx, room, cx, cy, ship, t, reduced);
        ctx.font = '600 9px ui-monospace, Menlo, monospace';
        ctx.fillStyle = 'rgba(226,232,240,0.75)';
        ctx.textAlign = 'center';
        ctx.fillText(def.label, cx, poly[0][1] + 10);
      });
      roomPolys.current = polys;

      // Hull damage cues
      const hullPct = ship.hull / ship.maxHull;
      if (hullPct < 0.5) {
        const n = hullPct < 0.25 ? 3 : 1;
        for (let i = 0; i < n; i++) {
          if (Math.random() < 0.08) {
            const [x, y] = project(po, [60 + Math.random() * 180, 20 + Math.random() * 80]);
            spawnSparks(x, y, '#fbbf24', 3, now);
          }
        }
      }

      // Player shield bubble
      const pCenter = project(po, [150, 60]);
      drawShield(ctx, pCenter, 236, 100, ship.shield / Math.max(1, ship.maxShield), '103,232,249', t, rep && el < 900 && rep.shieldBoost > 0 ? 1 - el / 900 : 0);

      // ── Enemy ship ──
      if (c && enc && enemyAlive) {
        const eShake = rep?.playerShot?.result === 'hull' && el > 450 && el < 750 ? Math.sin(el / 15) * 3 : 0;
        const eoS: Pt = [eo[0] + eShake, eo[1]];
        const fade = end?.status === 'victory' ? 1 - endT : 1;
        ctx.globalAlpha = fade;
        // Enemy engines (rear is the right side)
        for (const yy of [40, 80]) {
          const [x, y] = project(eoS, [250, yy]);
          const g = ctx.createLinearGradient(x, y, x + 40, y);
          g.addColorStop(0, 'rgba(251,146,60,0.9)');
          g.addColorStop(1, 'rgba(251,146,60,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(x - 2, y - 6);
          ctx.lineTo(x + 40 + (reduced ? 0 : Math.sin(t * 18 + yy) * 4), y);
          ctx.lineTo(x - 2, y + 6);
          ctx.closePath();
          ctx.fill();
        }
        drawSlab(ctx, eoS, ENEMY_HULL, ['#4a2426', '#2e1618', '#170b0c'], '#b45353');
        ENEMY_ROOMS.forEach((r, i) => {
          const poly = rectPts(r).map((p) => project(eoS, p));
          pathOf(ctx, poly);
          ctx.fillStyle = `rgba(248,113,113,${0.1 + 0.08 * Math.sin(t * 3 + i)})`;
          ctx.fill();
          ctx.strokeStyle = 'rgba(248,113,113,0.4)';
          ctx.lineWidth = 1;
          ctx.stroke();
        });
        // Enemy charge glow at the nose
        const [nx, ny] = project(eoS, [4, 60]);
        const ch = c.enemy.charge / 100;
        const g = ctx.createRadialGradient(nx, ny, 0, nx, ny, 6 + ch * 12);
        g.addColorStop(0, `rgba(254,202,202,${0.3 + ch * 0.7})`);
        g.addColorStop(1, 'rgba(248,113,113,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(nx, ny, 6 + ch * 12, 0, Math.PI * 2);
        ctx.fill();
        const eCenter = project(eoS, [125, 60]);
        drawShield(ctx, eCenter, 205, 92, c.enemy.shield / Math.max(1, c.enemy.maxShield), '251,146,60', t, 0);
        ctx.globalAlpha = 1;
        // Labels and bars
        drawBars(ctx, [eCenter[0] - 90, 22], enc.name.toUpperCase(), c.enemy.hull, c.enemy.maxHull, c.enemy.shield, c.enemy.maxShield, '#f87171');
      } else if (!c) {
        ctx.font = '600 12px ui-monospace, Menlo, monospace';
        ctx.fillStyle = 'rgba(148,163,184,0.7)';
        ctx.textAlign = 'center';
        ctx.fillText('NO CONTACT', 730, 200);
        ctx.font = '11px ui-monospace, Menlo, monospace';
        ctx.fillStyle = 'rgba(100,116,139,0.8)';
        ctx.fillText('Pick an encounter to launch', 730, 220);
      }
      drawBars(ctx, [pCenter[0] - 90, 22], props.current.shipName.toUpperCase(), ship.hull, ship.maxHull, ship.shield, ship.maxShield, '#34d399');

      // ── Bolts and impacts ──
      if (rep && c && enc) {
        const muzzle = project(po, [292, 60]);
        const eHit = project(eo, [120, 60]);
        if (rep.playerShot && el < 700) {
          const p = clamp01(el / 450);
          const target: Pt = rep.playerShot.result === 'miss' ? [eHit[0] + 60, eHit[1] - 90] : eHit;
          drawBolt(ctx, muzzle, target, p, '165,243,252');
          const key = `p${rep.tick}`;
          if (p >= 1 && !fired.has(key)) {
            fired.add(key);
            if (rep.playerShot.result === 'hull') spawnSparks(eHit[0], eHit[1], '#fdba74', 26, now);
            if (rep.playerShot.result === 'shield') spawnSparks(eHit[0] - 60, eHit[1], '#fdba74', 8, now);
          }
          if (rep.playerShot.result === 'shield' && el > 450) drawRipple(ctx, [eHit[0] - 95, eHit[1]], clamp01((el - 450) / 250), '251,146,60');
        }
        // Weapon recoil flash
        if (rep.playerShot && el < 120) {
          ctx.fillStyle = 'rgba(224,242,254,0.8)';
          ctx.beginPath();
          ctx.arc(muzzle[0], muzzle[1], 10 * (1 - el / 120), 0, Math.PI * 2);
          ctx.fill();
        }
        if (rep.enemyShot && el > 600 && el < 1400) {
          const p = clamp01((el - 600) / 450);
          const from = project(eo, [4, 60]);
          const room = rep.enemyShot.room;
          const roomCenter = room ? centerOf(rectPts(PLAYER_ROOMS[room].rect).map((pp) => project(po, pp))) : pCenter;
          let target: Pt = roomCenter;
          if (rep.enemyShot.result === 'shield') target = [pCenter[0] + 226, pCenter[1] - 10];
          if (rep.enemyShot.result === 'evaded' || rep.enemyShot.result === 'miss') target = [pCenter[0] - 400, pCenter[1] + 120];
          drawBolt(ctx, from, target, rep.enemyShot.result === 'evaded' || rep.enemyShot.result === 'miss' ? p * 1 : p, '252,165,165');
          const key = `e${rep.tick}`;
          if (p >= 1 && !fired.has(key)) {
            fired.add(key);
            if (rep.enemyShot.result === 'hull') spawnSparks(target[0], target[1], '#fca5a5', 30, now);
            if (rep.enemyShot.result === 'shield') spawnSparks(target[0], target[1], '#a5f3fc', 8, now);
          }
          if (rep.enemyShot.result === 'shield' && el > 1050) drawRipple(ctx, target, clamp01((el - 1050) / 300), '103,232,249');
        }
      }

      // Victory explosion
      if (end?.status === 'victory' && now > end.start && endT < 1) {
        const ec = project(eo, [125, 60]);
        if (!fired.has('boom' + end.start)) {
          fired.add('boom' + end.start);
          spawnSparks(ec[0], ec[1], '#fde68a', 80, now);
          spawnSparks(ec[0], ec[1], '#f97316', 60, now);
        }
        const g = ctx.createRadialGradient(ec[0], ec[1], 0, ec[0], ec[1], 40 + endT * 160);
        g.addColorStop(0, `rgba(254,243,199,${0.9 * (1 - endT)})`);
        g.addColorStop(1, 'rgba(249,115,22,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      // Warp streaks on retreat
      if (end?.status === 'retreat' && now > end.start && endT < 1) {
        ctx.strokeStyle = `rgba(165,243,252,${0.6 * (1 - endT)})`;
        ctx.lineWidth = 1.5;
        for (let i = 0; i < 14; i++) {
          const y = 120 + i * 12;
          ctx.beginPath();
          ctx.moveTo(po[0] + 300, y);
          ctx.lineTo(po[0] + 300 + 200 * endT + 60, y);
          ctx.stroke();
        }
      }

      // Sparks
      sparks.current = sparks.current.filter((s) => now - s.born < s.life);
      for (const s of sparks.current) {
        const age = (now - s.born) / 1000;
        const life = 1 - (now - s.born) / s.life;
        ctx.globalAlpha = life;
        ctx.fillStyle = s.color;
        ctx.fillRect(s.x + s.vx * age, s.y + s.vy * age + 60 * age * age, 2, 2);
      }
      ctx.globalAlpha = 1;

      // Banner
      if (c && (c.status === 'victory' || c.status === 'retreat') && end && now > end.start + 600) {
        ctx.fillStyle = 'rgba(5,8,13,0.55)';
        ctx.fillRect(0, H / 2 - 26, W, 52);
        ctx.font = '700 22px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = c.status === 'victory' ? '#34d399' : '#fbbf24';
        ctx.fillText(c.status === 'victory' ? 'VICTORY' : 'EMERGENCY WARP', W / 2, H / 2 + 8);
      }

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const s = rect.width / W;
    const pt: Pt = [(e.clientX - rect.left) / s, (e.clientY - rect.top) / s];
    const hit = roomPolys.current.find((r) => inside(pt, r.poly));
    setHover(hit ? { room: hit.room, x: e.clientX - rect.left, y: e.clientY - rect.top } : null);
  };

  const ship: ViewShip = combat ? { ...combat.player, power: combat.power, dps: combat.player.dps } : idleShip;

  return (
    <div ref={wrapRef} className="relative w-full overflow-hidden rounded-md border border-hull-600/70 bg-void">
      <canvas ref={canvasRef} onMouseMove={onMove} onMouseLeave={() => setHover(null)} aria-label="Ship cutaway view" role="img" />
      {hover && (
        <div
          className="pointer-events-none absolute z-10 max-w-[220px] rounded border border-aura/40 bg-hull-900/95 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 shadow-glow"
          style={{ left: Math.min(hover.x + 12, (wrapRef.current?.clientWidth ?? 600) - 230), top: hover.y + 12 }}
        >
          {roomTooltip(hover.room, ship)}
        </div>
      )}
    </div>
  );
}

// ── Drawing helpers ──
const ROOM_COLORS: Record<ShipRoom, string> = {
  reactor: '245,158,11',
  shields: '103,232,249',
  helm: '52,211,153',
  weapons: '248,113,113',
  cargo: '148,163,184',
};

function roomLevel(room: ShipRoom, s: ViewShip): number {
  const r = Math.max(1, s.reactor);
  switch (room) {
    case 'reactor':
      return 0.5 + 0.5 * ((s.power.weapons + s.power.shields + s.power.helm) / r);
    case 'shields':
      return s.shield / Math.max(1, s.maxShield);
    case 'helm':
      return s.power.helm / r + 0.2;
    case 'weapons':
      return s.charge / 100;
    case 'cargo':
      return s.hull / Math.max(1, s.maxHull);
  }
}

function roomTooltip(room: ShipRoom, s: ViewShip): string {
  switch (room) {
    case 'reactor':
      return `Reactor Core · ${s.reactor} power units. Allocated W:${s.power.weapons} S:${s.power.shields} H:${s.power.helm}`;
    case 'shields':
      return `Shield Generator · ${s.shield}/${s.maxShield} shield. Power ${s.power.shields} → faster recharge, bigger BOOST_SHIELD.`;
    case 'helm':
      return `Helm / Thrusters · power ${s.power.helm} → higher dodge chance. EVADE adds more for one tick.`;
    case 'weapons':
      return `Weapon Bay · charge ${s.charge}%. Fires at 100%. Power ${s.power.weapons} → faster charge, more damage${s.dps ? ` · +${s.dps} DPS fitted` : ''}.`;
    case 'cargo':
      return `Cargo / Hull · integrity ${s.hull}/${s.maxHull} (${Math.round((s.hull / Math.max(1, s.maxHull)) * 100)}%).`;
  }
}

function drawSlab(ctx: CanvasRenderingContext2D, o: Pt, hull: Pt[], [top, side, under]: [string, string, string], edge: string) {
  const topPts = hull.map((p) => project(o, p));
  const lowPts = hull.map((p) => project(o, p, DEPTH));
  // Drop shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 14;
  pathOf(ctx, lowPts);
  ctx.fillStyle = under;
  ctx.fill();
  ctx.restore();
  // Side walls: quads between each top edge and its lowered copy, darker toward the bottom.
  for (let i = 0; i < topPts.length; i++) {
    const a = topPts[i];
    const b = topPts[(i + 1) % topPts.length];
    const a2 = lowPts[i];
    const b2 = lowPts[(i + 1) % topPts.length];
    if (a[1] + b[1] < centerOf(topPts)[1] * 2 - 10) continue; // back walls are hidden behind the deck
    const g = ctx.createLinearGradient(0, Math.min(a[1], b[1]), 0, Math.max(a2[1], b2[1]));
    g.addColorStop(0, side);
    g.addColorStop(1, under);
    ctx.fillStyle = g;
    pathOf(ctx, [a, b, b2, a2]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
  // Deck with a bevel highlight
  pathOf(ctx, topPts);
  const c = centerOf(topPts);
  const g = ctx.createLinearGradient(c[0], c[1] - 60, c[0], c[1] + 40);
  g.addColorStop(0, top);
  g.addColorStop(1, side);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // Inner bevel
  ctx.save();
  ctx.translate(c[0], c[1]);
  ctx.scale(0.93, 0.88);
  ctx.translate(-c[0], -c[1]);
  pathOf(ctx, topPts);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawRoomDetail(ctx: CanvasRenderingContext2D, room: ShipRoom, cx: number, cy: number, s: ViewShip, t: number, reduced: boolean) {
  if (room === 'reactor') {
    const pulse = reduced ? 0.8 : 0.7 + 0.3 * Math.sin(t * 4);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 14);
    g.addColorStop(0, `rgba(254,243,199,${pulse})`);
    g.addColorStop(0.5, 'rgba(245,158,11,0.6)');
    g.addColorStop(1, 'rgba(245,158,11,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, 14, 0, Math.PI * 2);
    ctx.fill();
    // Power pips: weapons (red), shields (cyan), helm (green), unused (dim)
    const cols: string[] = [];
    for (let i = 0; i < s.power.weapons; i++) cols.push('#f87171');
    for (let i = 0; i < s.power.shields; i++) cols.push('#67e8f9');
    for (let i = 0; i < s.power.helm; i++) cols.push('#34d399');
    while (cols.length < s.reactor) cols.push('#334155');
    const w = 5;
    const start = cx - (cols.length * (w + 1)) / 2;
    cols.slice(0, 16).forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(start + i * (w + 1), cy + 12, w, 4);
    });
  } else if (room === 'weapons') {
    ctx.fillStyle = 'rgba(15,23,42,0.9)';
    ctx.fillRect(cx - 16, cy + 6, 32, 4);
    ctx.fillStyle = s.charge >= 100 ? '#fca5a5' : '#f87171';
    ctx.fillRect(cx - 16, cy + 6, (32 * s.charge) / 100, 4);
    // Turret
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(cx, cy - 2, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx, cy - 3.5, 16, 3);
    if (s.charge >= 100 && !reduced) {
      ctx.fillStyle = `rgba(254,202,202,${0.5 + 0.5 * Math.sin(t * 10)})`;
      ctx.beginPath();
      ctx.arc(cx + 17, cy - 2, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (room === 'shields') {
    const pct = s.shield / Math.max(1, s.maxShield);
    ctx.strokeStyle = `rgba(103,232,249,${0.3 + 0.6 * pct})`;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, 5 + i * 5 + (reduced ? 0 : (t * 6) % 5), -Math.PI / 2.2, Math.PI / 2.2);
      ctx.stroke();
    }
  } else if (room === 'helm') {
    for (let i = 0; i < Math.max(1, s.reactor); i++) {
      ctx.fillStyle = i < s.power.helm ? '#34d399' : '#1e293b';
      ctx.fillRect(cx - 12 + (i % 6) * 4, cy + 4 + Math.floor(i / 6) * 4, 3, 3);
    }
  } else if (room === 'cargo') {
    const pct = s.hull / Math.max(1, s.maxHull);
    ctx.fillStyle = 'rgba(15,23,42,0.9)';
    ctx.fillRect(cx - 18, cy + 4, 36, 4);
    ctx.fillStyle = pct >= 0.7 ? '#34d399' : pct >= 0.4 ? '#fbbf24' : '#f87171';
    ctx.fillRect(cx - 18, cy + 4, 36 * pct, 4);
    if (pct < 0.5) {
      ctx.strokeStyle = 'rgba(248,113,113,0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy - 8);
      ctx.lineTo(cx - 4, cy - 2);
      ctx.lineTo(cx - 8, cy + 2);
      ctx.stroke();
    }
  }
}

function drawShield(ctx: CanvasRenderingContext2D, c: Pt, rx: number, ry: number, pct: number, rgb: string, t: number, pulse: number) {
  if (pct <= 0.01) return;
  const g = ctx.createRadialGradient(c[0], c[1], ry * 0.4, c[0], c[1], rx);
  g.addColorStop(0, `rgba(${rgb},0)`);
  g.addColorStop(0.85, `rgba(${rgb},${0.04 + 0.1 * pct + 0.15 * pulse})`);
  g.addColorStop(1, `rgba(${rgb},${0.12 + 0.22 * pct + 0.3 * pulse})`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(c[0], c[1], rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `rgba(${rgb},${0.2 + 0.45 * pct + 0.3 * pulse})`;
  ctx.lineWidth = 1.2 + pulse * 2;
  ctx.setLineDash([6, 5]);
  ctx.lineDashOffset = -t * 12;
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawRipple(ctx: CanvasRenderingContext2D, at: Pt, p: number, rgb: string) {
  for (let i = 0; i < 3; i++) {
    const q = clamp01(p - i * 0.15);
    if (q <= 0) continue;
    ctx.strokeStyle = `rgba(${rgb},${0.8 * (1 - q)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(at[0], at[1], 6 + q * 34, 10 + q * 54, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawBolt(ctx: CanvasRenderingContext2D, from: Pt, to: Pt, p: number, rgb: string) {
  const head: Pt = [from[0] + (to[0] - from[0]) * p, from[1] + (to[1] - from[1]) * p];
  const tailP = Math.max(0, p - 0.25);
  const tail: Pt = [from[0] + (to[0] - from[0]) * tailP, from[1] + (to[1] - from[1]) * tailP];
  ctx.save();
  ctx.shadowColor = `rgba(${rgb},0.9)`;
  ctx.shadowBlur = 14;
  ctx.strokeStyle = `rgba(${rgb},0.95)`;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(tail[0], tail[1]);
  ctx.lineTo(head[0], head[1]);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawBars(ctx: CanvasRenderingContext2D, at: Pt, label: string, hull: number, maxHull: number, shield: number, maxShield: number, hullColor: string) {
  const [x, y] = at;
  const w = 180;
  ctx.font = '600 10px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(226,232,240,0.9)';
  ctx.fillText(label, x, y);
  ctx.fillStyle = 'rgba(30,41,59,0.9)';
  ctx.fillRect(x, y + 5, w, 6);
  ctx.fillRect(x, y + 14, w, 4);
  ctx.fillStyle = hullColor;
  ctx.fillRect(x, y + 5, (w * Math.max(0, hull)) / Math.max(1, maxHull), 6);
  ctx.fillStyle = '#67e8f9';
  ctx.fillRect(x, y + 14, (w * Math.max(0, shield)) / Math.max(1, maxShield), 4);
  ctx.fillStyle = 'rgba(148,163,184,0.9)';
  ctx.font = '9px ui-monospace, Menlo, monospace';
  ctx.fillText(`HULL ${hull}/${maxHull}  SHIELD ${shield}/${maxShield}`, x, y + 30);
}
```

## `src/components/TacticalCombatPanel.tsx`

```tsx
// Tactical Combat: pick a pirate, then Step or Auto-Tick through a fight that runs your Python.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ENCOUNTERS, getEncounter } from '../data/encounters';
import { createCombat, playerStatsFromShip, runCombatTick, testCombatCode } from '../engine/combatSim';
import { playClick, playError, playSuccess } from '../engine/soundEffects';
import { REPAIR_ISK_PER_POINT, useGameStore } from '../store/useGameStore';
import type { TickReport } from '../types/game';
import PyEditor from './PyEditor';
import ShipCutawayView from './ShipCutawayView';

const AUTO_TICK_MS = 1500;

function reportTone(r: TickReport): string {
  if (/destroyed!/.test(r.summary)) return 'text-ok';
  if (/Emergency warp/.test(r.summary)) return 'text-warn';
  if (r.enemyShot?.result === 'hull') return 'text-alert';
  if (r.playerShot && r.playerShot.result !== 'miss') return 'text-aura';
  return 'text-slate-300';
}

export default function TacticalCombatPanel() {
  const ship = useGameStore((s) => s.ship);
  const owned = useGameStore((s) => s.ownedUpgrades);
  const isk = useGameStore((s) => s.pilot.isk);
  const combat = useGameStore((s) => s.combat);
  const settled = useGameStore((s) => s.combatSettled);
  const record = useGameStore((s) => s.combatRecord);
  const draft = useGameStore((s) => s.combatDraft);
  const code = useGameStore((s) => s.combatCode);
  const { setCombatDraft, applyCombatCode, resetCombatCode, startCombat, setCombat, settleCombat, leaveCombat, repairHull, addLog } =
    useGameStore.getState();

  const [selected, setSelected] = useState(ENCOUNTERS[0].id);
  const [auto, setAuto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applyMsg, setApplyMsg] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const busyRef = useRef(false);
  const logEnd = useRef<HTMLDivElement>(null);

  const encounter = getEncounter(combat?.encounterId ?? selected) ?? ENCOUNTERS[0];
  const fighting = Boolean(combat && (combat.status === 'ready' || combat.status === 'active'));
  const over = Boolean(combat && (combat.status === 'victory' || combat.status === 'retreat'));
  const dirty = draft !== code;
  const idle = playerStatsFromShip(ship, owned);

  const step = useCallback(async () => {
    const s = useGameStore.getState();
    const c = s.combat;
    if (busyRef.current || !c || (c.status !== 'ready' && c.status !== 'active')) return;
    const enc = getEncounter(c.encounterId);
    if (!enc) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const next = await runCombatTick(c, enc, s.combatCode);
      // Ignore the result if the fight was abandoned while Python was running.
      if (useGameStore.getState().combat !== c) return;
      setCombat(next);
      if (next.codeError) {
        setAuto(false);
        playError();
        addLog('error', `Combat paused: ${next.codeError.title}`, next.codeError.lines);
        return;
      }
      const rep = next.reports[next.reports.length - 1];
      if (rep?.playerShot && rep.playerShot.result !== 'miss') playClick();
      if (next.status === 'victory') {
        setAuto(false);
        settleCombat();
        playSuccess();
        addLog('success', `Victory over the ${enc.name} in ${next.tick} ticks.`, [
          `+${enc.reward.isk} ISK   +${enc.reward.xp} XP`,
          `Hull ${next.player.hull}/${next.player.maxHull} carried back to the ship.`,
        ]);
      } else if (next.status === 'retreat') {
        setAuto(false);
        settleCombat();
        playError();
        addLog('warn', `Emergency warp! The ${enc.name} drove you off.`, [
          `Station crews patched the hull to ${Math.ceil(next.player.maxHull / 2)}/${next.player.maxHull}. Nothing else was lost.`,
          'Try more shield power, or fit upgrades in the Shipyard before the rematch.',
        ]);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [addLog, setCombat, settleCombat]);

  // Auto-Tick: one tick every 1.5 s while running.
  useEffect(() => {
    if (!auto) return;
    void step();
    const id = window.setInterval(() => void step(), AUTO_TICK_MS);
    return () => window.clearInterval(id);
  }, [auto, step]);

  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'end' });
  }, [combat?.reports.length, combat?.codeError]);

  // Stop auto-tick if the fight goes away (e.g. after a reset).
  useEffect(() => {
    if (!fighting) setAuto(false);
  }, [fighting]);

  const apply = async () => {
    if (auto) return;
    const enc = encounter;
    const preview = combat ?? createCombat(enc, ship, owned);
    setBusy(true);
    try {
      const res = await testCombatCode(draft, preview, enc);
      setApplyMsg(res);
      if (res.ok) {
        applyCombatCode();
        playSuccess();
        // Clearing a code error lets the next Step retry with the new code.
        if (combat?.codeError) setCombat({ ...combat, codeError: null });
      } else playError();
    } catch (err) {
      setApplyMsg({ ok: false, lines: [String(err instanceof Error ? err.message : err)] });
    } finally {
      setBusy(false);
    }
  };

  const missingHull = ship.maxHull - ship.hull;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
      {/* Left: encounter, controls, code */}
      <section className="flex min-h-0 flex-col gap-3 lg:col-span-4">
        <div className="panel">
          <div className="panel-header">
            <span className="panel-title">Tactical Combat</span>
            <span className="font-mono text-[11px] text-slate-500">
              {record.wins}W · {record.retreats} warps
            </span>
          </div>
          <div className="space-y-2 p-3">
            {ENCOUNTERS.map((e) => {
              const active = (combat?.encounterId ?? selected) === e.id;
              const beaten = record.beaten.includes(e.id);
              return (
                <button
                  key={e.id}
                  disabled={fighting}
                  onClick={() => {
                    setSelected(e.id);
                    if (over) leaveCombat();
                  }}
                  className={`flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed ${
                    active ? 'border-alert/50 bg-alert/[0.06]' : 'border-hull-600 hover:border-slate-500'
                  } ${fighting && !active ? 'opacity-40' : ''}`}
                >
                  <span className="font-mono text-[10px] text-slate-500">T{e.tier}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-100">
                      {e.name} {beaten && <span className="text-ok">✓</span>}
                    </span>
                    <span className="block truncate text-[11px] text-slate-500">{e.blurb}</span>
                  </span>
                  <span className="whitespace-nowrap font-mono text-[11px] text-isk">+{e.reward.isk}</span>
                </button>
              );
            })}

            {!fighting && !over && (
              <div className="flex items-center justify-between gap-2 pt-1 font-mono text-[11px] text-slate-400">
                <span>
                  Hull {ship.hull}/{ship.maxHull} · Reactor {idle.reactor} · Shield {idle.maxShield}
                </span>
                {missingHull > 0 && (
                  <button
                    className="rounded border border-ok/40 px-2 py-0.5 text-ok hover:bg-ok/10 disabled:opacity-40"
                    disabled={isk < REPAIR_ISK_PER_POINT}
                    onClick={() => {
                      const n = repairHull();
                      if (n > 0) {
                        playSuccess();
                        addLog('success', `Docked and repaired ${n} hull.`, [`-${n * REPAIR_ISK_PER_POINT} ISK`]);
                      }
                    }}
                  >
                    Repair {missingHull} · {missingHull * REPAIR_ISK_PER_POINT} ISK
                  </button>
                )}
              </div>
            )}

            {/* Controls */}
            <div className="flex flex-wrap gap-2 pt-1">
              {!combat || over ? (
                <button
                  className="btn-primary flex-1 !bg-alert hover:!bg-red-300"
                  onClick={() => {
                    if (over) leaveCombat();
                    startCombat(combat && over ? combat.encounterId : selected);
                    setApplyMsg(null);
                    playClick();
                  }}
                >
                  {over ? 'Rematch' : `Engage ${encounter.name}`}
                </button>
              ) : (
                <>
                  <button className="btn-ghost" onClick={() => setAuto(false)} disabled={!auto} title="Pause">
                    ❚❚ Pause
                  </button>
                  <button className="btn-ghost" onClick={() => void step()} disabled={auto || busy} title="Run exactly one tick">
                    ▶| Step Tick (+1)
                  </button>
                  <button
                    className={`btn ${auto ? 'bg-warn/20 text-warn' : 'btn-primary'}`}
                    onClick={() => setAuto((a) => !a)}
                    title="One tick every 1.5 seconds"
                  >
                    {auto ? '■ Stop Auto' : '▶▶ Auto-Tick'}
                  </button>
                </>
              )}
              {combat && (
                <button
                  className="btn-ghost text-xs"
                  onClick={() => {
                    setAuto(false);
                    leaveCombat();
                  }}
                  title={fighting ? 'Leave the fight now (damage taken so far is kept)' : 'Close this fight'}
                >
                  {fighting ? 'Break off' : 'Close'}
                </button>
              )}
            </div>
            {combat && (
              <p className="font-mono text-[11px] text-slate-500">
                Tick {combat.tick} · {auto ? 'auto-ticking every 1.5 s' : fighting ? 'paused: edit and apply code, then step' : combat.status}
                {busy && ' · running Python…'}
              </p>
            )}
          </div>
        </div>

        <div className="panel flex min-h-[320px] flex-1 flex-col">
          <div className="panel-header">
            <span className="panel-title">Combat Subroutines</span>
            <span className={`font-mono text-[10px] uppercase tracking-widest ${dirty ? 'text-warn' : 'text-ok'}`}>
              {dirty ? '● Unapplied changes' : '✓ Running on ship'}
            </span>
          </div>
          <div className="relative min-h-[220px] flex-1 bg-[#0b111b]">
            <PyEditor
              value={draft}
              onChange={setCombatDraft}
              onSubmit={() => void apply()}
              path="combat_subroutines.py"
              ariaLabel="Combat subroutines"
            />
          </div>
          {applyMsg && (
            <div className={`border-t border-hull-600/70 px-3 py-2 font-mono text-[11px] ${applyMsg.ok ? 'text-ok' : 'text-alert'}`}>
              {applyMsg.lines.map((l, i) => (
                <div key={i} className="whitespace-pre-wrap">
                  {l}
                </div>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 border-t border-hull-600/70 px-3 py-2">
            <button
              className="font-mono text-[11px] text-slate-500 hover:text-slate-300"
              onClick={() => {
                resetCombatCode();
                setApplyMsg(null);
              }}
              disabled={auto}
            >
              Reset to starter
            </button>
            <button className="btn-primary" onClick={() => void apply()} disabled={auto || busy} title="Test and load into the ship (Ctrl/Cmd+Enter)">
              Apply code {auto && '(pause first)'}
            </button>
          </div>
        </div>
      </section>

      {/* Right: cutaway + tick log */}
      <section className="flex min-h-0 flex-col gap-3 lg:col-span-8">
        <ShipCutawayView
          combat={combat}
          encounter={combat ? encounter : null}
          idleShip={{ ...idle, power: combat?.power ?? { weapons: 0, shields: 0, helm: 0 } }}
          shipName={ship.name}
        />
        <div className="panel flex min-h-[200px] flex-1 flex-col">
          <div className="panel-header">
            <span className="panel-title">Tick Breakdown</span>
            {over && combat && (
              <span className={`font-mono text-[11px] ${combat.status === 'victory' ? 'text-ok' : 'text-warn'}`}>
                {combat.status === 'victory' ? `Victory · +${encounter.reward.isk} ISK +${encounter.reward.xp} XP` : 'Emergency warp · hull patched to 50%'}
                {settled ? '' : '…'}
              </span>
            )}
          </div>
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3 font-mono text-[12px]" aria-live="polite">
            {!combat && (
              <p className="text-slate-500">
                Pick an encounter and press Engage. Each tick runs allocate_power, then select_action, then the enemy acts. Step one tick at a
                time to see exactly what your code did.
              </p>
            )}
            {combat?.status === 'ready' && combat.reports.length === 0 && (
              <p className="text-slate-400">
                {encounter.name} on scan. Press <span className="text-slate-200">Step Tick</span> or <span className="text-slate-200">Auto-Tick</span>.
              </p>
            )}
            {combat?.reports.map((r) => (
              <div key={r.tick} className="animate-rise">
                <div className={reportTone(r)}>{r.summary}</div>
                {r.notes.map((n, i) => (
                  <div key={i} className="pl-4 text-[11px] text-warn/90">
                    ↳ {n}
                  </div>
                ))}
              </div>
            ))}
            {combat?.codeError && (
              <div className="rounded border border-alert/40 bg-alert/10 p-2">
                <div className="font-semibold text-alert">{combat.codeError.title}</div>
                {combat.codeError.lines.map((l, i) => (
                  <div key={i} className="whitespace-pre-wrap text-slate-300">
                    {l}
                  </div>
                ))}
                <div className="mt-1 text-aura">Fix the code, press Apply, then Step again. The tick did not advance.</div>
              </div>
            )}
            <div ref={logEnd} />
          </div>
        </div>
      </section>
    </div>
  );
}
```

## `src/data/encounters.ts`

```ts
import type { EncounterDef } from '../types/game';

/** Pirate encounters, easiest first. Rewards are paid on every victory. */
export const ENCOUNTERS: EncounterDef[] = [
  {
    id: 'pirate-scout',
    tier: 1,
    name: 'Pirate Scout',
    shipClass: 'Light skiff',
    blurb: 'Fast, thin-skinned, and nervous. A good first fight.',
    maxHull: 60,
    maxShield: 20,
    shieldRegen: 1,
    chargeRate: 50,
    damage: [6, 10],
    accuracy: 0.65,
    evasion: 0.15,
    reward: { isk: 300, xp: 50 },
  },
  {
    id: 'pirate-cutter',
    tier: 2,
    name: 'Pirate Cutter',
    shipClass: 'Gunboat',
    blurb: 'Heavier guns and real shields. Balance your power.',
    maxHull: 100,
    maxShield: 40,
    shieldRegen: 2,
    chargeRate: 60,
    damage: [12, 18],
    accuracy: 0.75,
    evasion: 0.12,
    reward: { isk: 650, xp: 100 },
  },
  {
    id: 'raider-frigate',
    tier: 3,
    name: 'Raider Frigate',
    shipClass: 'Raider frigate',
    blurb: 'A proper warship. Bring upgrades and smart subroutines.',
    maxHull: 160,
    maxShield: 60,
    shieldRegen: 3,
    chargeRate: 75,
    damage: [18, 26],
    accuracy: 0.85,
    evasion: 0.1,
    reward: { isk: 1200, xp: 180 },
  },
];

export function getEncounter(id: string): EncounterDef | undefined {
  return ENCOUNTERS.find((e) => e.id === id);
}
```

## `src/engine/combatSim.ts`

```ts
// Tick-based combat driven by two player-written Python subroutines:
//   allocate_power(reactor_output, ship_status) -> {"weapons": int, "shields": int, "helm": int}
//   select_action(ship_status, enemy_status)    -> "FIRE" | "BOOST_SHIELD" | "EVADE"
// Each tick: allocate_power runs, power is applied (charge, shield regen, evasion), select_action runs
// with the updated status, the action resolves, then the enemy acts. Python runs in the worker (2 s timeout).

import { ENDGAME_UPGRADE_ID } from '../data/upgrades';
import { formatPy } from './missionValidator';
import { explainPythonError, runPython } from './pythonRunner';
import type {
  CallResult,
  CombatAction,
  CombatState,
  EncounterDef,
  PlayerCombatStats,
  PowerAllocation,
  PyValue,
  ShipRoom,
  ShipState,
  TickReport,
} from '../types/game';

export const COMBAT_STARTER_CODE = `def allocate_power(reactor_output, ship_status):
    # Split reactor power between systems. The total can't exceed reactor_output.
    weapons = reactor_output // 2
    shields = reactor_output // 4
    helm = reactor_output - weapons - shields
    return {"weapons": weapons, "shields": shields, "helm": helm}


def select_action(ship_status, enemy_status):
    # Return "FIRE", "BOOST_SHIELD" or "EVADE"
    if ship_status["weapon_charge"] >= 100:
        return "FIRE"
    if ship_status["shield"] < ship_status["max_shield"] // 3:
        return "BOOST_SHIELD"
    return "EVADE"
`;

export const ACTIONS: CombatAction[] = ['FIRE', 'BOOST_SHIELD', 'EVADE'];
const ROOMS: ShipRoom[] = ['reactor', 'shields', 'helm', 'weapons', 'cargo'];

// ── Tuning ──
const CHARGE_BASE = 20;
const CHARGE_PER_WEAPON = 15;
const SHIELD_REGEN_BASE = 0;
const SHIELD_REGEN_PER_POWER = 2;
const BOOST_BASE = 6;
const BOOST_PER_POWER = 3;
const EVASION_BASE = 0.03;
const EVASION_PER_HELM = 0.06;
const EVASION_CAP = 0.5;
const EVADE_ACTION_BONUS = 0.2;
const EVADE_ACTION_CAP = 0.7;

/** Small deterministic RNG; each tick gets its own stream from the combat seed. */
function tickRng(seed: number, tick: number) {
  let a = (seed ^ Math.imul(tick + 1, 0x9e3779b1)) >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)) };
}

/** Combat stats derived from the ship and its fitted modules. */
export function playerStatsFromShip(ship: ShipState, owned: string[]): PlayerCombatStats {
  const reactor =
    3 + (ship.reactorPower >= 100 ? 3 : 0) + (owned.includes('capacitor-booster-1') ? 2 : 0) + (owned.includes(ENDGAME_UPGRADE_ID) ? 4 : 0);
  const maxShield = (ship.shieldsOnline ? 30 : 10) + (owned.includes(ENDGAME_UPGRADE_ID) ? 20 : 0);
  return {
    hull: Math.max(1, ship.hull),
    maxHull: ship.maxHull,
    shield: maxShield,
    maxShield,
    charge: 0,
    reactor,
    dps: ship.dps,
    navOnline: ship.navOnline,
  };
}

export function createCombat(enc: EncounterDef, ship: ShipState, owned: string[]): CombatState {
  return {
    encounterId: enc.id,
    status: 'ready',
    tick: 0,
    seed: Math.floor(Math.random() * 2 ** 31),
    player: playerStatsFromShip(ship, owned),
    enemy: { hull: enc.maxHull, maxHull: enc.maxHull, shield: enc.maxShield, maxShield: enc.maxShield, charge: 0 },
    power: { weapons: 0, shields: 0, helm: 0 },
    reports: [],
    codeError: null,
  };
}

export const evasionFor = (p: PlayerCombatStats, helm: number) =>
  Math.min(EVASION_CAP, EVASION_BASE + EVASION_PER_HELM * helm * (p.navOnline ? 1 : 0.5));

export const shotDamage = (p: PlayerCombatStats, weapons: number) => 10 + Math.round(p.dps * 0.6) + 3 * weapons;

/** The dict passed to the player's functions as ship_status. */
export function shipStatus(s: CombatState, evasion: number): Record<string, PyValue> {
  return {
    hull: s.player.hull,
    max_hull: s.player.maxHull,
    shield: s.player.shield,
    max_shield: s.player.maxShield,
    weapon_charge: s.player.charge,
    reactor_output: s.player.reactor,
    evasion: Math.round(evasion * 100),
    tick: s.tick + 1,
  };
}

/** The dict passed to select_action as enemy_status. */
export function enemyStatus(s: CombatState, enc: EncounterDef): Record<string, PyValue> {
  return {
    name: enc.name,
    hull: s.enemy.hull,
    max_hull: s.enemy.maxHull,
    shield: s.enemy.shield,
    max_shield: s.enemy.maxShield,
    weapon_charge: s.enemy.charge,
  };
}

/** Turns allocate_power's return value into a safe allocation (clamped to the reactor). */
export function sanitizePower(raw: PyValue | undefined, reactor: number): { power: PowerAllocation; notes: string[]; error?: string } {
  if (raw === undefined || raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      power: { weapons: 0, shields: 0, helm: 0 },
      notes: [],
      error: `allocate_power returned ${raw === undefined ? 'something that is not a dict' : formatPy(raw)}. It must return a dict like {"weapons": 2, "shields": 2, "helm": 1}.`,
    };
  }
  const notes: string[] = [];
  const read = (key: keyof PowerAllocation): number => {
    const v = (raw as Record<string, PyValue>)[key];
    if (v === undefined) {
      notes.push(`allocate_power gave no "${key}" key, so ${key} got 0.`);
      return 0;
    }
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      notes.push(`"${key}" was ${formatPy(v)}, not a number, so ${key} got 0.`);
      return 0;
    }
    if (!Number.isInteger(v)) notes.push(`"${key}" was ${v}; power comes in whole units, so it was rounded down.`);
    return Math.max(0, Math.floor(v));
  };
  const power = { weapons: read('weapons'), shields: read('shields'), helm: read('helm') };
  const asked = power.weapons + power.shields + power.helm;
  if (asked > reactor) {
    // Trim one unit at a time from the largest system until it fits.
    while (power.weapons + power.shields + power.helm > reactor) {
      const k = (['weapons', 'shields', 'helm'] as const).reduce((a, b) => (power[b] > power[a] ? b : a));
      power[k] -= 1;
    }
    notes.push(`Requested ${asked} power but the reactor makes ${reactor}. Trimmed to fit.`);
  }
  return { power, notes };
}

export function parseAction(raw: PyValue | undefined): { action: CombatAction | 'HOLD'; note?: string } {
  if (typeof raw === 'string' && (ACTIONS as string[]).includes(raw)) return { action: raw as CombatAction };
  if (typeof raw === 'string' && (ACTIONS as string[]).includes(raw.toUpperCase().trim())) {
    return { action: 'HOLD', note: `select_action returned ${formatPy(raw)}. Actions must match exactly in capitals: "${raw.toUpperCase().trim()}". The ship held position.` };
  }
  return {
    action: 'HOLD',
    note: `select_action returned ${raw === undefined ? 'nothing' : formatPy(raw)}. It must return "FIRE", "BOOST_SHIELD" or "EVADE". The ship held position.`,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Applies damage to shields first, then hull. */
function applyDamage(target: { shield: number; hull: number }, dmg: number): 'shield' | 'hull' {
  const absorbed = Math.min(target.shield, dmg);
  target.shield -= absorbed;
  target.hull = Math.max(0, target.hull - (dmg - absorbed));
  return dmg - absorbed > 0 ? 'hull' : 'shield';
}

/** Power phase: charge weapons, regenerate shields. Returns the state select_action will see. */
export function applyPower(s: CombatState, power: PowerAllocation): CombatState {
  const p = { ...s.player };
  p.charge = Math.min(100, p.charge + CHARGE_BASE + CHARGE_PER_WEAPON * power.weapons);
  p.shield = Math.min(p.maxShield, p.shield + SHIELD_REGEN_BASE + SHIELD_REGEN_PER_POWER * power.shields);
  return { ...s, player: p, power };
}

/** Action + enemy phase. Pure: same inputs and seed always give the same result. */
export function resolveTick(s: CombatState, enc: EncounterDef, action: CombatAction | 'HOLD', notes: string[]): CombatState {
  const tick = s.tick + 1;
  const rng = tickRng(s.seed, tick);
  const player = { ...s.player };
  const enemy = { ...s.enemy };
  const power = s.power;
  let evasion = evasionFor(player, power.helm);

  const report: TickReport = {
    tick,
    power,
    action,
    summary: '',
    notes: [...notes],
    playerShot: null,
    enemyShot: null,
    shieldBoost: 0,
    evading: false,
  };
  const parts: string[] = [`Tick ${pad(tick)}: Power [W:${power.weapons} S:${power.shields} H:${power.helm}]`];

  // Player action
  if (action === 'FIRE') {
    if (player.charge >= 100) {
      player.charge = 0;
      if (rng.next() < enc.evasion) {
        report.playerShot = { result: 'miss', damage: 0 };
        parts.push(`Action: FIRE -> ${enc.name} dodged the shot`);
      } else {
        const dmg = Math.round(shotDamage(player, power.weapons) * (0.85 + rng.next() * 0.3));
        const where = applyDamage(enemy, dmg);
        report.playerShot = { result: where, damage: dmg };
        parts.push(`Action: FIRE -> Hit enemy ${where === 'hull' ? 'hull' : 'shields'} for ${dmg} dmg`);
      }
    } else {
      parts.push(`Action: FIRE -> Weapons only ${player.charge}% charged, shot wasted`);
      report.notes.push('Tip: fire only when ship_status["weapon_charge"] >= 100. More weapons power charges faster.');
    }
  } else if (action === 'BOOST_SHIELD') {
    const before = player.shield;
    player.shield = Math.min(player.maxShield, player.shield + BOOST_BASE + BOOST_PER_POWER * power.shields);
    report.shieldBoost = player.shield - before;
    parts.push(`Action: BOOST_SHIELD -> +${report.shieldBoost} shield (${player.shield}/${player.maxShield})`);
  } else if (action === 'EVADE') {
    evasion = Math.min(EVADE_ACTION_CAP, evasion + EVADE_ACTION_BONUS);
    report.evading = true;
    parts.push(`Action: EVADE -> ${Math.round(evasion * 100)}% dodge chance`);
  } else {
    parts.push('Action: HOLD');
  }

  // Enemy phase (only if it survived)
  if (enemy.hull > 0) {
    enemy.shield = Math.min(enemy.maxShield, enemy.shield + enc.shieldRegen);
    enemy.charge = Math.min(100, enemy.charge + enc.chargeRate);
    if (enemy.charge >= 100) {
      enemy.charge = 0;
      if (rng.next() > enc.accuracy) {
        report.enemyShot = { result: 'miss', damage: 0, room: null };
        parts.push('Enemy fired -> Missed');
      } else if (rng.next() < evasion) {
        report.enemyShot = { result: 'evaded', damage: 0, room: null };
        parts.push('Enemy fired -> Evaded!');
      } else {
        const dmg = rng.int(enc.damage[0], enc.damage[1]);
        const where = applyDamage(player, dmg);
        const room = where === 'hull' ? ROOMS[Math.floor(rng.next() * ROOMS.length)] : null;
        report.enemyShot = { result: where, damage: dmg, room };
        parts.push(where === 'hull' ? `Enemy fired -> ${dmg} dmg, hull hit (${room})` : `Enemy fired -> Shields absorbed ${dmg}`);
      }
    } else {
      parts.push(`Enemy charging (${enemy.charge}%)`);
    }
  }

  let status: CombatState['status'] = 'active';
  if (enemy.hull <= 0) {
    status = 'victory';
    parts.push(`${enc.name} destroyed!`);
  } else if (player.hull <= 1) {
    player.hull = 1;
    status = 'retreat';
    parts.push('Hull critical -> Emergency warp to station!');
  }

  report.summary = parts.join(' | ');
  return { ...s, tick, player, enemy, status, reports: [...s.reports, report].slice(-200), codeError: null };
}

/** Describes a failed function call in plain English. */
function callProblem(fn: string, r: CallResult | undefined): string | null {
  if (!r || r.status === 'missing') return `${fn} isn't defined. Keep both functions in the editor, spelled exactly.`;
  if (r.status === 'not_callable') return `${fn} is a ${r.type}, not a function. Define it with def.`;
  if (r.status === 'error') {
    const ex = explainPythonError(r.error);
    return `${fn} crashed${r.error.line ? ` on line ${r.error.line}` : ''}. ${ex.lines.filter((l) => !l.startsWith('>')).join(' ')}`;
  }
  return null;
}

/**
 * Runs one full tick through the Python worker. On a code problem the tick does not advance:
 * the returned state carries `codeError` so the player can fix it and step again.
 */
export async function runCombatTick(s: CombatState, enc: EncounterDef, code: string): Promise<CombatState> {
  const fail = (title: string, lines: string[]): CombatState => ({ ...s, codeError: { title, lines } });

  // 1) allocate_power
  const statusBefore = shipStatus(s, evasionFor(s.player, s.power.helm));
  const r1 = await runPython(code, [], [{ id: 'power', fn: 'allocate_power', args: [s.player.reactor, statusBefore] }]);
  if (!r1.ok && r1.error) {
    const ex = explainPythonError(r1.error);
    return fail(ex.title, ex.lines);
  }
  const powerCall = r1.calls.power;
  const p1 = callProblem('allocate_power', powerCall);
  if (p1) return fail('allocate_power failed. Tick paused.', [p1]);
  const { power, notes, error } = sanitizePower(powerCall.status === 'ok' ? powerCall.result.value : undefined, s.player.reactor);
  if (error) return fail('allocate_power returned the wrong shape. Tick paused.', [error]);

  // 2) power phase, then select_action sees the updated ship
  const powered = applyPower(s, power);
  const r2 = await runPython(code, [], [
    { id: 'action', fn: 'select_action', args: [shipStatus(powered, evasionFor(powered.player, power.helm)), enemyStatus(powered, enc)] },
  ]);
  if (!r2.ok && r2.error) {
    const ex = explainPythonError(r2.error);
    return fail(ex.title, ex.lines);
  }
  const actionCall = r2.calls.action;
  const p2 = callProblem('select_action', actionCall);
  if (p2) return fail('select_action failed. Tick paused.', [p2]);
  const { action, note } = parseAction(actionCall.status === 'ok' ? actionCall.result.value : undefined);

  return resolveTick(powered, enc, action, note ? [...notes, note] : notes);
}

/** Quick check used by "Apply code": both functions exist and return sensible values. */
export async function testCombatCode(code: string, s: CombatState, enc: EncounterDef): Promise<{ ok: boolean; lines: string[] }> {
  const ev = evasionFor(s.player, s.power.helm);
  const r = await runPython(code, [], [
    { id: 'power', fn: 'allocate_power', args: [s.player.reactor, shipStatus(s, ev)] },
    { id: 'action', fn: 'select_action', args: [shipStatus(s, ev), enemyStatus(s, enc)] },
  ]);
  if (!r.ok && r.error) {
    const ex = explainPythonError(r.error);
    return { ok: false, lines: [ex.title, ...ex.lines] };
  }
  const lines: string[] = [];
  let ok = true;
  const p1 = callProblem('allocate_power', r.calls.power);
  if (p1) {
    ok = false;
    lines.push(`✗ ${p1}`);
  } else if (r.calls.power.status === 'ok') {
    const { power, notes, error } = sanitizePower(r.calls.power.result.value, s.player.reactor);
    if (error) {
      ok = false;
      lines.push(`✗ ${error}`);
    } else lines.push(`✓ allocate_power -> W:${power.weapons} S:${power.shields} H:${power.helm}`, ...notes.map((n) => `  ${n}`));
  }
  const p2 = callProblem('select_action', r.calls.action);
  if (p2) {
    ok = false;
    lines.push(`✗ ${p2}`);
  } else if (r.calls.action.status === 'ok') {
    const { action, note } = parseAction(r.calls.action.result.value);
    if (note) {
      ok = false;
      lines.push(`✗ ${note}`);
    } else lines.push(`✓ select_action -> ${action}`);
  }
  return { ok, lines };
}
```

## `src/store/useGameStore.ts`

```ts
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { getMission, MISSION_01 } from '../data/missions';
import { DRILL_ID, DRILL_REWARD, newDrill, today, yesterday, type DrillState } from '../data/drills';
import { getUpgrade, missingRequirements } from '../data/upgrades';
import { getEncounter } from '../data/encounters';
import { COMBAT_STARTER_CODE, createCombat } from '../engine/combatSim';
import type {
  CombatRecord,
  CombatState,
  LogEntry,
  LogKind,
  PilotState,
  ProbedVars,
  PurchaseResult,
  ShipState,
  ValidationResult,
} from '../types/game';

export const INITIAL_SHIP: ShipState = {
  name: 'IMS Rustbucket',
  className: 'Frigate',
  hull: 45,
  maxHull: 100,
  capacitor: 20,
  maxCapacitor: 100,
  reactorPower: 0,
  navOnline: false,
  shieldsOnline: false,
  hudEnhanced: false,
  threatLevel: null,
  evasiveManeuvers: false,
  oreHold: 0,
  cargo: {},
  dps: 0,
  subroutines: [],
};

export const INITIAL_PILOT: PilotState = { isk: 100, xp: 0 };

const MAX_LOG = 150;

export type LeftTab = 'mission' | 'shipyard';
export type MainView = 'bridge' | 'combat';

/** Credits charged per hull point when docking for repairs. */
export const REPAIR_ISK_PER_POINT = 1;

interface PersistedState {
  ship: ShipState;
  pilot: PilotState;
  completedMissions: string[];
  ownedUpgrades: string[];
  log: LogEntry[];
  drafts: Record<string, string>;
  activeMissionId: string;
  leftTab: LeftTab;
  /** Current Quick Drill, if one was generated. */
  drill: DrillState | null;
  /** Story mission to return to when leaving a drill. */
  returnMissionId: string;
  drillsCleared: number;
  /** Consecutive days with at least one cleared drill. */
  streakDays: number;
  /** Local day (YYYY-MM-DD) of the last cleared drill. */
  lastDrillDay: string | null;
  view: MainView;
  /** Combat subroutines being edited. */
  combatDraft: string;
  /** Combat subroutines the ship is actually running (set by "Apply code"). */
  combatCode: string;
  combatRecord: CombatRecord;
}

interface GameState extends PersistedState {
  /** Bumped on every successful mission run so the UI can flash. */
  successPulse: number;
  /** Bumped on every upgrade install so the HUD can celebrate. */
  upgradePulse: number;
  /** Result of the latest run (not saved), used to tick objectives live. */
  lastResult: ValidationResult | null;
  running: boolean;
  /** Live fight (not saved: a reload ends it without penalty). */
  combat: CombatState | null;
  /** True once the current fight's outcome has been paid out / written back. */
  combatSettled: boolean;

  setView: (view: MainView) => void;
  setCombatDraft: (code: string) => void;
  applyCombatCode: () => void;
  resetCombatCode: () => void;
  startCombat: (encounterId: string) => void;
  setCombat: (state: CombatState) => void;
  /** Pays rewards or performs the emergency warp. Safe to call more than once. */
  settleCombat: () => void;
  leaveCombat: () => void;
  /** Docks and repairs hull for ISK. Returns points repaired. */
  repairHull: () => number;

  setLastResult: (r: ValidationResult | null) => void;
  setRunning: (running: boolean) => void;
  setLeftTab: (tab: LeftTab) => void;
  setActiveMission: (missionId: string) => void;
  setDraft: (missionId: string, code: string) => void;
  resetDraft: (missionId: string) => void;
  addLog: (kind: LogKind, title: string, lines?: string[]) => void;
  clearLog: () => void;
  /** Applies mission effects. Rewards are paid only on the first clear. Returns true if rewards were paid. */
  completeMission: (missionId: string, vars: ProbedVars) => boolean;
  /** Generates a new Quick Drill and switches the console to it. */
  startDrill: () => void;
  /** Leaves the drill and returns to the last story mission. */
  exitDrill: () => void;
  /** Pays the drill reward once per drill and updates the streak. Returns true if rewards were paid. */
  completeDrill: () => boolean;
  purchaseUpgrade: (upgradeId: string) => PurchaseResult;
  resetGame: () => void;
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const bootLog = (): LogEntry[] => [
  {
    id: newId(),
    ts: Date.now(),
    kind: 'system',
    title: 'AURA online. Ship systems in cold standby.',
    lines: ['Mission 01 is loaded in the briefing panel.'],
  },
];

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export const useGameStore = create<GameState>()(
  persist(
    (set, get) => ({
      ship: INITIAL_SHIP,
      pilot: INITIAL_PILOT,
      completedMissions: [],
      ownedUpgrades: [],
      log: bootLog(),
      drafts: {},
      activeMissionId: MISSION_01.id,
      leftTab: 'mission',
      drill: null,
      returnMissionId: MISSION_01.id,
      drillsCleared: 0,
      streakDays: 0,
      lastDrillDay: null,
      view: 'bridge',
      combatDraft: COMBAT_STARTER_CODE,
      combatCode: COMBAT_STARTER_CODE,
      combatRecord: { wins: 0, retreats: 0, beaten: [] },
      successPulse: 0,
      upgradePulse: 0,
      lastResult: null,
      running: false,
      combat: null,
      combatSettled: false,

      setView: (view) => set({ view }),
      setCombatDraft: (combatDraft) => set({ combatDraft }),
      applyCombatCode: () => set((s) => ({ combatCode: s.combatDraft })),
      resetCombatCode: () => set({ combatDraft: COMBAT_STARTER_CODE, combatCode: COMBAT_STARTER_CODE }),

      startCombat: (encounterId) => {
        const enc = getEncounter(encounterId);
        if (!enc) return;
        const { ship, ownedUpgrades } = get();
        set({ combat: createCombat(enc, ship, ownedUpgrades), combatSettled: false });
      },

      setCombat: (combat) => set({ combat }),

      settleCombat: () => {
        const s = get();
        const c = s.combat;
        if (!c || s.combatSettled || (c.status !== 'victory' && c.status !== 'retreat')) return;
        const enc = getEncounter(c.encounterId);
        if (!enc) return;
        if (c.status === 'victory') {
          set({
            combatSettled: true,
            ship: { ...s.ship, hull: Math.max(1, Math.min(s.ship.maxHull, c.player.hull)) },
            pilot: { isk: s.pilot.isk + enc.reward.isk, xp: s.pilot.xp + enc.reward.xp },
            combatRecord: {
              ...s.combatRecord,
              wins: s.combatRecord.wins + 1,
              beaten: s.combatRecord.beaten.includes(enc.id) ? s.combatRecord.beaten : [...s.combatRecord.beaten, enc.id],
            },
            successPulse: s.successPulse + 1,
          });
        } else {
          // Emergency warp: station crews patch the hull to half. Nothing else is lost.
          set({
            combatSettled: true,
            ship: { ...s.ship, hull: Math.ceil(s.ship.maxHull / 2) },
            combatRecord: { ...s.combatRecord, retreats: s.combatRecord.retreats + 1 },
          });
        }
      },

      leaveCombat: () =>
        set((s) => {
          const c = s.combat;
          // Breaking off mid-fight keeps the damage taken so far (but never below 1 hull).
          const keepDamage = c && !s.combatSettled && c.status === 'active';
          return {
            combat: null,
            combatSettled: false,
            ship: keepDamage ? { ...s.ship, hull: Math.max(1, Math.min(s.ship.maxHull, c.player.hull)) } : s.ship,
          };
        }),

      repairHull: () => {
        const { ship, pilot } = get();
        const missing = ship.maxHull - ship.hull;
        const affordable = Math.min(missing, Math.floor(pilot.isk / REPAIR_ISK_PER_POINT));
        if (affordable <= 0) return 0;
        set({
          ship: { ...ship, hull: ship.hull + affordable },
          pilot: { ...pilot, isk: pilot.isk - affordable * REPAIR_ISK_PER_POINT },
        });
        return affordable;
      },

      setLastResult: (lastResult) => set({ lastResult }),
      setRunning: (running) => set({ running }),
      setLeftTab: (leftTab) => set({ leftTab }),

      setActiveMission: (missionId) => {
        if (!getMission(missionId) || get().activeMissionId === missionId) return;
        set({ activeMissionId: missionId, returnMissionId: missionId, lastResult: null, leftTab: 'mission' });
      },

      startDrill: () =>
        set((s) => {
          const drafts = { ...s.drafts };
          delete drafts[DRILL_ID];
          return {
            drill: newDrill(s.drill),
            drafts,
            activeMissionId: DRILL_ID,
            returnMissionId: s.activeMissionId === DRILL_ID ? s.returnMissionId : s.activeMissionId,
            lastResult: null,
            leftTab: 'mission',
          };
        }),

      exitDrill: () =>
        set((s) => ({
          activeMissionId: getMission(s.returnMissionId) ? s.returnMissionId : MISSION_01.id,
          lastResult: null,
        })),

      completeDrill: () => {
        const s = get();
        if (!s.drill || s.drill.cleared) return false;
        const day = today();
        const streakDays = s.lastDrillDay === day ? s.streakDays : s.lastDrillDay === yesterday() ? s.streakDays + 1 : 1;
        set({
          drill: { ...s.drill, cleared: true },
          pilot: { isk: s.pilot.isk + DRILL_REWARD.isk, xp: s.pilot.xp + DRILL_REWARD.xp },
          drillsCleared: s.drillsCleared + 1,
          streakDays,
          lastDrillDay: day,
          successPulse: s.successPulse + 1,
        });
        return true;
      },

      setDraft: (missionId, code) => set((s) => ({ drafts: { ...s.drafts, [missionId]: code } })),

      resetDraft: (missionId) =>
        set((s) => {
          const drafts = { ...s.drafts };
          delete drafts[missionId];
          return { drafts };
        }),

      addLog: (kind, title, lines) =>
        set((s) => ({
          log: [...s.log, { id: newId(), ts: Date.now(), kind, title, lines }].slice(-MAX_LOG),
        })),

      clearLog: () => set({ log: [] }),

      completeMission: (missionId, vars) => {
        const mission = getMission(missionId);
        if (!mission) return false;
        const state = get();
        const firstClear = !state.completedMissions.includes(missionId);
        set({
          ship: { ...state.ship, ...mission.applyEffects(state.ship, vars) },
          pilot: firstClear
            ? { isk: state.pilot.isk + mission.reward.isk, xp: state.pilot.xp + mission.reward.xp }
            : state.pilot,
          completedMissions: firstClear ? [...state.completedMissions, missionId] : state.completedMissions,
          successPulse: state.successPulse + 1,
        });
        return firstClear;
      },

      purchaseUpgrade: (upgradeId) => {
        const upgrade = getUpgrade(upgradeId);
        if (!upgrade) return { ok: false, reason: 'unknown' };
        const { ship, pilot, ownedUpgrades, upgradePulse } = get();
        if (ownedUpgrades.includes(upgradeId)) return { ok: false, reason: 'owned' };
        if (missingRequirements(upgrade, ownedUpgrades).length) return { ok: false, reason: 'locked' };
        if (pilot.isk < upgrade.price) return { ok: false, reason: 'insufficient_isk' };

        const fx = upgrade.effects;
        // Raise maximums first so repairs and refills can use the new headroom.
        const maxHull = Math.max(ship.maxHull + (fx.maxHullBoost ?? 0), fx.setMaxHull ?? 0);
        const maxCapacitor = Math.max(ship.maxCapacitor + (fx.maxCapacitorBoost ?? 0), fx.setMaxCapacitor ?? 0);
        set({
          pilot: { ...pilot, isk: pilot.isk - upgrade.price },
          ownedUpgrades: [...ownedUpgrades, upgradeId],
          upgradePulse: upgradePulse + 1,
          ship: {
            ...ship,
            navOnline: fx.navOnline ?? ship.navOnline,
            hudEnhanced: fx.hudEnhanced ?? ship.hudEnhanced,
            shieldsOnline: fx.shieldsOnline ?? ship.shieldsOnline,
            maxHull,
            hull: fx.fullRepair ? maxHull : clamp(ship.hull + (fx.hullRepair ?? 0), 0, maxHull),
            maxCapacitor,
            capacitor: fx.capacitorRefill ? maxCapacitor : clamp(ship.capacitor + (fx.capacitorBoost ?? 0), 0, maxCapacitor),
            dps: ship.dps + (fx.dpsBoost ?? 0),
          },
        });
        return { ok: true };
      },

      resetGame: () =>
        set({
          ship: INITIAL_SHIP,
          pilot: INITIAL_PILOT,
          completedMissions: [],
          ownedUpgrades: [],
          log: bootLog(),
          drafts: {},
          activeMissionId: MISSION_01.id,
          leftTab: 'mission',
          drill: null,
          returnMissionId: MISSION_01.id,
          drillsCleared: 0,
          streakDays: 0,
          lastDrillDay: null,
          view: 'bridge',
          combatDraft: COMBAT_STARTER_CODE,
          combatCode: COMBAT_STARTER_CODE,
          combatRecord: { wins: 0, retreats: 0, beaten: [] },
          combat: null,
          combatSettled: false,
          successPulse: 0,
          upgradePulse: 0,
          lastResult: null,
        }),
    }),
    {
      name: 'py-core-save',
      // Kept at 1: saves from Milestone 1 load as-is. New fields are filled in by `merge`.
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s): PersistedState => ({
        ship: s.ship,
        pilot: s.pilot,
        completedMissions: s.completedMissions,
        ownedUpgrades: s.ownedUpgrades,
        log: s.log,
        drafts: s.drafts,
        activeMissionId: s.activeMissionId,
        leftTab: s.leftTab,
        drill: s.drill,
        returnMissionId: s.returnMissionId,
        drillsCleared: s.drillsCleared,
        streakDays: s.streakDays,
        lastDrillDay: s.lastDrillDay,
        view: s.view,
        combatDraft: s.combatDraft,
        combatCode: s.combatCode,
        combatRecord: s.combatRecord,
      }),
      // Deep-merge ship/pilot so older saves pick up fields added since they were written.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<PersistedState>;
        return {
          ...current,
          ...p,
          ship: { ...INITIAL_SHIP, ...(p.ship ?? {}) },
          pilot: { ...INITIAL_PILOT, ...(p.pilot ?? {}) },
          combatRecord: { ...current.combatRecord, ...(p.combatRecord ?? {}) },
          activeMissionId:
            p.activeMissionId && (getMission(p.activeMissionId) || (p.activeMissionId === DRILL_ID && p.drill))
              ? p.activeMissionId
              : current.activeMissionId,
        };
      },
    },
  ),
);
```

## `src/types/game.ts`

```ts
// Core game types for NEW EDEN // PY-CORE

export interface ShipState {
  name: string;
  className: string;
  hull: number;
  maxHull: number;
  capacitor: number;
  maxCapacitor: number;
  reactorPower: number;
  navOnline: boolean;
  shieldsOnline: boolean;
  hudEnhanced: boolean;
  /** Last threat level logged by Mission 02 (null until then). */
  threatLevel: number | null;
  /** Whether evasive thrusters are armed (Mission 02). */
  evasiveManeuvers: boolean;
  /** Ore units in the hold (Mission 03). */
  oreHold: number;
  /** Cargo manifest (Mission 04). */
  cargo: Record<string, number>;
  /** Weapon damage per second (0 = unarmed). */
  dps: number;
  /** Player-written functions installed by Missions 05+. */
  subroutines: string[];
}

export interface PilotState {
  isk: number;
  xp: number;
}

export type LogKind = 'success' | 'error' | 'warn' | 'info' | 'system' | 'output';

export interface LogEntry {
  id: string;
  ts: number;
  kind: LogKind;
  title: string;
  lines?: string[];
}

/** Python types a check can require. Names match Python's type(x).__name__. */
export type PyTypeName = 'str' | 'int' | 'float' | 'bool' | 'list' | 'dict';

/** A JSON-compatible value read back from Python. */
export type PyValue = string | number | boolean | null | PyValue[] | { [key: string]: PyValue };

/** Values read back from the player's Python namespace after a run. */
export interface ProbedVariable {
  type: string;
  repr: string;
  /** Present for scalars and for JSON-compatible lists/dicts. */
  value?: PyValue;
}

export type ProbedVars = Record<string, ProbedVariable>;

export type CheckRule =
  | { kind: 'nonEmpty' }
  | { kind: 'equals'; value: PyValue }
  | { kind: 'range'; min: number; max: number }
  /** Expected value depends on other variables. Returns null when it can't be computed yet. */
  | {
      kind: 'computed';
      expected: (vars: ProbedVars) => PyValue | null;
      /** Plain-English rule, e.g. "True when threat_level is 5 or more". */
      describe: string;
      /** Shown when `expected` returns null. */
      blockedMessage: string;
    };

export interface VariableCheck {
  /** Python variable name the player must define. Also the check's id. */
  variable: string;
  expectedType: PyTypeName;
  rule: CheckRule;
  /** Objective text shown in the briefing. Text in `backticks` renders as code. */
  objective: string;
  /** A one-line example of correct code, shown when the check fails. */
  example: string;
}

/** A check on the shape of the code itself (e.g. "uses a for loop"). */
export interface SourceCheck {
  id: string;
  /** Tested against the code with comments removed. */
  pattern: RegExp;
  objective: string;
  failMessage: string;
  passMessage: string;
  example: string;
}

/** A call to a player-defined function, run after their code. */
export interface FunctionCall {
  id: string;
  fn: string;
  args: PyValue[];
}

export type CallResult =
  | { status: 'ok'; result: ProbedVariable }
  | { status: 'missing' }
  | { status: 'not_callable'; type: string }
  | { status: 'error'; error: PythonErrorInfo };

/** Calls a player-defined function with test arguments and checks the return value. */
export interface FunctionCheck {
  id: string;
  fn: string;
  args: PyValue[];
  expected: PyValue;
  /** Parameter names, used in "define it like this" help. */
  params: string[];
  /** Optional objective text. Defaults to "`fn(args)` returns `expected`". */
  objective?: string;
}

export interface MissionReward {
  isk: number;
  xp: number;
}

export interface Mission {
  id: string;
  code: string;
  title: string;
  /** Python concept taught, shown in the switcher. */
  concept: string;
  /** AURA's briefing, one short paragraph per entry. */
  briefing: string[];
  checks: VariableCheck[];
  sourceChecks?: SourceCheck[];
  functionChecks?: FunctionCheck[];
  /** Extra variables to read back (e.g. inputs that a computed check depends on). */
  probes?: string[];
  /** Step 1 of help: a small push in the right direction. */
  nudge: string;
  /** Step 2 of help: the fuller explanation with an example. */
  hint: string;
  starterCode: string;
  reward: MissionReward;
  /** Ship changes applied on a successful run (every run, not only the first). */
  applyEffects: (ship: ShipState, vars: ProbedVars) => Partial<ShipState>;
  successMessage: string;
  /** Extra success lines, built from the ship after effects apply. */
  successDetails: (ship: ShipState) => string[];
}

export interface UpgradeEffects {
  navOnline?: boolean;
  hudEnhanced?: boolean;
  shieldsOnline?: boolean;
  /** Raises max hull. Applied before hullRepair. */
  maxHullBoost?: number;
  hullRepair?: number;
  /** Raises max capacitor. Applied before capacitorBoost/capacitorRefill. */
  maxCapacitorBoost?: number;
  capacitorBoost?: number;
  /** Fills the capacitor to its (new) maximum. */
  capacitorRefill?: boolean;
  dpsBoost?: number;
  /** Sets max hull to at least this value. Applied before repairs. */
  setMaxHull?: number;
  /** Sets max capacitor to at least this value. */
  setMaxCapacitor?: number;
  /** Repairs hull to its (new) maximum. */
  fullRepair?: boolean;
}

export interface Upgrade {
  id: string;
  name: string;
  slot: 'Navigation' | 'Defense' | 'Core' | 'Weapons';
  price: number;
  description: string;
  effectsSummary: string[];
  effects: UpgradeEffects;
  /** Upgrade ids that must be installed first. */
  requires?: string[];
}

export interface CheckResult {
  /** Variable name or source-check id. */
  id: string;
  passed: boolean;
  /** Plain-English explanation, written for the player. */
  message: string;
  /** Example fix, shown on failure. */
  fix?: string;
}

export interface PythonErrorInfo {
  type: string;
  message: string;
  line: number | null;
  text: string | null;
}

export interface PythonRunResult {
  ok: boolean;
  stdout: string;
  error: PythonErrorInfo | null;
  vars: ProbedVars;
  /** Results of function checks, keyed by FunctionCall id. */
  calls: Record<string, CallResult>;
}

export interface ValidationResult {
  missionId: string;
  passed: boolean;
  /** Set when Python itself failed (syntax/runtime/timeout). Checks are skipped then. */
  pythonError: PythonErrorInfo | null;
  checks: CheckResult[];
}

export type PurchaseResult =
  | { ok: true }
  | { ok: false; reason: 'owned' | 'insufficient_isk' | 'locked' | 'unknown' };

export type PythonStatus = 'idle' | 'loading' | 'ready' | 'failed';

// ───────────────────────── Tactical combat ─────────────────────────

export type CombatAction = 'FIRE' | 'BOOST_SHIELD' | 'EVADE';
export type ShipRoom = 'reactor' | 'shields' | 'helm' | 'weapons' | 'cargo';

export interface PowerAllocation {
  weapons: number;
  shields: number;
  helm: number;
}

export interface EncounterDef {
  id: string;
  tier: number;
  name: string;
  shipClass: string;
  blurb: string;
  maxHull: number;
  maxShield: number;
  /** Shield points regained per tick. */
  shieldRegen: number;
  /** Weapon charge gained per tick (fires at 100). */
  chargeRate: number;
  damage: [number, number];
  /** Chance to hit before the player's evasion is applied. */
  accuracy: number;
  /** Chance the enemy dodges the player's shot. */
  evasion: number;
  reward: MissionReward;
}

export interface CombatantState {
  hull: number;
  maxHull: number;
  shield: number;
  maxShield: number;
  /** Weapon charge, 0–100. Fires at 100. */
  charge: number;
}

export interface PlayerCombatStats extends CombatantState {
  reactor: number;
  /** Bonus damage from fitted weapons (ship.dps). */
  dps: number;
  navOnline: boolean;
}

/** What happened in one tick, for the log and for the cutaway animations. */
export interface TickReport {
  tick: number;
  power: PowerAllocation;
  action: CombatAction | 'HOLD';
  /** One-line breakdown, e.g. "Tick 04: Power [W:2 S:2 H:1] | Action: FIRE -> Hit enemy shields for 24 dmg | Enemy fired -> Evaded!" */
  summary: string;
  /** Extra notes (power trimmed, invalid action, etc.). */
  notes: string[];
  playerShot: null | { result: 'miss' | 'shield' | 'hull'; damage: number };
  enemyShot: null | { result: 'evaded' | 'miss' | 'shield' | 'hull'; damage: number; room: ShipRoom | null };
  shieldBoost: number;
  evading: boolean;
}

export type CombatStatus = 'ready' | 'active' | 'victory' | 'retreat';

export interface CombatState {
  encounterId: string;
  status: CombatStatus;
  tick: number;
  seed: number;
  player: PlayerCombatStats;
  enemy: CombatantState;
  power: PowerAllocation;
  reports: TickReport[];
  /** Set when the player's code failed on the last attempted tick (tick did not advance). */
  codeError: { title: string; lines: string[] } | null;
}

export interface CombatRecord {
  wins: number;
  retreats: number;
  /** Encounter ids beaten at least once. */
  beaten: string[];
}
```

