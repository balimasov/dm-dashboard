import { AbilityScores } from "@/lib/types";
import { AttackRoutine } from "./attackRoutine";
import type { CoverageReport } from "./coverage";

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

/**
 * How a damage figure is reached, in three typed parts that are never mixed in one expression: the `chance` that it happens (a chain of
 * steps, each with its own percentage), the `damage` when it does, and `times` — how often. The figure of a row is
 * chance × damage × times. Every source of damage, whatever it is (weapon, spell, feature, item, a creature's action), fills the same
 * fields, so every row reads the same way and nothing is written per ability. `terms.ts` has the builders and the text of each part.
 */
export type ChanceStep =
  /** A rider's condition: at least one of `of` attacks hits (`need: "hit"`) or crits (`"crit"`). */
  | { kind: "trigger"; need: "hit" | "crit"; of: number; pct: number }
  /** An attack roll against the average AC; `crit` is the chance of a critical hit (0 when it does not matter). */
  | { kind: "attack"; bonus: number; ac: number; adv?: "advantage" | "disadvantage"; /** What gives the advantage, when the sheet says. */ advFrom?: string[]; pct: number; crit: number }
  /** The target fails a saving throw (`bonus` is the enemies' average bonus). */
  | { kind: "save"; ability: string; dc: number; bonus: number; pct: number }
  /** The roll of the weapon it rides on (Hex, Divine Favor). */
  | { kind: "inherit"; from: string; pct: number }
  /** A recharge ability: used in round 1, then only when it has recharged. */
  | { kind: "recharge"; pct: number };

export type DamageFigure =
  | {
      kind: "dice";
      /** "1d6 + 6", "2d10", or a flat number. */
      dice: string;
      average: number;
      type?: string;
      /** What a critical hit adds. */
      critExtra?: number;
      /** What happens to the damage on a successful save. */
      onSave?: "half" | "none";
      /** Corrections folded into the figure (the advantage an attack gives up). */
      adjust?: Array<{ label: string; value: number }>;
    }
  /** Several named amounts in one row (a creature's legendary or lair options, a Multiattack's mix). */
  | { kind: "parts"; parts: Array<{ label: string; average: number }> }
  /** A source that is listed but deals nothing in the forecast. */
  | { kind: "none"; reason: string };

export type TimesUnit = "attack action" | "bonus action" | "turn" | "hit" | "crit" | "cast" | "round" | "use";
export type TimesTag = "concentration" | "legendary" | "lair" | "one slot" | "free cast" | "carried";

export interface DamageTerms {
  /** Steps whose percentages multiply; empty = it always happens. */
  chance: ChanceStep[];
  damage: DamageFigure;
  times: {
    count: number;
    per: TimesUnit;
    /** A burst or area effect: how many targets it hits. */
    targets?: number;
    /** A limited resource: how many uses (of its maximum) the fight has. */
    uses?: { left: number; max?: number };
    /** It is used in `used` of the `of` rounds the forecast covers. */
    rounds?: { used: number; of: number };
    tags?: TimesTag[];
  };
}

/** What a source of damage uses up in a turn — see `DamageSource.economy`. */
export type ActionKind = "action" | "bonus" | "reaction" | "free" | "legendary" | "lair";

/** What one round of a character spends, by name — so a DM can see at a glance that no round books two bonus actions. */
export interface TurnLedger {
  action: string[];
  bonus: string[];
  reaction: string[];
  /** A creature's legendary actions used this round, and how many of its pool they cost. */
  legendary: string[];
  legendarySpent: number;
  /** The lair action taken on initiative count 20 (a creature fighting in its lair). */
  lair: string[];
}

/**
 * One line of the "where do the numbers come from" table: a source of damage
 * and what it adds to each of the three headline figures. The rows of a
 * combatant add up exactly to its `standard`, `perRound` and `opening`.
 */
export interface DamageSource {
  label: string;
  /** The sheet entry this row comes from, so the table can show the app's own hint for it: a weapon's, a spell's or a feature's on a character, or an action/trait of a creature's stat block. */
  ref?: { kind: "weapon" | "spell" | "feature" | "trait" | "item"; name: string };
  /** How the number is reached, always in the same three typed parts — see `DamageTerms`. */
  terms?: DamageTerms;
  /** One extra sentence a DM needs beside the numbers (what costs the bonus action, why a use is skipped…). */
  note?: string;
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
  /** How much of the character's feature list the engine understands (characters only). */
  coverage?: CoverageReport;
}
