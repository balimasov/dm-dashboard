import { crValue } from "./xpBudget";

export type EncounterWarningId = "many" | "powerful" | "complexity" | "over-budget" | "above-high" | "modified";

export interface EncounterWarning {
  id: EncounterWarningId;
  label: string;
  text: string;
}

export interface WarningInput {
  /** Levels of the counted player characters. */
  levels: number[];
  /** Counted enemies, one entry per stat block row. */
  enemies: Array<{ name: string; count: number; cr?: string; statBlock: string; statsModified: boolean; crChanged: boolean }>;
  xp: number;
  highBudget: number;
  target: { value: number; exceeded: number };
  /** The target is exactly the official High budget — "Over Budget" would only repeat "Above High". */
  targetIsHigh: boolean;
}

/**
 * Informational flags next to the official rating. They never change any
 * number — they point at things the XP budget does not capture (too many
 * bodies, a creature that outclasses the party, a stat block edited without
 * re-rating its CR...).
 */
export function encounterWarnings(input: WarningInput): EncounterWarning[] {
  const { levels, enemies, xp } = input;
  if (enemies.length === 0) return [];
  const out: EncounterWarning[] = [];

  const creatures = enemies.reduce((t, e) => t + e.count, 0);
  if (levels.length > 0 && creatures > levels.length * 2) {
    out.push({ id: "many", label: "Many Creatures", text: `${creatures} enemies against ${levels.length} characters — more than twice as many, so the action economy favors the enemy side.` });
  }

  if (levels.length > 0) {
    const average = levels.reduce((a, b) => a + b, 0) / levels.length;
    const strong = enemies.filter((e) => (crValue(e.cr) ?? 0) > average);
    if (strong.length > 0) {
      out.push({ id: "powerful", label: "Powerful Creature", text: `${strong.map((e) => `${e.name} (CR ${e.cr})`).join(", ")} outranks the party's average level (${Math.round(average * 10) / 10}).` });
    }
  }

  const blocks = new Set(enemies.map((e) => e.statBlock));
  if (blocks.size > 3) {
    out.push({ id: "complexity", label: "Stat Block Complexity", text: `${blocks.size} different stat blocks — more than three is a lot to run at once.` });
  }

  if (input.target.exceeded > 0 && !input.targetIsHigh) {
    out.push({ id: "over-budget", label: "Over Budget", text: `${xp.toLocaleString("en-US")} XP is ${input.target.exceeded.toLocaleString("en-US")} over your target budget of ${input.target.value.toLocaleString("en-US")}.` });
  }
  if (xp > input.highBudget && input.highBudget > 0) {
    out.push({ id: "above-high", label: "Above High", text: `${xp.toLocaleString("en-US")} XP is past the official High budget of ${input.highBudget.toLocaleString("en-US")}.` });
  }

  const modified = enemies.filter((e) => e.statsModified && !e.crChanged);
  if (modified.length > 0) {
    out.push({ id: "modified", label: "Modified Creature", text: `${modified.map((e) => e.name).join(", ")} ${modified.length === 1 ? "has" : "have"} changed combat stats but the CR (and XP) was not re-rated, so the budget may understate its real strength.` });
  }
  return out;
}
