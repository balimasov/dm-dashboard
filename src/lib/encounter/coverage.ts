import type { Character, Feature } from "@/lib/types/character";
import { isStandaloneAbility } from "./core/abilities";
import { findRule, rulesetOf } from "./combatRules";

/**
 * How well the engine understands a character's abilities. Every distinct feature lands in exactly one bucket:
 *
 * - `counted`    — a catalog rule models it (its damage is in the figures);
 * - `notCounted` — the catalog knows it but cannot forecast it (positional / unmodeled);
 * - `ignored`    — the catalog says it never changes damage;
 * - `noDamage`   — nobody wrote a rule, but nothing in its text or data deals damage (decided automatically);
 * - `active`     — D&D Beyond gives it its own damage dice, and no rule says how it is used (listed, not counted yet);
 * - `unknown`    — its text mentions damage, but nothing classifies it yet.
 */
export interface CoverageReport {
  total: number;
  counted: number;
  notCounted: number;
  ignored: number;
  noDamage: number;
  active: string[];
  unknown: string[];
}

/** A description that can add damage: it names damage, extra dice, or a die roll. */
export function mentionsDamage(description: string | undefined): boolean {
  if (!description) return false;
  return /\bdamage\b|\bd\d+\b|\bextra\s+\w+\s+dice\b/i.test(description);
}

export function featureCoverage(c: Pick<Character, "ruleset" | "features">): CoverageReport {
  const ruleset = rulesetOf(c);
  const report: CoverageReport = { total: 0, counted: 0, notCounted: 0, ignored: 0, noDamage: 0, active: [], unknown: [] };
  const seen = new Set<string>();
  for (const feature of c.features) {
    const key = feature.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    report.total++;
    const rule = findRule(feature.name, ruleset, "feature");
    if (feature.damage && isStandaloneAbility(feature, ruleset)) report.counted++;
    else if (rule) {
      if (rule.status === "modeled") report.counted++;
      else if (rule.status === "ignored") report.ignored++;
      else report.notCounted++;
    } else if (feature.damage) report.active.push(describeActive(feature));
    else if (!mentionsDamage(feature.description)) report.noDamage++;
    else report.unknown.push(feature.name);
  }
  return report;
}

function describeActive(feature: Feature): string {
  const d = feature.damage;
  if (!d) return feature.name;
  return `${feature.name} (${d.dice}${d.type ? ` ${d.type}` : ""}${d.saveAbility ? `, ${d.saveAbility.toUpperCase()} save` : ""})`;
}
