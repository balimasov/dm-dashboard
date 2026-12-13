/**
 * What D&D Beyond's spell data does not tell us: how a damage spell grows when
 * cast with a higher-level slot, and which concentration spells keep dealing
 * damage on later turns. Hand-written from the 2024 rules (the same numbers in
 * 2014 for these spells); a damage spell missing here is simply cast at its own
 * level and counted once.
 */

/** Extra dice of the spell's own die per slot level above the spell's level (`Fireball`: 1d6 per level). */
export const UPCAST_DICE: Record<string, number> = {
  "Burning Hands": 1,
  "Chromatic Orb": 1,
  "Dissonant Whispers": 1,
  "Guiding Bolt": 1,
  "Inflict Wounds": 1,
  "Thunderwave": 1,
  "Witch Bolt": 1,
  "Shatter": 1,
  "Aganazzar's Scorcher": 1,
  "Fireball": 1,
  "Lightning Bolt": 1,
  "Vampiric Touch": 1,
  "Cone of Cold": 1,
  "Blight": 1,
  "Ice Storm": 1,
  "Wall of Fire": 1,
  "Dragon's Breath": 1,
  "Flame Strike": 1,
  "Insect Plague": 1,
  "Cloud of Daggers": 2,
  "Spirit Guardians": 1,
  "Moonbeam": 1,
  "Call Lightning": 1,
  "Cloudkill": 1,
  "Searing Smite": 1,
  "Delayed Blast Fireball": 1,
  "Chain Lightning": 1,
  "Thunder Step": 1,
  "Mordenkainen's Faithful Hound": 0,
};

/** Spells that fire several separate attacks or missiles: `base` of them, `perLevel` more for each slot level above the spell's own. */
export const MULTI_HIT: Record<string, { base: number; perLevel: number }> = {
  "Magic Missile": { base: 3, perLevel: 1 },
  "Scorching Ray": { base: 3, perLevel: 1 },
};

/**
 * Concentration spells that keep dealing damage after the turn they are cast:
 * - `zone` — everyone standing in the area takes the spell's damage every round (Spirit Guardians, Insect Plague…);
 * - `repeat` — on each later turn you spend your action to deal damage again, with no slot (Witch Bolt, Vampiric Touch…).
 * `repeatDicePerSlotLevel` replaces the repeat damage for spells whose repeat is not the cast damage (Witch Bolt: 1d12 × slot level).
 */
export type SustainedSpell = { mode: "zone" } | { mode: "repeat"; repeatDicePerSlotLevel?: number; repeatSides?: number; autoHit?: boolean };

export const SUSTAINED_SPELLS: Record<string, SustainedSpell> = {
  "Spirit Guardians": { mode: "zone" },
  "Insect Plague": { mode: "zone" },
  "Cloud of Daggers": { mode: "zone" },
  "Moonbeam": { mode: "zone" },
  "Cloudkill": { mode: "zone" },
  "Dirge": { mode: "zone" },
  "Jallarzi's Storm of Radiance": { mode: "zone" },
  "Sickening Radiance": { mode: "zone" },
  "Witch Bolt": { mode: "repeat", repeatDicePerSlotLevel: 1, repeatSides: 12, autoHit: true },
  "Vampiric Touch": { mode: "repeat" },
  "Sunbeam": { mode: "repeat" },
};

const plain = (name: string) => name.replace(/[’‘]/g, "'");

export function upcastDice(name: string): number {
  return UPCAST_DICE[plain(name)] ?? 0;
}
export function multiHit(name: string): { base: number; perLevel: number } | undefined {
  return MULTI_HIT[plain(name)];
}
export function sustainedSpell(name: string): SustainedSpell | undefined {
  return SUSTAINED_SPELLS[plain(name)];
}
