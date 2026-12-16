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
