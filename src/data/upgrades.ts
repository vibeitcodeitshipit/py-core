import type { Upgrade } from '../types/game';

export const UPGRADES: Upgrade[] = [
  {
    id: 'basic-thrusters-hud',
    name: 'Basic Thrusters & HUD',
    slot: 'Navigation',
    price: 250,
    description: 'Salvaged thrusters and a cleaner heads-up display. Gets your frigate moving and patches the worst hull breaches.',
    effectsSummary: ['Navigation online', 'Enhanced HUD readouts', '+25 hull repair'],
    effects: { navOnline: true, hudEnhanced: true, hullRepair: 25 },
  },
  {
    id: 'reinforced-bulkheads',
    name: 'Reinforced Bulkheads',
    slot: 'Defense',
    price: 450,
    description: 'Thick tritanium plating welded over the old frame. More hull to lose before things get exciting.',
    effectsSummary: ['+50 max hull (100 → 150)', '+50 hull repair'],
    effects: { maxHullBoost: 50, hullRepair: 50 },
  },
  {
    id: 'capacitor-booster-1',
    name: 'Capacitor Booster I',
    slot: 'Core',
    price: 600,
    description: 'An extra capacitor bank wired into the core. More energy for shields and guns, topped up on install.',
    effectsSummary: ['+80 max capacitor (100 → 180)', 'Capacitor refilled to full'],
    effects: { maxCapacitorBoost: 80, capacitorRefill: true },
  },
  {
    id: 'civilian-pulse-laser',
    name: 'Civilian Pulse Laser',
    slot: 'Weapons',
    price: 850,
    description: 'A licensed mining-grade laser, tuned up for self-defense. Your first real gun.',
    effectsSummary: ['+25 DPS', 'Weapon status on Ship Telemetry'],
    effects: { dpsBoost: 25 },
  },
  {
    id: 'cruiser-reactor-aegis',
    name: 'Cruiser Reactor & Aegis Array',
    slot: 'Core',
    price: 2500,
    description: 'A cruiser-class reactor and layered Aegis plating. The refit that turns your hull into a Tech-II Cruiser.',
    effectsSummary: ['Max hull → 250, fully repaired', 'Max capacitor → 200, fully charged', 'Promotes ship to Tech-II Cruiser'],
    effects: { setMaxHull: 250, fullRepair: true, setMaxCapacitor: 200, capacitorRefill: true },
    requires: ['basic-thrusters-hud', 'reinforced-bulkheads', 'capacitor-booster-1', 'civilian-pulse-laser'],
  },
];

export const ENDGAME_UPGRADE_ID = 'cruiser-reactor-aegis';

export function getUpgrade(id: string): Upgrade | undefined {
  return UPGRADES.find((u) => u.id === id);
}

export interface ShipClass {
  tier: 0 | 1 | 2 | 3;
  title: string;
  short: string;
}

export const SHIP_CLASS_TIERS = 4;

/** The ship's class title, promoted by installed modules. The endgame module makes it a Tech-II Cruiser. */
export function shipClassFor(owned: string[]): ShipClass {
  if (owned.includes(ENDGAME_UPGRADE_ID)) return { tier: 3, title: 'Tech-II Cruiser', short: 'Tech-II Cruiser' };
  if (owned.length >= 3) return { tier: 2, title: 'Assault Destroyer', short: 'Assault Destroyer' };
  if (owned.length >= 1) return { tier: 1, title: 'Refitted Frigate', short: 'Refitted Frigate' };
  return { tier: 0, title: 'Rookie Frigate (Rustbucket)', short: 'Rookie Frigate' };
}

/** Upgrades still missing before `u` can be bought. */
export function missingRequirements(u: Upgrade, owned: string[]): Upgrade[] {
  return (u.requires ?? []).filter((id) => !owned.includes(id)).map((id) => getUpgrade(id)!).filter(Boolean);
}
