import { AbilityScores, CreatureAttack, CreatureTrait, KnownSpell } from "@/lib/types";
import { AttackRoutine, routineBreakdown, routineDamage } from "../attackRoutine";
import { ActionKind, DamageCalc, DamageContext } from "../damageContext";
import { diceAverage, parseDamage } from "../dice";
import { multiHit, upcastDice } from "../spellRules";

/**
 * The one vocabulary every source of damage is reduced to — a character's weapon or spell, a creature's attack or save-based action. A
 * `CombatOption` says what using it costs (`cost`), how it is rolled (`roll`), and what it deals (`damage`); `optionDamage` and
 * `optionCalc` then give the expected figure and its explanation the same way for everyone, so a Fireball and a dragon's breath are
 * the same kind of thing to the planner. Riders that only modify another option (Frenzy, Hex, Sneak Attack…) are not options: they
 * come from the rules catalog (`combatRules.ts`).
 */

export interface OptionCost {
  /** What the use takes from a turn: the action, the bonus action, the reaction, nothing (rides on something else), or legendary actions. */
  kind: ActionKind;
  /** Legendary actions spent per use (only for `legendary`). */
  legendaryCost?: number;
  /** Chance per round that a recharging ability is available; `1` = unlimited, `0` = once per fight. */
  availability: number;
  /** Uses in the whole fight of an "N/day" action (its `availability` is then 0: it does not come back by itself). */
  usesPerFight?: number;
  /** A spell that needs a slot of at least this level (0 = no slot). */
  slotLevel: number;
  /** Holds the caster's concentration. */
  concentration?: boolean;
}

export type OptionRoll =
  | { kind: "attack"; attackBonus: number; advantage: AttackRoutine["advantage"] }
  | { kind: "save"; ability: keyof AbilityScores; dc: number; /** Share of the damage taken on a successful save. */ half: number; area: boolean }
  | { kind: "auto" };

export interface CombatOption {
  id: string;
  label: string;
  /** The sheet or stat-block entry this comes from, so its own hint can be shown. */
  ref?: { kind: "weapon" | "spell" | "feature" | "trait" | "item"; name: string };
  cost: OptionCost;
  roll: OptionRoll;
  /** The damage of one hit (or one failed save, or one missile). */
  damage: { diceCount: number; dieSides: number; modifier: number };
  /** Attacks, rays or missiles made by one use. */
  times: number;
  /** For a spell: its own level, and what a higher slot adds. */
  scaling?: { baseLevel: number; extraDicePerLevel: number; extraTimesPerLevel: number };
  types: string[];
}

const UNLIMITED: Pick<OptionCost, "availability" | "slotLevel"> = { availability: 1, slotLevel: 0 };

/** Chance that a creature with `bonus` to its saving throw passes a save of difficulty `dc`. */
export function saveSuccess(ctx: DamageContext, ability: keyof AbilityScores, dc: number): number {
  return Math.min(1, Math.max(0, (21 + ctx.saveBonus(ability) - dc) / 20));
}

/** The dice and the number of hits of the option when used with a slot of `slotLevel`. */
function scaled(option: CombatOption, slotLevel: number): { diceCount: number; times: number } {
  const above = option.scaling ? Math.max(0, slotLevel - option.scaling.baseLevel) : 0;
  return {
    diceCount: option.damage.diceCount + above * (option.scaling?.extraDicePerLevel ?? 0),
    times: option.times + above * (option.scaling?.extraTimesPerLevel ?? 0),
  };
}

/** The attack roll of an `attack` option as a routine, at a given slot level. */
export function optionRoutine(option: CombatOption, slotLevel: number = option.scaling?.baseLevel ?? 0): AttackRoutine {
  const { diceCount, times } = scaled(option, slotLevel);
  const roll = option.roll.kind === "attack" ? option.roll : { attackBonus: 0, advantage: "normal" as const };
  return { attacks: times, attackBonus: roll.attackBonus, diceCount, dieSides: option.damage.dieSides, modifier: option.damage.modifier, advantage: roll.advantage };
}

/** Average damage of one hit / one failed save / one missile at a given slot level. */
export function optionPerHit(option: CombatOption, slotLevel: number = option.scaling?.baseLevel ?? 0): number {
  return diceAverage(scaled(option, slotLevel).diceCount, option.damage.dieSides) + option.damage.modifier;
}

/** Expected damage of one use against the context (every target of an area counted). */
export function optionDamage(option: CombatOption, ctx: DamageContext, slotLevel: number = option.scaling?.baseLevel ?? 0): number {
  const { times } = scaled(option, slotLevel);
  const average = optionPerHit(option, slotLevel);
  if (option.roll.kind === "attack") return routineDamage(optionRoutine(option, slotLevel), ctx.armorClass);
  if (option.roll.kind === "save") {
    const saved = saveSuccess(ctx, option.roll.ability, option.roll.dc);
    const perTarget = average * (1 - saved + option.roll.half * saved);
    return option.roll.area ? perTarget * ctx.areaTargets : perTarget;
  }
  return average * times;
}

