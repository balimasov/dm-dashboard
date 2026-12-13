import { AbilityScores, AttackRoutineOverride, Creature, CreatureAttack, CreatureTrait } from "@/lib/types";
import { AttackRoutine, applyRoutineOverride, damagePerHit, routineBreakdown, routineDamage } from "./attackRoutine";
import { CombatantDamage, DamageCalc, DamageContext, DamageSource, FORECAST_ROUNDS, TurnLedger } from "./damageContext";
import { emptyTurn } from "./core/economy";
import { lairPick, lairValue, limitedValue } from "./core/plan";
import { diceAverage } from "./dice";
import { attackDamageOf, optionCalc, optionDamage, optionPerHit, saveSuccess } from "./core/options";
import { bestLegendary, legendaryBudget, legendaryCost, multiattackCount, multiattackPlan, traitSaveOption } from "./core/extractCreature";

export { multiattackCount, multiattackPlan };

/** Damage of a stat-block attack as one routine — its several rolls (a bite plus extra cold damage) are folded into one expression. */
function attackRoutine(attack: CreatureAttack, attacks: number): { routine: AttackRoutine; bonusMissing: boolean } {
  const { diceCount, dieSides, modifier } = attackDamageOf(attack);
  return {
    routine: { attacks, attackBonus: attack.attackBonus ?? 4, diceCount, dieSides, modifier, advantage: "normal" },
    bonusMissing: attack.attackBonus === undefined,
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
  /** Uses in the whole fight of an "N/day" action; undefined for an unlimited or recharging one. */
  perFight?: number;
  area: boolean;
  types: string[];
  /** One plain sentence on how `perTarget` was reached. */
  detail: string;
  /** The same in three parts: chance, damage, times. */
  calc: DamageCalc;
}

/** A save-based action's figures against the context — the option's own math, shaped for the planner. */
function saveDamage(trait: CreatureTrait, ctx: DamageContext): SaveDamage | null {
  const option = traitSaveOption(trait);
  if (!option || option.roll.kind !== "save") return null;
  const roll = option.roll;
  const solo = { ...ctx, areaTargets: 1 };
  const saved = saveSuccess(ctx, roll.ability, roll.dc);
  return {
    name: trait.name,
    fullDamage: optionPerHit(option),
    perTarget: optionDamage(option, solo),
    total: optionDamage(option, ctx),
    perRoundChance: option.cost.availability,
    unlimited: option.cost.availability === 1 && !trait.recharge,
    perFight: option.cost.usesPerFight,
    area: roll.area,
    types: option.types,
    calc: optionCalc(option, ctx),
    detail: `DC ${roll.dc} ${roll.ability.toUpperCase()}: ${Math.round((1 - saved) * 100)}% fail × ${Math.round(optionPerHit(option))} damage${roll.half ? ", half on a save" : ""}${roll.area ? `, assumed to hit ${ctx.areaTargets} ${ctx.areaTargets === 1 ? "target" : "targets"}` : ""}`,
  };
}

export interface CreatureDamageOptions {
  /** A manual correction of the main attack routine. */
  attack?: AttackRoutineOverride;
  /** How many rounds the figures average over (the encounter's target length). */
  rounds?: number;
  /** The fight is in the creature's lair: it takes a lair action each round. */
  inLair?: boolean;
  /** Multiplies every figure (an enemy's "damage ×" tweak); 1 when absent. */
  damageMultiplier?: number;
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
  // Lair actions (only when the fight is in the lair): one a round, never the same one twice in a row — see `core/plan.ts`.
  const lairOptions = options.inLair
    ? creature.traits
        .filter((t) => t.group === "lair")
        .map((t) => ({ name: t.name, damage: t.attack ? routineDamage(attackRoutine(t.attack, 1).routine, ctx.armorClass) : (saveDamage(t, ctx)?.total ?? 0) }))
        .filter((o) => o.damage > 0)
    : [];
  const lairValues = lairOptions.map((o) => o.damage);
  // A recharging or "N per day" action replaces the basic attack when it is available — see `limitedValue`.
  const limitedGain = limitedSave ? Math.max(0, limitedSave.total - standardBase) : 0;
  const limitedAt = (r: number) => (limitedSave ? limitedValue({ chance: limitedSave.perRoundChance, uses: limitedSave.perFight }, limitedGain, r) : 0);
  // Round by round: the steady figure, plus that round's lair action and limited action. The figures average the target rounds.
  const len = Math.max(1, Math.round(options.rounds ?? 4));
  const roundValue = (r: number) => standard + legendary + lairValue(lairValues, r) + limitedAt(r);
  const meanOver = (f: (r: number) => number) => Array.from({ length: len }, (_, r) => f(r)).reduce((a, b) => a + b, 0) / len;
  const perRound = meanOver(roundValue);
  const opening = roundValue(0);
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

  const sustainedFull = perRound * multiplier;
  const openingFull = opening * multiplier;
  // A creature tracks no resources, so the forecast is the same however many it has used: each round is worth what its own actions add.
  const schedule = Array.from({ length: FORECAST_ROUNDS }, (_, r) => roundValue(r) * multiplier);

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
        calc: { ...limitedSave.calc, times: limitedSave.perFight !== undefined ? `${limitedSave.perFight} per day: in the first ${Math.min(limitedSave.perFight, len)} ${Math.min(limitedSave.perFight, len) === 1 ? "round" : "rounds"} — ${limitedSave.calc.times}` : `round 1, then ${Math.round(limitedSave.perRoundChance * 100)}% of the later rounds (recharge) — ${limitedSave.calc.times}` },
        note: "Replaces the basic attack, so the row shows only the gain over it.",
        detail: `${limitedSave.detail}; replaces the basic attack — ${limitedSave.perFight !== undefined ? `${limitedSave.perFight} per day, used in the first rounds` : `round 1 uses it, later rounds ${Math.round(limitedSave.perRoundChance * 100)}% of the time`}`,
        standard: 0,
        perRound: meanOver(limitedAt),
        opening: limitedAt(0),
      });
    }
  }
  if (legendary > 0) {
    const spent = legendaryPlan.used.map((u) => `${u.name} ×${u.times}`).join(", ");
    sources.push({ label: "Legendary actions", ref: legendaryTrait ? { kind: "trait", name: legendaryTrait.name } : undefined, economy: "legendary", calc: { damage: spent, times: `${legendaryActions} legendary ${legendaryActions === 1 ? "action" : "actions"} per round, between other creatures' turns` }, detail: `${legendaryActions} legendary ${legendaryActions === 1 ? "action" : "actions"} per round, used between other creatures' turns: ${spent}`, standard: 0, perRound: legendary, opening: legendary });
  }
  if (lairOptions.length > 0) {
    const lairTrait = creature.traits.find((t) => /^lair actions?/i.test(t.name));
    sources.push({
      label: "Lair actions",
      ref: lairTrait ? { kind: "trait", name: lairTrait.name } : undefined,
      economy: "lair",
      calc: { damage: lairOptions.map((o) => `${o.name} ${Math.round(o.damage * 10) / 10}`).join(" / "), times: "one a round, on initiative count 20; never the same one two rounds in a row" },
      detail: `One lair action each round on initiative count 20: ${lairOptions.map((o) => o.name).join(", ")}`,
      standard: 0,
      perRound: meanOver((r) => lairValue(lairValues, r)),
      opening: lairValue(lairValues, 0),
    });
  }
  for (const reaction of reactionAttacks) {
    sources.push({ label: `Reaction · ${reaction.name}`, ref: { kind: "trait", name: reaction.name }, economy: "reaction", calc: { damage: "not counted", times: "one reaction per round" }, note: "A reaction needs a trigger (an opportunity attack, being hit...).", detail: "A reaction needs a trigger (an opportunity attack, being hit...) and the creature gets one per round — not counted", standard: 0, perRound: 0, opening: 0 });
  }
  // ---- Turn ledger: what the creature spends each round — one action (a Multiattack is one), its bonus action, its reaction, and its
  // legendary actions from the shared pool, spent between other creatures' turns.
  const legendaryCostOf = (name: string) => legendaryOptions.find((o) => o.name === name)?.cost ?? 1;
  const ledger: TurnLedger[] = Array.from({ length: 3 }, (_, r): TurnLedger => {
    const turn = emptyTurn();
    const usesLimited = Boolean(limitedSave) && limitedGain > 0 && (limitedSave!.perFight !== undefined ? r < limitedSave!.perFight : r === 0);
    const action = usesLimited ? limitedSave!.name : useSave && unlimitedSave ? unlimitedSave.name : routineLabel;
    if (action !== "No attack") turn.action.push(action);
    if (bonusDamage > 0) turn.bonus.push(bonusName ?? "Bonus action");
    if (reactionAttacks[0]) turn.reaction.push(`${reactionAttacks[0].name} (not counted)`);
    const lairTaken = lairPick(lairValues, r);
    if (lairTaken !== null) turn.lair.push(lairOptions[lairTaken].name);
    for (const used of legendaryPlan.used) {
      turn.legendary.push(`${used.name} ×${used.times}`);
      turn.legendarySpent += used.times * legendaryCostOf(used.name);
    }
    return turn;
  });
  const sumOf = (f: "standard" | "perRound" | "opening") => sources.reduce((t, x) => t + x[f], 0);
  if (multiplier !== 1) {
    sources.push({ label: `Damage ×${Math.round(multiplier * 100) / 100}`, detail: "Your damage change for this encounter", standard: sumOf("standard") * (multiplier - 1), perRound: sumOf("perRound") * (multiplier - 1), opening: sumOf("opening") * (multiplier - 1) });
  }

  return {
    sources,
    ledger,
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
