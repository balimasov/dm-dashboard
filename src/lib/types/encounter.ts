/** Mirrors `AdvantageMode` in `diceRoller.ts` — redeclared here because `lib/types/` never imports from sibling lib modules (it is the bottom of the dependency graph, see `index.ts`). */
export type EncounterAdvantage = "normal" | "advantage" | "disadvantage";

/**
 * How limited resources (spell slots, Rage, Action Surge...) are treated when
 * estimating a character's damage: `"rested"` counts every maximum, `"current"`
 * counts what the sheet has left right now. A calculator-only choice — it
 * never changes the real character.
 */
export type EncounterResourceMode = "rested" | "current";

/**
 * The attack routine a damage estimate is built from — "N attacks of
 * `attackBonus` to hit, each dealing `diceCount`d`dieSides` + `modifier`". Every
 * field is optional here because this is stored as an *override* on top of
 * whatever the calculator derived from the sheet/stat block (see
 * `combatProfile.ts`): an absent field keeps the derived value.
 */
export interface AttackRoutineOverride {
  attacks?: number;
  attackBonus?: number;
  diceCount?: number;
  dieSides?: number;
  modifier?: number;
  advantage?: EncounterAdvantage;
}

/** Per-combatant setup for a character, NPC or companion — keyed by their id in `Encounter.allies`. */
export interface EncounterAllySetup {
  /** Counted in this encounter's math (a pure what-if toggle, nothing on the sheet changes). */
  included: boolean;
  /** Manual correction of the derived attack routine, e.g. a feature the sheet's data can't express. */
  attack?: AttackRoutineOverride;
  /** Manual per-round damage with every resource available — replaces the derived figure when set. */
  sustainedDamage?: number;
  /** Manual opening-round damage with every resource available — replaces the derived figure when set. */
  openingDamage?: number;
}

/**
 * Per-creature setup for an enemy — keyed by the creature's id in
 * `Encounter.enemies`. Everything here is a change *inside this encounter*:
 * the creature's own stat block is never written.
 */
export interface EncounterEnemySetup {
  included: boolean;
  /** How many of this creature stand in the fight. */
  count: number;
  /** Percent of the creature's own max HP (100 = unchanged). */
  hpPercent: number;
  /** Added to the creature's AC. */
  acDelta: number;
  /** Multiplies every damage figure (1 = unchanged). */
  damageMultiplier: number;
  /** Changes the XP budget only — it deliberately does not strengthen the creature. XP comes from the new CR's table row, not from the stat block. */
  crOverride?: string;
  /** An alternative XP value for this fight (e.g. the creature in its lair); wins over both the stat block's XP and `crOverride`. */
  xpOverride?: number;
  attack?: AttackRoutineOverride;
}

/**
 * A saved encounter — a DM's prepared fight for one campaign. It stores
 * only the *setup* (who is counted, enemy tweaks, target length); characters'
 * HP, levels and resources and creatures' stat blocks are always read live
 * from the sheets, so reopening an encounter recalculates every number.
 * Combatants missing from `allies`/`enemies` (added to the campaign after the
 * encounter was saved) fall back to the defaults in `encounterDefaults.ts`.
 */
export type EncounterTargetDifficulty = "low" | "moderate" | "high";

export interface Encounter {
  id: string;
  campaignId: string;
  name: string;
  /** How many rounds the DM wants the fight to last — drives the target-HP figure. */
  targetRounds: number;
  resourceMode: EncounterResourceMode;
  /** Which official budget the DM aims for. */
  targetDifficulty: EncounterTargetDifficulty;
  /** Percent of that budget the DM is willing to spend (100 = the official figure). Only the target moves — the official scale stays. */
  budgetMultiplier: number;
  allies: Record<string, EncounterAllySetup>;
  enemies: Record<string, EncounterEnemySetup>;
  createdAt: string;
  updatedAt: string;
}
