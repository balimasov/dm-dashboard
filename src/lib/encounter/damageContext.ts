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

/** What a source of damage uses up in a turn — see `DamageSource.economy`. */
export type ActionKind = "action" | "bonus" | "reaction" | "free" | "legendary";

/** What one round of a character spends, by name — so a DM can see at a glance that no round books two bonus actions. */
export interface TurnLedger {
  action: string[];
  bonus: string[];
  reaction: string[];
}

/**
 * One line of the "where do the numbers come from" table: a source of damage
 * and what it adds to each of the three headline figures. The rows of a
 * combatant add up exactly to its `standard`, `perRound` and `opening`.
 */
export interface DamageSource {
  label: string;
  /**
   * What the damage costs the character in a turn: the `action` (a weapon attack, a spell cast), the `bonus` action, the `reaction`,
   * or nothing (`free` — it rides on an attack that is made anyway: Frenzy, Sneak Attack, Hunter's Mark's die). `legendary` is a
   * creature's legendary actions. Absent on pure adjustments (a manual correction, a damage multiplier).
   */
  economy?: ActionKind;
  /** One plain sentence on how the figure was reached. */
  detail: string;
  /** For a source that comes from a feature of the catalog: what the feature does, in the player's words. */
  hint?: string;
  /** For a source that comes from a feature: where the character has it from (a class, a subclass, a feat). */
  from?: string;
  /** Contribution to `standard` (Dmg · basic). */
  standard: number;
  /** Contribution to `perRound` (Dmg · avg round). */
  perRound: number;
  /** Contribution to `opening` (Dmg · burst). */
  opening: number;
}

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
  /** Where the three figures above come from, row by row (they sum to `standard`, `perRound` and `opening`). */
  sources: DamageSource[];
  /** What each of the next rounds spends: the action, the bonus action and the reaction (characters only). */
  ledger?: TurnLedger[];
  /** Things the data could not express, shown as "partial data" so a DM knows to correct the figure by hand. */
  gaps: string[];
}
