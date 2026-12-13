import { abilityModifier, proficiencyBonus } from "@/lib/characterMath";
import type { Character, Feature } from "@/lib/types";
import type { EncounterResourceMode } from "@/lib/types/encounter";
import { parseDamage } from "../dice";
import { findRule, limitedUses, rulesetOf } from "../combatRules";
import type { ConsumableUse } from "./consumables";

/**
 * Active abilities that carry their own damage in the D&D Beyond data (a breath weapon, Quickened Spell's cousins, Divine Spark…).
 * Nobody writes a rule for these: the sheet already says how many dice, what type, which save and how it is activated, so they become
 * ordinary options the planner spends like any other use.
 *
 * Only a stand-alone action qualifies — a feature whose text says it is added to a weapon hit (a maneuver, a smite) is a rider, which
 * is a different thing and still needs a rule.
 */
const RIDER_TEXT = /\bwhen you hit\b|\bhit a creature with\b|\bon a hit\b|\bwhen you (?:make|take) the attack\b|\bimmediately after you hit\b/i;

export function isStandaloneAbility(feature: Feature, ruleset: "2014" | "2024"): boolean {
  const d = feature.damage;
  if (!d || !d.saveAbility) return false;
  if (feature.group !== "action" && feature.group !== "bonusAction") return false;
  // A rule that models the feature, or reports it as not forecastable, has it covered; one that merely says "ignored" is a blanket for a family of
  // names ("Channel Divinity.*") and must not hide a feature whose own data carries damage and a save.
  const rule = findRule(feature.name, ruleset, "feature");
  if (rule && rule.status !== "ignored") return false;
  if (RIDER_TEXT.test(feature.description ?? "")) return false;
  const parsed = parseDamage(d.dice);
  return Boolean(parsed && parsed.diceCount > 0);
}

/** Shared pools an ability can draw from when its own entry tracks no charges: the pool is named in its text, with a cost per use. */
const POOLS: { text: RegExp; resource: RegExp }[] = [
  { text: /Channel Divinity/i, resource: /^Channel Divinity/i },
  { text: /Focus Points?|Ki Points?/i, resource: /^(Focus|Ki) Points?/i },
  { text: /Sorcery Points?/i, resource: /^Sorcery Points?/i },
];

/** Uses of a feature with no charges of its own: whatever its pool allows at the cost the text states (one point if it states none); one use if no pool is named. */
function pooledUses(character: Character, feature: Feature, mode: EncounterResourceMode): number {
  const text = `${feature.name} ${feature.description ?? ""}`;
  const pool = POOLS.find((p) => p.text.test(text));
  if (!pool) return 1;
  const left = limitedUses(character, pool.resource, mode);
  if (left === null) return 1;
  const cost = Number(text.match(/(\d+)\s+(?:Focus|Ki|Sorcery)\s+Points?/i)?.[1] ?? 1);
  return Math.floor(left / Math.max(1, cost));
}

/** One use per tracked charge of the feature (or one a round, when it is unlimited), as spendable options. */
export function abilityUses(character: Character, mode: EncounterResourceMode, rounds: number): ConsumableUse[] {
  const ruleset = rulesetOf(character);
  const out: ConsumableUse[] = [];
  const seen = new Set<string>();
  for (const feature of character.features) {
    const key = feature.name.toLowerCase();
    if (seen.has(key) || !isStandaloneAbility(feature, ruleset)) continue;
    seen.add(key);
    const d = feature.damage!;
    const parsed = parseDamage(d.dice)!;
    const mod = d.dcAbility ? abilityModifier(character.stats[d.dcAbility]) : abilityModifier(character.stats[d.saveAbility!]) * 0;
    const dc = 8 + proficiencyBonus(character.level) + mod;
    const limited = feature.max !== undefined;
    const uses = limited ? Math.max(0, mode === "rested" ? feature.max! : feature.current ?? feature.max!) : Math.min(Math.max(1, Math.round(rounds)), pooledUses(character, feature, mode));
    if (uses <= 0) continue;
    const half = /half as much damage|half damage/i.test(feature.description ?? "") ? 0.5 : 0;
    out.push({
      item: { name: feature.name },
      uses,
      from: feature.source,
      kind: "feature",
      option: {
        id: `feature:${feature.name}`,
        label: feature.name,
        ref: { kind: "feature", name: feature.name },
        cost: { kind: feature.group === "bonusAction" ? "bonus" : "action", availability: 1, slotLevel: 0 },
        roll: { kind: "save", ability: d.saveAbility!, dc, half, area: false },
        damage: { diceCount: parsed.diceCount, dieSides: parsed.dieSides, modifier: parsed.modifier },
        times: 1,
        types: d.type ? [d.type] : [],
      },
    });
  }
  return out;
}
