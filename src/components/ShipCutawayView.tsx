// 2.5D cutaway of the player's ship (left) and the enemy (right), drawn on a canvas.
// The deck is projected obliquely and extruded for depth; rooms light up from live combat state,
// and each tick report plays bolts, shield ripples, sparks, evasive drift and engine flares.

import { useEffect, useRef, useState } from 'react';
import type { CombatState, EncounterDef, OpsAnimation, PowerAllocation, ShipRoom, TickReport } from '../types/game';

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
  /** A Sector Ops run to animate (mining beams or a salvage scan) when no fight is running. */
  opsRun?: OpsAnimation | null;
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

// Asteroid belt and derelict positions (screen coordinates) for Sector Ops.
const ASTEROIDS: { at: Pt; r: number; seed: number }[] = [
  { at: [640, 150], r: 34, seed: 1.3 },
  { at: [760, 250], r: 42, seed: 2.7 },
  { at: [870, 140], r: 30, seed: 4.1 },
];
const DERELICT_ORIGIN: Pt = [556, 150];

export default function ShipCutawayView({ combat, encounter, idleShip, shipName, opsRun = null }: CutawayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const stars = useRef<Star[]>(makeStars());
  const sparks = useRef<Spark[]>([]);
  const fx = useRef<Fx | null>(null);
  const lastTick = useRef<number>(-1);
  const endAt = useRef<{ status: string; start: number } | null>(null);
  const roomPolys = useRef<{ room: ShipRoom; poly: Pt[] }[]>([]);
  const props = useRef({ combat, encounter, idleShip, shipName, opsRun });
  props.current = { combat, encounter, idleShip, shipName, opsRun };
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
      } else if (!c && props.current.opsRun && now < props.current.opsRun.start + props.current.opsRun.duration + 900) {
        const ops = props.current.opsRun;
        const op = clamp01((now - ops.start) / ops.duration);
        const fadeOut = now > ops.start + ops.duration ? 1 - clamp01((now - ops.start - ops.duration) / 900) : 1;
        const cargo = centerOf(rectPts(PLAYER_ROOMS.cargo.rect).map((pp) => project(po, pp)));
        ctx.globalAlpha = fadeOut;
        if (ops.kind === 'mining') {
          const active = Math.min(2, Math.floor(op * 3));
          const local = op * 3 - active;
          const muzzle = project(po, [292, 60]);
          ASTEROIDS.forEach((a, i) => {
            const mined = i < active ? 1 : i === active ? local : 0;
            drawAsteroid(ctx, a.at, a.r * (1 - 0.35 * mined), a.seed, t, reduced);
            if (i === active && op < 1) {
              // Mining beam with a wobble and a hot spot on the rock
              const wob = reduced ? 0 : Math.sin(t * 30) * 2;
              const target: Pt = [a.at[0] - a.r * 0.4, a.at[1] + wob];
              const g = ctx.createLinearGradient(muzzle[0], muzzle[1], target[0], target[1]);
              g.addColorStop(0, 'rgba(253,224,71,0.95)');
              g.addColorStop(1, 'rgba(251,146,60,0.75)');
              ctx.strokeStyle = g;
              ctx.lineWidth = 3 + (reduced ? 0 : Math.sin(t * 40));
              ctx.beginPath();
              ctx.moveTo(muzzle[0], muzzle[1]);
              ctx.lineTo(target[0], target[1]);
              ctx.stroke();
              ctx.strokeStyle = 'rgba(255,255,255,0.7)';
              ctx.lineWidth = 1;
              ctx.stroke();
              const hg = ctx.createRadialGradient(target[0], target[1], 0, target[0], target[1], 16);
              hg.addColorStop(0, 'rgba(254,240,138,0.9)');
              hg.addColorStop(1, 'rgba(251,146,60,0)');
              ctx.fillStyle = hg;
              ctx.beginPath();
              ctx.arc(target[0], target[1], 16, 0, Math.PI * 2);
              ctx.fill();
              if (!reduced && Math.random() < 0.25) spawnSparks(target[0], target[1], '#fde68a', 2, now);
              // Ore pulses flowing back to the cargo hold
              for (let k = 0; k < 4; k++) {
                const q = (local * 2.5 + k / 4) % 1;
                const x = target[0] + (cargo[0] - target[0]) * q;
                const y = target[1] + (cargo[1] - target[1]) * q - Math.sin(q * Math.PI) * 30;
                ctx.fillStyle = `rgba(251,191,36,${0.9 - q * 0.4})`;
                ctx.beginPath();
                ctx.arc(x, y, 3.5, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          });
          drawOpsLabel(ctx, 'MINING SWEEP', op < 1 ? `Node ${active + 1} / 3` : 'Ore in the hold', '#fbbf24');
        } else {
          const doS = DERELICT_ORIGIN;
          ctx.globalAlpha = fadeOut * 0.9;
          drawSlab(ctx, doS, ENEMY_HULL, ['#2a2f38', '#1b1f26', '#0e1014'], '#64748b');
          ENEMY_ROOMS.forEach((r) => {
            pathOf(ctx, rectPts(r).map((p) => project(doS, p)));
            ctx.strokeStyle = 'rgba(100,116,139,0.45)';
            ctx.lineWidth = 1;
            ctx.stroke();
          });
          ctx.globalAlpha = fadeOut;
          // Scan sweep across the wreck; a messy scan jitters without HUD+.
          const [sx0] = project(doS, [0, 0]);
          const [sx1] = project(doS, [250, 0]);
          const passes = ops.clean ? 1 : 2;
          const sweepT = (op * passes) % 1;
          const jitter = ops.clean || reduced ? 0 : (Math.random() - 0.5) * 14;
          const sx = sx0 + (sx1 - sx0) * sweepT + jitter;
          const sg = ctx.createLinearGradient(sx - 30, 0, sx + 4, 0);
          sg.addColorStop(0, 'rgba(34,211,238,0)');
          sg.addColorStop(1, ops.clean ? 'rgba(34,211,238,0.45)' : 'rgba(34,211,238,0.3)');
          ctx.fillStyle = sg;
          ctx.fillRect(sx - 30, 70, 34, 200);
          ctx.strokeStyle = 'rgba(165,243,252,0.9)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(sx, 70);
          ctx.lineTo(sx, 270);
          ctx.stroke();
          // Scrap pulses toward the cargo hold in the second half
          if (op > 0.4) {
            const from = project(doS, [125, 60]);
            for (let k = 0; k < 3; k++) {
              const q = ((op - 0.4) * 4 + k / 3) % 1;
              const x = from[0] + (cargo[0] - from[0]) * q;
              const y = from[1] + (cargo[1] - from[1]) * q + Math.sin(q * Math.PI) * 24;
              ctx.fillStyle = `rgba(165,243,252,${0.95 - q * 0.4})`;
              ctx.fillRect(x - 3, y - 3, 6, 6);
            }
          }
          drawOpsLabel(ctx, 'SALVAGE SCAN', op < 1 ? (ops.clean ? 'Clean scan (HUD+)' : 'Noisy scan, no HUD') : 'Scrap recovered', '#67e8f9');
        }
        ctx.globalAlpha = 1;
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

function drawAsteroid(ctx: CanvasRenderingContext2D, [x, y]: Pt, r: number, seed: number, t: number, reduced: boolean) {
  const rot = reduced ? seed : seed + t * 0.15;
  ctx.beginPath();
  for (let i = 0; i < 11; i++) {
    const a = rot + (i / 11) * Math.PI * 2;
    const rr = r * (0.78 + 0.22 * Math.sin(seed * 7 + i * 2.3));
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr * 0.8;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 2, x, y, r);
  g.addColorStop(0, '#6b5b4b');
  g.addColorStop(1, '#2a221c');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = 'rgba(251,191,36,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // Ore veins
  ctx.fillStyle = 'rgba(251,191,36,0.55)';
  for (let i = 0; i < 3; i++) {
    const a = seed * 3 + i * 2.1 + (reduced ? 0 : t * 0.15);
    ctx.fillRect(x + Math.cos(a) * r * 0.4, y + Math.sin(a) * r * 0.3, 3, 2);
  }
}

function drawOpsLabel(ctx: CanvasRenderingContext2D, title: string, sub: string, color: string) {
  ctx.textAlign = 'center';
  ctx.font = '700 12px ui-monospace, Menlo, monospace';
  ctx.fillStyle = color;
  ctx.fillText(title, 760, 40);
  ctx.font = '11px ui-monospace, Menlo, monospace';
  ctx.fillStyle = 'rgba(203,213,225,0.85)';
  ctx.fillText(sub, 760, 56);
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