const pct = (p: number) => `${Math.round(p * 100)}%`;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** The figure of `optionDamage`, spelled out in its three parts: chance, damage, times. */
export function optionCalc(option: CombatOption, ctx: DamageContext, slotLevel: number = option.scaling?.baseLevel ?? 0): DamageCalc {
  const { diceCount, times } = scaled(option, slotLevel);
  const average = optionPerHit(option, slotLevel);
  const { dieSides, modifier } = option.damage;
  const diceText = diceCount > 0 ? `${diceCount}d${dieSides}${modifier ? ` ${modifier > 0 ? "+" : "−"} ${r1(Math.abs(modifier))}` : ""}` : `${r1(modifier)}`;
  if (option.roll.kind === "attack") {
    const routine = optionRoutine(option, slotLevel);
    const b = routineBreakdown(routine, ctx.armorClass);
    const adv = routine.advantage === "advantage" ? ", advantage" : routine.advantage === "disadvantage" ? ", disadvantage" : "";
    return {
      chance: `${pct(b.hitChance)} to hit (${routine.attackBonus >= 0 ? "+" : ""}${routine.attackBonus} vs AC ${Math.round(ctx.armorClass)}${adv}), ${pct(b.critChance)} to crit`,
      damage: `${diceText} = ${r1(average)} per hit; a crit adds ${r1(diceAverage(diceCount, dieSides))}`,
      times: times > 1 ? `${times} attacks` : "one attack",
    };
  }
  if (option.roll.kind === "save") {
    const fail = 1 - saveSuccess(ctx, option.roll.ability, option.roll.dc);
    const half = option.roll.half > 0 ? "; half on a successful save" : "; nothing on a successful save";
    return {
      chance: `${pct(fail)} that a target fails its save (DC ${option.roll.dc} ${option.roll.ability.toUpperCase()})`,
      damage: `${diceText} = ${r1(average)}${half}`,
      times: option.roll.area ? `one use on ${Math.round(ctx.areaTargets)} ${Math.round(ctx.areaTargets) === 1 ? "target" : "targets"}` : "one use",
    };
  }
  return { damage: `${diceText} = ${r1(average)}${times > 1 ? " per missile" : ""}`, times: times > 1 ? `${times} missiles, which never miss` : "one use" };
}

// ---------------------------------------------------------------------------
// Builders: from a sheet entry or a stat-block entry to an option

/** A character's damaging spell as an option, or null when it deals no damage with dice (healing, buffs, utility). */
export function spellOption(spell: KnownSpell): CombatOption | null {
  if (!spell.effect || !spell.effectType || /heal/i.test(spell.effectType)) return null;
  const parsed = parseDamage(spell.effect);
  if (!parsed || parsed.diceCount <= 0) return null;
  const hitOrDc = parseHitOrDc(spell.hitOrDc);
  const multi = multiHit(spell.name);
  const kind: ActionKind = /bonus/i.test(spell.castingTime ?? "") ? "bonus" : /reaction/i.test(spell.castingTime ?? "") ? "reaction" : "action";
  const roll: OptionRoll = hitOrDc?.kind === "attack" ? { kind: "attack", attackBonus: hitOrDc.bonus, advantage: "normal" } : hitOrDc?.kind === "save" ? { kind: "save", ability: hitOrDc.ability, dc: hitOrDc.dc, half: spell.level >= 1 ? 0.5 : 0, area: Boolean(spell.isAreaEffect) } : { kind: "auto" };
  return {
    id: `spell:${spell.name}:${spell.level}`,
    label: spell.name,
    ref: { kind: "spell", name: spell.name },
    cost: { kind, availability: 1, slotLevel: spell.level, concentration: Boolean(spell.isConcentration) },
    roll,
    damage: { diceCount: parsed.diceCount, dieSides: parsed.dieSides, modifier: parsed.modifier },
    times: multi ? multi.base : 1,
    scaling: { baseLevel: spell.level, extraDicePerLevel: upcastDice(spell.name), extraTimesPerLevel: multi?.perLevel ?? 0 },
    types: spell.effectType ? [spell.effectType.toLowerCase()] : [],
  };
}

/** `KnownSpell.hitOrDc` is text: "+8" for a spell attack, "DC 16 DEX" for a save, absent for neither. */
export function parseHitOrDc(text: string | undefined): { kind: "attack"; bonus: number } | { kind: "save"; dc: number; ability: keyof AbilityScores } | null {
  if (!text) return null;
  const attack = text.match(/^\s*\+(\d+)/);
  if (attack) return { kind: "attack", bonus: Number(attack[1]) };
  const save = text.match(/^\s*DC\s*(\d+)\s*(STR|DEX|CON|INT|WIS|CHA)/i);
  if (save) return { kind: "save", dc: Number(save[1]), ability: save[2].toLowerCase() as keyof AbilityScores };
  return null;
}

/** Damage of a stat-block attack — its several rolls (a bite plus extra cold damage) folded into one expression. */
export function attackDamageOf(attack: CreatureAttack): { diceCount: number; dieSides: number; modifier: number } {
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
  return { diceCount, dieSides, modifier };
}

/** What a stat-block action costs, from its group and its recharge text. */
export function traitCost(trait: CreatureTrait, rechargeChance: number | null, legendaryCost: number, usesPerFight?: number): OptionCost {
  const kind: ActionKind = trait.group === "bonusAction" ? "bonus" : trait.group === "reaction" ? "reaction" : trait.group === "legendary" ? "legendary" : "action";
  return { kind, legendaryCost: kind === "legendary" ? legendaryCost : undefined, availability: trait.recharge ? (rechargeChance ?? 0) : 1, usesPerFight, slotLevel: 0 };
}

export { UNLIMITED };
