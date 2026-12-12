import { AbilityScores } from "@/lib/types";
import { AttackRoutine } from "./attackRoutine";

/**
 * What one side's attacks are swung against: the average of the *opposing*
 * side — its armor class and its saving-throw bonuses. Computed once per
 * encounter (see `calculate.ts`) and handed to every damage estimate, so a
 * character's number moves when the DM counts a different enemy in.
 */
export interface DamageContext {
  armorClass: number;
  saveBonus: (ability: keyof AbilityScores) => number;
  /** How many opposing creatures an area effect is assumed to hit (the lesser of 3 and the opposing side's size). */
  areaTargets: number;
}

/** What the calculator falls back to when the opposing side is empty. */
export const NEUTRAL_CONTEXT: DamageContext = {
  armorClass: 15,
  saveBonus: () => 2,
  areaTargets: 1,
};

/** How many rounds ahead the forecast looks. */
export const FORECAST_ROUNDS = 10;

/** The damage figures every combatant — character, NPC, companion or enemy — reduces to. */
export interface CombatantDamage {
  /** Attacks only, no limited resources (Sneak Attack and an active Rage are included — they cost no slot). */
  standard: number;
  /** Average damage per round across the target fight length, spending resources best-first. */
  perRound: number;
  /** Damage in round 1 with everything useful spent. */
  opening: number;
  /** Expected damage in each of the next `FORECAST_ROUNDS` rounds with the current resources — `opening` is the first entry. */
  schedule: number[];
  /** `perRound`/`opening` as if every resource were available — the gap to the current values is what spent resources cost. */
  perRoundFull: number;
  openingFull: number;
  /** The attack routine the standard figure came from (null when the data has no structured attack). */
  routine: AttackRoutine | null;
  routineLabel: string;
  /** Biggest single hit, with its source. */
  maxHit: number;
  maxHitSource: string;
  /** Strongest area effect, per creature hit. */
  area: { damage: number; name: string } | null;
  /** Lower-case damage types this combatant deals — compared against enemy immunities. */
  damageTypes: string[];
  /** Things the data could not express, shown as "partial data" so a DM knows to correct the figure by hand. */
  gaps: string[];
}
