import { AbilityScores, CreatureTrait } from "@/lib/types";
import { diceAverage, parseDamage } from "../dice";
import { CombatOption, traitCost } from "./options";

/**
 * Stat-block reading: the one place a creature's text is turned into numbers, once, at the edge. Everything after it works on
 * `CombatOption`s. What the structured fields hold (attack bonus, damage rolls, save DC, group, recharge) is used as is; only what the
 * data cannot express is read from the text — how many attacks a Multiattack makes, the dice of a save-based action, a legendary
 * action's cost — and each such reading is reported to the caller as a gap.
 */

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, once: 1, two: 2, twice: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  // Ukrainian homebrew stat blocks write the count in words too.
  одну: 1, одна: 1, одне: 1, один: 1, дві: 2, два: 2, три: 3, чотири: 4, "п'ять": 5, шість: 6,
};
export const COUNT_WORD = "a|an|one|two|three|four|five|six|seven|eight|одну|одна|одне|один|дві|два|три|чотири|п['’ʼ]ять|шість|\\d+";
/** "attack" in English or Ukrainian (атака, атаки, атак...). */
const ATTACK_WORD = "attacks?|атак\\p{L}*";

export function readCount(token: string): number {
  return NUMBER_WORDS[token.toLowerCase().replace(/[’ʼ]/g, "'")] ?? Number(token);
}

/** One group of identical attacks in a Multiattack; `hint` is the attack name the text gave for it, when it gave one. */
export interface MultiattackPart {
  count: number;
  hint?: string;
}

/**
 * What a Multiattack's text says, as alternatives (a text with "or" offers
 * several routines; the caller picks the strongest). Each alternative is a
 * list of attack groups: "one Bite attack and two Claw attacks" is
 * [1 × Bite, 2 × Claw]; "three attacks: one with its Bite and two with its
 * Claws" is [1 × Bite, 2 × Claws]; "three melee attacks" is [3 × melee]. A
 * stat block's own text is the only place this lives — the structured trait
 * fields have no field for it (see `creatureStructuredInfer.ts`). Text that
 * offers to *replace* an attack with something else ("can replace one attack
 * with a spell") is cut off, so a replacement is never counted as an extra
 * attack. `null` when no number can be read, so the caller can flag the figure
 * as partial instead of guessing.
 */
export function multiattackPlan(description: string | undefined): MultiattackPart[][] | null {
  if (!description) return null;
  const start = description.search(/(?<![\p{L}])(?:makes?|здійснює|здійснюють|робить|виконує|проводить)(?![\p{L}])/iu);
  if (start < 0) return null;
  const text = description.slice(start).split(/(?<![\p{L}])(?:replace|substitute|instead|in place of|can cast|can use|замість|замінити|замінює)(?![\p{L}])/iu)[0];

  const alternatives: MultiattackPart[][] = [];
  for (const alternative of text.split(/(?<![\p{L}])(?:or|або)(?![\p{L}])/iu)) {
    const withNames = [...alternative.matchAll(new RegExp(`\\b(${COUNT_WORD}|once|twice)\\s+(?:with|using)\\s+(?:its|his|her|their|the|a|an)?\\s*([\\w'’ -]+?)(?=\\s+and\\b|[,.;:]|$)`, "gi"))];
    if (withNames.length > 0) {
      alternatives.push(withNames.map((m) => ({ count: readCount(m[1]), hint: m[2].trim() })));
      continue;
    }
    const direct = [...alternative.matchAll(new RegExp(`(?<![\\p{L}\\d])(${COUNT_WORD})\\s+((?:[\\p{L}'’-]+\\s+){0,3}?)(?:${ATTACK_WORD})(?![\\p{L}])`, "giu"))];
    if (direct.length > 0) alternatives.push(direct.map((m) => ({ count: readCount(m[1]), hint: m[2].trim() || undefined })));
  }
  return alternatives.length > 0 ? alternatives : null;
}

/** The total number of attacks of the strongest-by-count alternative — the headline "×N". */
export function multiattackCount(description: string | undefined): number | null {
  const plan = multiattackPlan(description);
  if (!plan) return null;
  return Math.max(...plan.map((alt) => alt.reduce((t, part) => t + part.count, 0)));
}

/** "Recharge 5-6" → 2/6, "Recharge 6" → 1/6; null for anything that isn't a dice recharge. */
export function rechargeChance(recharge: string): number | null {
  const match = recharge.match(/recharge\s*(\d)(?:\s*-\s*(\d))?/i);
  if (!match) return null;
  const low = Number(match[1]);
  const high = match[2] ? Number(match[2]) : low;
  return Math.max(0, Math.min(1, (high - low + 1) / 6));
}


/**
 * "3/Day", "1/Day (each)", "2 times per day" → 3, 1, 2; "Recharge after a Short or Long Rest" → 1; null for anything else (a dice recharge
 * or no limit at all). An "N per day" action is used at most N times in a fight.
 */
export function usesPerFight(recharge: string): number | null {
  const perDay = recharge.match(/(\d+)\s*(?:\/|times?\s*(?:per|a|each)\s*)\s*(?:day|rest|день)/i);
  if (perDay) return Math.max(1, Number(perDay[1]));
  if (/once\s*(?:per|a|each)\s*(?:day|rest)|recharge after (?:a )?(?:short|long)/i.test(recharge)) return 1;
  return null;
}

