import { AbilityScores, AttackRoutineOverride, Creature, CreatureAttack, CreatureTrait } from "@/lib/types";
import { AttackRoutine, applyRoutineOverride, damagePerHit, routineBreakdown, routineDamage } from "./attackRoutine";
import { CombatantDamage, DamageCalc, DamageContext, DamageSource, FORECAST_ROUNDS } from "./damageContext";
import { diceAverage, parseDamage } from "./dice";

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, once: 1, two: 2, twice: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  // Ukrainian homebrew stat blocks write the count in words too.
  одну: 1, одна: 1, одне: 1, один: 1, дві: 2, два: 2, три: 3, чотири: 4, "п'ять": 5, шість: 6,
};
const COUNT_WORD = "a|an|one|two|three|four|five|six|seven|eight|одну|одна|одне|один|дві|два|три|чотири|п['’ʼ]ять|шість|\\d+";
/** "attack" in English or Ukrainian (атака, атаки, атак...). */
const ATTACK_WORD = "attacks?|атак\\p{L}*";

function readCount(token: string): number {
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

/** Damage of a stat-block attack as one routine — its several rolls (a bite plus extra cold damage) are folded into one expression. */
function attackRoutine(attack: CreatureAttack, attacks: number): { routine: AttackRoutine; bonusMissing: boolean } {
  let diceCount = 0;
  let dieSides = 0;
  let modifier = 0;
  for (const roll of attack.damage) {
    const parsed = parseDamage(roll.dice);
    if (!parsed) continue;
    if (diceCount === 0 && parsed.diceCount > 0) {
      diceCount = parsed.diceCount;
      dieSides = parsed.dieSides;
      modifier += parsed.modifier;
    } else {
      modifier += diceAverage(parsed.diceCount, parsed.dieSides) + parsed.modifier;
    }
  }
  const bonusMissing = attack.attackBonus === undefined;
  return {
    routine: { attacks, attackBonus: attack.attackBonus ?? 4, diceCount, dieSides, modifier, advantage: "normal" },
    bonusMissing,
  };
}

interface SaveDamage {
  name: string;
  /** Per creature hit, if every one fails. */
  fullDamage: number;
  /** Expected damage per creature hit, after the opposing side's saves. */
  perTarget: number;
  /** Expected damage across the creatures it is assumed to hit. */
  total: number;
  /** Chance per round that the ability is available (recharge), 1 for an unlimited one, 0 for once-per-fight. */
  perRoundChance: number;
  unlimited: boolean;
  area: boolean;
  types: string[];
  /** One plain sentence on how `perTarget` was reached. */
  detail: string;
  /** The same in three parts: chance, damage, times. */
  calc: DamageCalc;
}

/** "Recharge 5-6" → 2/6, "Recharge 6" → 1/6; null for anything that isn't a dice recharge. */
function rechargeChance(recharge: string): number | null {
  const match = recharge.match(/recharge\s*(\d)(?:\s*-\s*(\d))?/i);
  if (!match) return null;
  const low = Number(match[1]);
  const high = match[2] ? Number(match[2]) : low;
  return Math.max(0, Math.min(1, (high - low + 1) / 6));
}

/**
 * Damage of a save-based action. The structured `save` field carries only
 * the DC and ability; the damage dice exist only in the trait's description,
 * so they are read from it ("... takes 45 (13d6) fire damage ...") and the
 * result is reported as a partial-data gap by the caller.
 */
function saveDamage(trait: CreatureTrait, ctx: DamageContext): SaveDamage | null {
  if (!trait.save || !trait.description) return null;
  // "takes 45 (13d6) fire damage", "takes 2d6 Cold damage" — or, failing both, a structured effect carrying the dice.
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
  const fullDamage = diceAverage(parsed.diceCount, parsed.dieSides) + parsed.modifier;
  const saved = Math.min(1, Math.max(0, (21 + ctx.saveBonus(trait.save.ability) - trait.save.dc) / 20));
  const half = /half as much damage|half damage|вдвічі менше|половин/i.test(trait.description) ? 0.5 : 0;
  const perTarget = fullDamage * (1 - saved + half * saved);
  const area = Boolean(trait.aoe);
  const recharge = trait.recharge ? rechargeChance(trait.recharge) : null;
  return {
    name: trait.name,
    fullDamage,
    perTarget,
    total: area ? perTarget * ctx.areaTargets : perTarget,
    perRoundChance: trait.recharge ? (recharge ?? 0) : 1,
    unlimited: !trait.recharge,
    area,
    types: match[2] ? [match[2].toLowerCase()] : [],
    calc: {
      chance: `${Math.round((1 - saved) * 100)}% that a target fails its save (DC ${trait.save.dc} ${trait.save.ability.toUpperCase()})`,
      damage: `${Math.round(fullDamage * 10) / 10}${half ? "; half on a successful save" : "; nothing on a successful save"}`,
      times: area ? `one use on ${ctx.areaTargets} ${ctx.areaTargets === 1 ? "target" : "targets"}` : "one use",
    },
    detail: `DC ${trait.save.dc} ${trait.save.ability.toUpperCase()}: ${Math.round((1 - saved) * 100)}% fail × ${Math.round(fullDamage)} damage${half ? ", half on a save" : ""}${area ? `, assumed to hit ${ctx.areaTargets} ${ctx.areaTargets === 1 ? "target" : "targets"}` : ""}`,
  };
}

function legendaryCost(trait: CreatureTrait): number {
  const match = `${trait.name} ${trait.description ?? ""}`.match(/costs?\s+(\d+)\s+actions?|коштує\s+(\d+)/i);
  return match ? Math.max(1, Number(match[1] ?? match[2])) : 1;
}

/** How many legendary actions the creature has per round — from its "Legendary Actions" trait ("can take 3 legendary actions", "has one Legendary Action"); 3 when the text names no number. */
function legendaryBudget(traits: CreatureTrait[]): number {
  const intro = traits.find((t) => /^legendary actions?/i.test(t.name));
  const match = intro?.description?.match(new RegExp(`(?<![\\p{L}\\d])(${COUNT_WORD})\\s+legendary\\s+actions?`, "iu"));
  return match ? Math.max(1, readCount(match[1])) : 3;
}

/**
 * Most damage a creature can deal with its legendary actions in one round: each option (an attack or a
 * save-based action in the legendary list) has a damage and an action cost, and the budget is spent on the best
 * mix — a 1-cost attack three times can beat a 2-cost one plus a 1-cost one.
 */
function bestLegendary(options: Array<{ name: string; damage: number; cost: number }>, budget: number): { damage: number; used: Array<{ name: string; times: number }> } {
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

export interface CreatureDamageOptions {
  /** A manual correction of the main attack routine. */
  attack?: AttackRoutineOverride;
  /** Multiplies every figure (an enemy's "damage ×" tweak); 1 when absent. */
  damageMultiplier?: number;
  /** Manual per-round / opening figures with every resource available. */
  sustainedDamage?: number;
  openingDamage?: number;
}

/**
 * Damage figures for any `Creature` — an enemy, an NPC or a companion — from
 * its structured traits only. Attacks use the structured `attack` (to-hit and
 * damage rolls); the number of attacks comes from the Multiattack text; a
 * save-based action uses its structured DC plus the damage in its description;
 * legendary attacks add what their action cost allows per round. Anything the
 * data cannot express (spellcasting, an attack without structure) is listed
 * in `gaps` rather than guessed.
 */
export function creatureDamage(creature: Creature, ctx: DamageContext, options: CreatureDamageOptions = {}): CombatantDamage {
  const gaps: string[] = [];
  const multiplier = options.damageMultiplier ?? 1;

  const actionAttacks = creature.traits.filter((t) => t.attack && (t.group === "action" || t.group === undefined || t.group === "trait"));
  const bonusAttacks = creature.traits.filter((t) => t.attack && t.group === "bonusAction");
  const reactionAttacks = creature.traits.filter((t) => t.attack && t.group === "reaction");
  const multiattack = creature.traits.find((t) => /^multiattack/i.test(t.name));

  const plan = multiattack ? multiattackPlan(multiattack.description) : null;
  if (multiattack && !plan) gaps.push("Multiattack text has no attack count — assumed one attack");

  const singles = actionAttacks.map((trait) => {
    const { routine, bonusMissing } = attackRoutine(trait.attack!, 1);
    if (bonusMissing) gaps.push(`${trait.name}: attack bonus missing — assumed +4`);
    return { trait, routine, expected: routineDamage(routine, ctx.armorClass) };
  });
  singles.sort((a, b) => b.expected - a.expected);
  const bestSingle = singles[0];
  const meanSingle = singles.length > 0 ? singles.reduce((total, s) => total + s.expected, 0) / singles.length : 0;

  /** The attack a Multiattack part names ("Claws" → Claw), or the average attack when the text names none that matches. */
  const expectedFor = (hint: string | undefined): number => {
    if (!hint) return meanSingle;
    const wanted = hint.toLowerCase().replace(/s\b/g, "");
    const match = singles.find((s) => {
      const name = s.trait.name.toLowerCase().replace(/s\b/g, "");
      return wanted.includes(name) || name.includes(wanted);
    });
    return match ? match.expected : meanSingle;
  };

  let attackCount = 1;
  let multiTotal = 0;
  if (plan) {
    for (const alternative of plan) {
      const total = alternative.reduce((t, part) => t + part.count * expectedFor(part.hint), 0);
      if (total > multiTotal) {
        multiTotal = total;
        attackCount = alternative.reduce((t, part) => t + part.count, 0);
      }
    }
  }

  let routine: AttackRoutine | null = null;
  let attackDamage = 0;
  let routineLabel = "No attack";
  if (bestSingle) {
    routine = { ...bestSingle.routine, attacks: attackCount };
    routineLabel = plan ? `Multiattack ×${attackCount}` : bestSingle.trait.name;
    attackDamage = plan ? multiTotal : bestSingle.expected;
    if (options.attack) {
      routine = applyRoutineOverride(routine, options.attack);
      attackDamage = routineDamage(routine, ctx.armorClass);
    }
  }

  const bonusAttackRanked = bonusAttacks.map((t) => ({ trait: t, damage: routineDamage(attackRoutine(t.attack!, 1).routine, ctx.armorClass) })).sort((a, b) => b.damage - a.damage);
  const bonusAttack = bonusAttackRanked[0]?.damage ?? 0;

  // A save-based action belongs to one economy slot: the action, the bonus action, or the legendary list — never mixed.
  const saveOf = (groups: Array<CreatureTrait["group"]>) =>
    creature.traits
      .filter((t) => groups.includes(t.group))
      .map((t) => saveDamage(t, ctx))
      .filter((s): s is SaveDamage => s !== null)
      .sort((a, b) => b.total - a.total);
  const saves = saveOf(["action", undefined, "trait"]);
  const bonusSave = saveOf(["bonusAction"]).find((s) => s.unlimited);
  const legendarySaves = saveOf(["legendary"]);
  if (saves.length > 0 || bonusSave || legendarySaves.length > 0) gaps.push("Save-based damage read from the description text");
  const unlimitedSave = saves.find((s) => s.unlimited);
  const limitedSave = saves.find((s) => !s.unlimited);

  const bonusDamage = Math.max(bonusAttack, bonusSave?.total ?? 0);
  const standardBase = Math.max(attackDamage, unlimitedSave?.total ?? 0);
  const standard = standardBase + bonusDamage;

  const legendaryOptions = [
    ...creature.traits.filter((t) => t.attack && t.group === "legendary").map((t) => ({ name: t.name, damage: routineDamage(attackRoutine(t.attack!, 1).routine, ctx.armorClass), cost: legendaryCost(t) })),
    ...legendarySaves.map((s) => ({ name: s.name, damage: s.total, cost: legendaryCost({ name: s.name, group: "legendary", description: creature.traits.find((t) => t.name === s.name)?.description }) })),
  ];
  const legendaryActions = legendaryBudget(creature.traits);
  const legendaryPlan = legendaryOptions.length > 0 ? bestLegendary(legendaryOptions, legendaryActions) : { damage: 0, used: [] };
  const legendary = legendaryPlan.damage;
  let perRound = standard + legendary;
  let opening = standard + legendary;
  if (limitedSave) {
    const gain = Math.max(0, limitedSave.total - standardBase);
    opening = standard + gain + legendary;
    perRound += limitedSave.perRoundChance > 0 ? limitedSave.perRoundChance * gain : 0;
  }

  const spellNames = (creature.spellcasting?.spellGroups ?? []).flatMap((g) => g.spells);
  if (spellNames.length > 0) {
    gaps.push(`Spells (${spellNames.slice(0, 3).join(", ")}${spellNames.length > 3 ? "…" : ""}) are listed without damage data and are not counted — set a figure by hand if it casts them`);
  } else if (!bestSingle && saves.length === 0) {
    gaps.push("No structured attack — fill the creature's mechanics or set it by hand");
  }

  const hits: Array<{ name: string; damage: number }> = singles.map((s) => ({ name: s.trait.name, damage: damagePerHit(s.routine) }));
  for (const s of saves) hits.push({ name: s.name, damage: s.fullDamage });
  hits.sort((a, b) => b.damage - a.damage);
  const areaSave = saves.filter((s) => s.area).sort((a, b) => b.fullDamage - a.fullDamage)[0];

  const types = new Set<string>();
  for (const t of creature.traits) for (const roll of t.attack?.damage ?? []) if (roll.damageType) types.add(roll.damageType.toLowerCase());
  for (const s of saves) for (const type of s.types) types.add(type);

  let sustainedFull = perRound * multiplier;
  let openingFull = opening * multiplier;
  if (options.sustainedDamage !== undefined) sustainedFull = options.sustainedDamage;
  if (options.openingDamage !== undefined) openingFull = options.openingDamage;
  // A creature has no tracked resources: round 1 is the opening figure, every later round the steady one.
  const schedule = Array.from({ length: FORECAST_ROUNDS }, (_, r) => (r === 0 ? openingFull : sustainedFull));

  // ---- Where the numbers come from, row by row; they add up to standard / perRound / opening before the multiplier.
  const sources: DamageSource[] = [];
  // The row of the basic attack points at the Multiattack text when it is a multiattack, else at the single attack it uses.
  const attackRef: DamageSource["ref"] = plan && !options.attack && multiattack ? { kind: "trait", name: multiattack.name } : bestSingle ? { kind: "trait", name: bestSingle.trait.name } : undefined;
  const legendaryTrait = creature.traits.find((t) => /^legendary actions/i.test(t.name));
  const useSave = unlimitedSave !== undefined && unlimitedSave.total > attackDamage;
  if (useSave && unlimitedSave) {
    sources.push({ label: unlimitedSave.name, ref: { kind: "trait", name: unlimitedSave.name }, economy: "action", calc: unlimitedSave.calc, detail: unlimitedSave.detail, standard: unlimitedSave.total, perRound: unlimitedSave.total, opening: unlimitedSave.total });
  } else if (routine) {
    const breakdown = routineBreakdown(routine, ctx.armorClass);
    const dice = diceAverage(routine.diceCount, routine.dieSides);
    const detail = plan && !options.attack
      ? `Multiattack text: ${routine.attacks} attacks, each rated at the attack it names (hit chance vs AC ${Math.round(ctx.armorClass)})`
      : `${routine.attacks} ${routine.attacks === 1 ? "attack" : "attacks"} × (${Math.round(breakdown.hitChance * 100)}% to hit AC ${Math.round(ctx.armorClass)} × ${Math.round((dice + routine.modifier) * 10) / 10} per hit + ${Math.round(breakdown.critChance * 100)}% crit × ${Math.round(dice * 10) / 10} extra dice)`;
    const planned = Boolean(plan && !options.attack);
    const r1 = (n: number) => Math.round(n * 10) / 10;
    const modText = routine.modifier ? ` ${routine.modifier > 0 ? "+" : "−"} ${r1(Math.abs(routine.modifier))}` : "";
    const calc: DamageCalc = planned
      ? { chance: `each attack is rated at its own to-hit against AC ${Math.round(ctx.armorClass)}`, damage: `${r1(attackDamage / routine.attacks)} on average per attack, hits and crits included`, times: `${routine.attacks} attacks (Multiattack)` }
      : {
          chance: `${Math.round(breakdown.hitChance * 100)}% to hit (${routine.attackBonus >= 0 ? "+" : ""}${routine.attackBonus} vs AC ${Math.round(ctx.armorClass)}${routine.advantage === "advantage" ? ", advantage" : routine.advantage === "disadvantage" ? ", disadvantage" : ""}), ${Math.round(breakdown.critChance * 100)}% to crit`,
          damage: `${r1(dice + routine.modifier)} per hit (${routine.diceCount}d${routine.dieSides}${modText}); a crit adds ${r1(dice)}`,
          times: `${routine.attacks} ${routine.attacks === 1 ? "attack" : "attacks"}`,
        };
    sources.push({ label: routineLabel, ref: attackRef, economy: "action", calc, detail, standard: attackDamage, perRound: attackDamage, opening: attackDamage });
  }
  const bonusName = bonusSave && bonusSave.total > bonusAttack ? bonusSave.name : bonusAttackRanked[0]?.trait.name;
  if (bonusDamage > 0) sources.push({ label: bonusSave && bonusSave.total > bonusAttack ? bonusSave.name : "Bonus action attack", ref: bonusName ? { kind: "trait", name: bonusName } : undefined, economy: "bonus", calc: { damage: `${Math.round(bonusDamage * 10) / 10} expected, hits and saves included`, times: "one bonus action every round" }, detail: "Its best bonus-action option, every round (the bonus action is separate from the action)", standard: bonusDamage, perRound: bonusDamage, opening: bonusDamage });
  if (limitedSave) {
    const gain = Math.max(0, limitedSave.total - standardBase);
    if (gain > 0) {
      sources.push({
        label: limitedSave.name,
        ref: { kind: "trait", name: limitedSave.name },
        economy: "action",
        calc: { ...limitedSave.calc, times: `round 1, then ${Math.round(limitedSave.perRoundChance * 100)}% of the later rounds (recharge) — ${limitedSave.calc.times}` },
        note: "Replaces the basic attack, so the row shows only the gain over it.",
        detail: `${limitedSave.detail}; replaces the basic attack — round 1 uses it, later rounds ${Math.round(limitedSave.perRoundChance * 100)}% of the time`,
        standard: 0,
        perRound: limitedSave.perRoundChance > 0 ? limitedSave.perRoundChance * gain : 0,
        opening: gain,
      });
    }
  }
  if (legendary > 0) {
    const spent = legendaryPlan.used.map((u) => `${u.name} ×${u.times}`).join(", ");
    sources.push({ label: "Legendary actions", ref: legendaryTrait ? { kind: "trait", name: legendaryTrait.name } : undefined, economy: "legendary", calc: { damage: spent, times: `${legendaryActions} legendary ${legendaryActions === 1 ? "action" : "actions"} per round, between other creatures' turns` }, detail: `${legendaryActions} legendary ${legendaryActions === 1 ? "action" : "actions"} per round, used between other creatures' turns: ${spent}`, standard: 0, perRound: legendary, opening: legendary });
  }
  for (const reaction of reactionAttacks) {
    sources.push({ label: `Reaction · ${reaction.name}`, ref: { kind: "trait", name: reaction.name }, economy: "reaction", calc: { damage: "not counted", times: "one reaction per round" }, note: "A reaction needs a trigger (an opportunity attack, being hit...).", detail: "A reaction needs a trigger (an opportunity attack, being hit...) and the creature gets one per round — not counted", standard: 0, perRound: 0, opening: 0 });
  }
  const sumOf = (f: "standard" | "perRound" | "opening") => sources.reduce((t, x) => t + x[f], 0);
  if (multiplier !== 1) {
    sources.push({ label: `Damage ×${Math.round(multiplier * 100) / 100}`, detail: "Your damage change for this encounter", standard: sumOf("standard") * (multiplier - 1), perRound: sumOf("perRound") * (multiplier - 1), opening: sumOf("opening") * (multiplier - 1) });
  }
  if (Math.abs(sumOf("perRound") - sustainedFull) > 0.05 || Math.abs(sumOf("opening") - openingFull) > 0.05) {
    sources.push({ label: "Manual correction", detail: "Your figure for this encounter replaces the derived one", standard: 0, perRound: sustainedFull - sumOf("perRound"), opening: openingFull - sumOf("opening") });
  }

  return {
    sources,
    standard: standard * multiplier,
    perRound: sustainedFull,
    opening: openingFull,
    schedule,
    perRoundFull: sustainedFull,
    openingFull,
    routine,
    routineLabel,
    maxHit: (hits[0]?.damage ?? 0) * multiplier,
    maxHitSource: hits[0]?.name ?? "—",
    area: areaSave ? { damage: areaSave.fullDamage * multiplier, name: areaSave.name } : null,
    damageTypes: [...types],
    gaps,
  };
}

/** The ability a creature saves with, for the opposing side's averages. */
export function creatureSaveBonus(creature: Creature, ability: keyof AbilityScores): number {
  return creature.savingThrows?.[ability] ?? Math.floor(((creature.stats[ability] ?? 10) - 10) / 2);
}