/** What a legendary action costs ("Costs 2 Actions"), 1 when the text says nothing. */
export function legendaryCost(trait: CreatureTrait): number {
  const match = `${trait.name} ${trait.description ?? ""}`.match(/costs?\s+(\d+)\s+actions?|коштує\s+(\d+)/i);
  return match ? Math.max(1, Number(match[1] ?? match[2])) : 1;
}

/** How many legendary actions the creature has per round — from its "Legendary Actions" trait ("can take 3 legendary actions", "has one Legendary Action"); 3 when the text names no number. */
export function legendaryBudget(traits: CreatureTrait[]): number {
  const intro = traits.find((t) => /^legendary actions?/i.test(t.name));
  const match = intro?.description?.match(new RegExp(`(?<![\\p{L}\\d])(${COUNT_WORD})\\s+legendary\\s+actions?`, "iu"));
  return match ? Math.max(1, readCount(match[1])) : 3;
}

/**
 * Most damage a creature can deal with its legendary actions in one round: each option (an attack or a
 * save-based action in the legendary list) has a damage and an action cost, and the budget is spent on the best
 * mix — a 1-cost attack three times can beat a 2-cost one plus a 1-cost one.
 */
export function bestLegendary(options: Array<{ name: string; damage: number; cost: number }>, budget: number): { damage: number; used: Array<{ name: string; times: number }> } {
  const best: Array<{ damage: number; used: Map<string, number> }> = Array.from({ length: budget + 1 }, () => ({ damage: 0, used: new Map() }));
  for (let spent = 1; spent <= budget; spent++) {
    best[spent] = { damage: best[spent - 1].damage, used: new Map(best[spent - 1].used) };
    for (const option of options) {
      if (option.cost > spent) continue;
      const before = best[spent - option.cost];
      if (before.damage + option.damage > best[spent].damage + 1e-9) {
        const used = new Map(before.used);
        used.set(option.name, (used.get(option.name) ?? 0) + 1);
        best[spent] = { damage: before.damage + option.damage, used };
      }
    }
  }
  const top = best[budget];
  return { damage: top.damage, used: [...top.used].map(([name, times]) => ({ name, times })) };
}


/**
 * A save-based action as an option. The structured `save` field carries only the DC and ability; the dice exist only in the trait's
 * description ("... takes 45 (13d6) fire damage ..."), so they are read from it and the caller reports a partial-data gap.
 */
export function traitSaveOption(trait: CreatureTrait): CombatOption | null {
  if (!trait.save || !trait.description) return null;
  const match =
    trait.description.match(/\((\d+d\d+(?:\s*[+-]\s*\d+)?)\)\s*(?:([a-z]+)\s+)?damage/i) ??
    trait.description.match(/(\d+d\d+(?:\s*[+-]\s*\d+)?)\s+(?:([A-Za-z]+)\s+)?damage/i) ??
    (() => {
      const effect = (trait.effects ?? []).find((e) => /^\d+d\d+/.test(e.amount ?? "") && /damage|шкод/i.test(e.label ?? ""));
      return effect ? ([effect.amount, effect.amount, ((effect.label ?? "").match(/([A-Za-z]+) damage/i) ?? [])[1]] as unknown as RegExpMatchArray) : null;
    })();
  if (!match) return null;
  const parsed = parseDamage(match[1]);
  if (!parsed) return null;
  const half = /half as much damage|half damage|вдвічі менше|половин/i.test(trait.description) ? 0.5 : 0;
  const recharge = trait.recharge ? rechargeChance(trait.recharge) : null;
  const ability: keyof AbilityScores = trait.save.ability;
  return {
    id: `trait:${trait.name}`,
    label: trait.name,
    ref: { kind: "trait", name: trait.name },
    cost: traitCost(trait, recharge, legendaryCost(trait), trait.recharge ? (usesPerFight(trait.recharge) ?? undefined) : undefined),
    roll: { kind: "save", ability, dc: trait.save.dc, half, area: Boolean(trait.aoe) },
    damage: { diceCount: parsed.diceCount, dieSides: parsed.dieSides, modifier: parsed.modifier },
    times: 1,
    types: match[2] ? [match[2].toLowerCase()] : [],
  };
}

export { diceAverage };

/**
 * What the engine could not read from a stat block, found once when it is imported so the DM can fix it there rather than meet a gap
 * in a forecast later: a Multiattack with no readable attack count, a save-based action whose damage dice are not in its text, and an
 * action whose text names a saving throw while its structured `save` is missing.
 */
export function creatureMechanicsReview(traits: CreatureTrait[]): string[] {
  const out: string[] = [];
  for (const trait of traits) {
    if (/^multiattack/i.test(trait.name) && multiattackPlan(trait.description) === null) {
      out.push(`${trait.name}: кількість атак не прочитано з тексту — рахуватиметься одна атака.`);
    }
    if (trait.save && trait.group !== "trait" && /damage|шкод/i.test(trait.description ?? "") && traitSaveOption(trait) === null) {
      out.push(`${trait.name}: рятунок є, але кубиків шкоди в описі не знайдено — шкода не рахуватиметься.`);
    }
    if (!trait.save && !trait.attack && /\bDC\s*\d+\b[^.]*saving throw/i.test(trait.description ?? "") && /\d+d\d+/.test(trait.description ?? "") && trait.group !== "trait") {
      out.push(`${trait.name}: в описі є рятунок із шкодою, але поле "save" не заповнене — шкода не рахуватиметься.`);
    }
  }
  return out;
}
