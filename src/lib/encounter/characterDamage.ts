import { AbilityScores, Attack, AttackRoutineOverride, Character, EncounterAllySetup, EncounterResourceMode, KnownSpell } from "@/lib/types";
import { AttackRoutine, applyRoutineOverride, damagePerHit, routineBreakdown, routineDamage } from "./attackRoutine";
import { ActionKind, CombatantDamage, DamageCalc, DamageContext, DamageSource, FORECAST_ROUNDS, TurnLedger } from "./damageContext";
import { diceAverage, expectedBestOfTwo, parseDamage } from "./dice";
import { EffectContext, MatchedRule, conditionHolds, findRule, formulaValue, isMeleeStrength, limitedUses, matchRules, quantityAverage, quantityText, rulesetOf } from "./combatRules";
import { multiHit, sustainedSpell, upcastDice } from "./spellRules";
import { abilityModifier } from "@/lib/characterMath";
import { LIGHT_WEAPON_MASTERY } from "@/lib/types";

const pct = (p: number) => `${Math.round(p * 100)}%`;
const r1 = (n: number) => Math.round(n * 10) / 10;
/** "3 attacks" / "1 attack". */
const countOf = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Which kind of sheet entry a catalog rule was matched against, for the row's hint. */
function refOf(rule: { appliesTo?: "feature" | "spell" | "weapon" }, name: string): DamageSource["ref"] {
  return { kind: rule.appliesTo === "spell" ? "spell" : rule.appliesTo === "weapon" ? "weapon" : "feature", name };
}

/** Hit chance of one attack of `routine` against the context's armor class. */
function breakdownHit(routine: AttackRoutine, ctx: DamageContext): number {
  return routineBreakdown(routine, ctx.armorClass).hitChance;
}

type HitOrDc = { kind: "attack"; bonus: number } | { kind: "save"; dc: number; ability: keyof AbilityScores };

/** `KnownSpell.hitOrDc` is text: "+8" for a spell attack, "DC 16 DEX" for a save, absent for neither. */
export function parseHitOrDc(text: string | undefined): HitOrDc | null {
  if (!text) return null;
  const attack = text.match(/^\s*\+(\d+)/);
  if (attack) return { kind: "attack", bonus: Number(attack[1]) };
  const save = text.match(/^\s*DC\s*(\d+)\s*(STR|DEX|CON|INT|WIS|CHA)/i);
  if (save) return { kind: "save", dc: Number(save[1]), ability: save[2].toLowerCase() as keyof AbilityScores };
  return null;
}

function pSucceed(ctx: DamageContext, ability: keyof AbilityScores, dc: number): number {
  return Math.min(1, Math.max(0, (21 + ctx.saveBonus(ability) - dc) / 20));
}

/**
 * How many attacks one turn makes, and with what: `action` attacks of the Attack action (Extra Attack, with Fighter's 11th/20th-level
 * upgrades, or a Warlock's Thirsting Blade) and `bonus` strikes of the bonus action — a Monk's Martial Arts strike, which Flurry of
 * Blows (3 strikes with Heightened Focus) turns into several while Focus Points last.
 */
export function attackSplit(c: Character, mode: EncounterResourceMode = "rested"): { action: number; bonus: number } {
  let action = 1;
  if (c.features.some((f) => /^(Extra Attack|Thirsting Blade)/i.test(f.name))) {
    action = c.className === "Fighter" ? (c.level >= 20 ? 4 : c.level >= 11 ? 3 : 2) : 2;
  }
  let bonus = c.className === "Monk" ? 1 : 0;
  for (const { rule } of matchRules(c)) {
    if (rule.status !== "modeled" || rule.effect.kind !== "bonusAttacks") continue;
    const uses = rule.effect.resource ? limitedUses(c, rule.effect.resource, mode) : null;
    if (uses === null || uses > 0) bonus = Math.max(bonus, rule.effect.total);
  }
  return { action, bonus };
}

/** All the attacks of one turn, the bonus-action strikes included. */
export function attacksPerTurn(c: Character, mode: EncounterResourceMode = "rested"): number {
  const { action, bonus } = attackSplit(c, mode);
  return action + bonus;
}

function spellDice(spell: KnownSpell): ReturnType<typeof parseDamage> {
  if (!spell.effect || !spell.effectType || /heal/i.test(spell.effectType)) return null;
  const parsed = parseDamage(spell.effect);
  return parsed && parsed.diceCount > 0 ? parsed : null;
}

/**
 * Expected damage of one cast of a leveled spell against the context — see the module notes for the save/half-damage convention.
 * `slotLevel` is the slot it is cast with: a higher slot adds dice (or missiles/rays) for the spells listed in `spellRules.ts`.
 */
function spellExpected(spell: KnownSpell, c: Character, ctx: DamageContext, slotLevel: number = spell.level): number {
  const dice = spellDice(spell);
  if (!dice) return 0;
  const above = Math.max(0, slotLevel - spell.level);
  const average = diceAverage(dice.diceCount + above * upcastDice(spell.name), dice.dieSides) + dice.modifier;
  const multi = multiHit(spell.name);
  const times = multi ? multi.base + above * multi.perLevel : 1;
  const hitOrDc = parseHitOrDc(spell.hitOrDc);
  if (hitOrDc?.kind === "attack") {
    const routine: AttackRoutine = { attacks: times, attackBonus: hitOrDc.bonus, ...dice, diceCount: dice.diceCount + above * upcastDice(spell.name), advantage: "normal" };
    return routineDamage(routine, ctx.armorClass);
  }
  if (hitOrDc?.kind === "save") {
    const saved = pSucceed(ctx, hitOrDc.ability, hitOrDc.dc);
    const onSave = spell.level >= 1 ? 0.5 : 0;
    const perTarget = average * (1 - saved + onSave * saved);
    return spell.isAreaEffect ? perTarget * ctx.areaTargets : perTarget;
  }
  return average * times;
}

/** The same figure as `spellExpected`, spelled out in its three parts: chance, damage, times. */
function spellCalc(spell: KnownSpell, ctx: DamageContext, slotLevel: number = spell.level): DamageCalc {
  const dice = spellDice(spell);
  if (!dice) return { damage: "—", times: "—" };
  const above = Math.max(0, slotLevel - spell.level);
  const count = dice.diceCount + above * upcastDice(spell.name);
  const average = diceAverage(count, dice.dieSides) + dice.modifier;
  const diceText = `${count}d${dice.dieSides}${dice.modifier ? ` ${dice.modifier > 0 ? "+" : "−"} ${Math.abs(dice.modifier)}` : ""}`;
  const multi = multiHit(spell.name);
  const times = multi ? multi.base + above * multi.perLevel : 1;
  const hitOrDc = parseHitOrDc(spell.hitOrDc);
  if (hitOrDc?.kind === "attack") {
    const hit = routineBreakdown({ attacks: 1, attackBonus: hitOrDc.bonus, ...dice, diceCount: count, advantage: "normal" }, ctx.armorClass).hitChance;
    return { chance: `${pct(hit)} to hit (spell attack +${hitOrDc.bonus} vs AC ${Math.round(ctx.armorClass)})`, damage: `${diceText} = ${r1(average)} per hit`, times: times > 1 ? `${times} attacks (rays)` : "one attack" };
  }
  if (hitOrDc?.kind === "save") {
    const fail = 1 - pSucceed(ctx, hitOrDc.ability, hitOrDc.dc);
    const half = spell.level >= 1 ? "; half on a successful save" : "";
    return { chance: `${pct(fail)} that a target fails its save (DC ${hitOrDc.dc} ${hitOrDc.ability.toUpperCase()})`, damage: `${diceText} = ${r1(average)}${half}`, times: spell.isAreaEffect ? `one cast on ${countOf(Math.round(ctx.areaTargets), "target")}` : "one cast" };
  }
  return { damage: `${diceText} = ${r1(average)}${times > 1 ? " per missile" : ""}`, times: times > 1 ? `${times} missiles, which never miss` : "one cast" };
}

function dedupe(spells: KnownSpell[]): KnownSpell[] {
  const seen = new Set<string>();
  return spells.filter((s) => {
    const key = `${s.name}:${s.level}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The weapon's rule, when its extra damage is a one-time coating rather than a bonus on every hit. */
function coatingRule(a: Attack, c: Character) {
  const rule = findRule(a.name, rulesetOf(c), "weapon");
  return rule?.status === "modeled" && rule.effect.kind === "weaponExtraOnce" ? { rule, effect: rule.effect } : undefined;
}
const isCoatingWeapon = (a: Attack, c: Character) => coatingRule(a, c) !== undefined;

function weaponRoutine(a: Attack, c: Character, mode: EncounterResourceMode): AttackRoutine | null {
  const parsed = parseDamage(a.damage);
  if (!parsed) return null;
  // A weapon whose extra damage is a one-time coating (Whisper of the Underdark) does not add it to every hit.
  const coated = isCoatingWeapon(a, c);
  const extra = coated ? null : parseDamage(a.extraDamage);
  let modifier = parsed.modifier + (extra ? diceAverage(extra.diceCount, extra.dieSides) + extra.modifier : 0);
  if (a.attackType === "melee") modifier += rageBonus(c, mode);
  return {
    attacks: attacksPerTurn(c, mode),
    attackBonus: a.attackBonus,
    diceCount: parsed.diceCount,
    dieSides: parsed.dieSides,
    modifier,
    advantage: "normal",
  };
}

/** Rage's flat bonus to melee damage by Barbarian level, while Rage uses remain. Applied in `weaponRoutine` for melee attacks. */
function rageBonus(c: Character, mode: EncounterResourceMode): number {
  if (c.className !== "Barbarian" || !c.features.some((f) => f.name === "Rage")) return 0;
  const uses = limitedUses(c, /^Rage/i, mode);
  if (uses !== null && uses <= 0) return 0;
  return c.level >= 16 ? 4 : c.level >= 9 ? 3 : 2;
}

function sneakAttackAverage(c: Character): number {
  if (c.className !== "Rogue" || !c.features.some((f) => f.name === "Sneak Attack")) return 0;
  return diceAverage(Math.ceil(c.level / 2), 6);
}

/** Sneak Attack needs a finesse or ranged *weapon* attack — a spell attack (Fire Bolt) never qualifies. */
function sneakEligible(attack: Attack | undefined): boolean {
  if (!attack) return false;
  return attack.attackType === "ranged" || attack.properties.some((p) => p.toLowerCase() === "finesse");
}

/** Expected Sneak Attack damage of a turn: its dice once, when at least one of the attacks hits. */
function sneakExpected(c: Character, attack: Attack | undefined, hitChance: number, attacks: number): number {
  if (!sneakEligible(attack)) return 0;
  return sneakAttackAverage(c) * (1 - (1 - hitChance) ** attacks);
}

function eldritchBeams(level: number): number {
  return 1 + (level >= 5 ? 1 : 0) + (level >= 11 ? 1 : 0) + (level >= 17 ? 1 : 0);
}

interface CandidateRoutine {
  label: string;
  /** The weapon the routine was built from (undefined for a cantrip). */
  attack?: Attack;
  /** Expected damage per round, Sneak Attack included — what the candidates are ranked by. */
  expected: number;
  /** The same without Sneak Attack (shown as its own row). */
  base: number;
  /** For a saving-throw cantrip (no attack roll): the chance the target fails its save. */
  hitChance?: number;
  routine: AttackRoutine | null;
  /** Two-weapon fighting: one more attack with a different Light weapon (see `lightOffhand`). */
  offhand?: { attack: Attack; routine: AttackRoutine; damage: number; economy: "bonus" | "action"; style: boolean };
}

const hasProp = (a: Attack, name: string) => a.properties.some((p) => p.toLowerCase() === name.toLowerCase());
/** Light by its own tag, or by the base weapon it is built on (a sheet synced before the parser filled that in lists a Sun Blade as just "Finesse"). */
const isLight = (a: Attack) => hasProp(a, "Light") || (a.weaponType !== undefined && a.weaponType in LIGHT_WEAPON_MASTERY);

/**
 * The extra attack of the Light property: after attacking with a Light weapon, one attack with a *different* Light weapon — as a bonus
 * action, or as part of the Attack action when the weapon making that extra attack has the Nick mastery. It adds no ability modifier to damage unless
 * the Two-Weapon Fighting style says so. D&D Beyond's damage already includes the modifier, so it is taken back out here.
 */
function lightOffhand(main: Attack, c: Character, ctx: DamageContext, mode: EncounterResourceMode, nickOnly = false): CandidateRoutine["offhand"] {
  if (main.attackType !== "melee" || !isLight(main)) return undefined;
  const style = c.features.some((f) => /^Two-Weapon Fighting/i.test(f.name));
  let best: CandidateRoutine["offhand"];
  for (const other of c.attacks) {
    if (other.id === main.id || other.attackType !== "melee" || !isLight(other) || /^Unarmed Strike$/i.test(other.name)) continue;
    if (nickOnly && other.mastery !== "Nick") continue;
    const base = weaponRoutine(other, c, mode);
    if (!base) continue;
    const mod = abilityModifier(hasProp(other, "Finesse") ? Math.max(c.stats.str, c.stats.dex) : c.stats.str);
    const routine: AttackRoutine = { ...base, attacks: 1, modifier: style ? base.modifier : base.modifier - Math.max(0, mod) };
    const damage = routineDamage(routine, ctx.armorClass);
    if (!best || damage > best.damage) best = { attack: other, routine, damage, economy: other.mastery === "Nick" ? "action" : "bonus", style };
  }
  return best;
}

function candidateRoutines(c: Character, ctx: DamageContext, mode: EncounterResourceMode): CandidateRoutine[] {
  const out: CandidateRoutine[] = [];
  const hasWeaponAttack = c.attacks.filter((a) => !/^Unarmed Strike$/i.test(a.name));
  const weapons = hasWeaponAttack.length > 0 ? hasWeaponAttack : c.attacks;
  for (const attack of weapons) {
    const routine = weaponRoutine(attack, c, mode);
    if (routine) {
      const base = routineDamage(routine, ctx.armorClass);
      const sneak = sneakExpected(c, attack, routineBreakdown(routine, ctx.armorClass).hitChance, routine.attacks);
      out.push({ label: attack.name, attack, expected: base + sneak, base, routine });
      // A Monk's bonus action already goes on Martial Arts strikes; everyone else can fight with two Light weapons.
      // The strongest off-hand weapon, and the strongest one with Nick (it frees the bonus action): both are tried, the better total wins.
      const offhands = c.className === "Monk" ? [] : [lightOffhand(attack, c, ctx, mode), lightOffhand(attack, c, ctx, mode, true)];
      const seenOff = new Set<string>();
      for (const offhand of offhands) {
        if (!offhand || seenOff.has(offhand.attack.id)) continue;
        seenOff.add(offhand.attack.id);
        const b = routineBreakdown(routine, ctx.armorClass);
        const sneakBoth = sneakExpected(c, attack, b.hitChance, routine.attacks + 1);
        out.push({ label: attack.name, attack, expected: base + offhand.damage + sneakBoth, base, routine, offhand });
      }
    }
  }
  const agonizing = c.features.some((f) => /^Agonizing Blast/i.test(f.name));
  for (const spell of dedupe(c.knownSpells).filter((s) => s.level === 0)) {
    const dice = spellDice(spell);
    const hitOrDc = parseHitOrDc(spell.hitOrDc);
    if (!dice || !hitOrDc) continue;
    if (hitOrDc.kind === "attack") {
      const beams = spell.name === "Eldritch Blast" ? eldritchBeams(c.level) : 1;
      const modifier = dice.modifier + (spell.name === "Eldritch Blast" && agonizing && c.spellcasting ? c.spellcasting.modifier : 0);
      const routine: AttackRoutine = { attacks: beams, attackBonus: hitOrDc.bonus, ...dice, modifier, advantage: "normal" };
      const base = routineDamage(routine, ctx.armorClass);
      out.push({ label: spell.name, expected: base, base, routine });
    } else {
      const average = diceAverage(dice.diceCount, dice.dieSides) + dice.modifier;
      const fail = 1 - pSucceed(ctx, hitOrDc.ability, hitOrDc.dc);
      out.push({ label: spell.name, expected: average * fail, base: average * fail, hitChance: fail, routine: null });
    }
  }
  return out;
}

/** Slot levels available this fight, one entry per slot. */
function slotPool(c: Character, mode: EncounterResourceMode): number[] {
  const pool: number[] = [];
  for (const slot of c.spellSlots) {
    const count = mode === "rested" ? slot.max : slot.current;
    for (let i = 0; i < count; i++) pool.push(slot.level);
  }
  return pool;
}

interface Pick {
  round: number;
  label: string;
  gain: number;
  /** What this use costs: an action spell replaces the attacks, a bonus-action spell or a Smite adds to them, a reaction spell comes on top. */
  economy?: ActionKind;
  detail?: string;
  calc?: DamageCalc;
  note?: string;
  ref?: DamageSource["ref"];
  hint?: string;
  from?: string;
}

interface ExtraSchedule {
  /** Extra damage over `standard` in each round, index 0 = round 1. */
  perRound: number[];
  /** What produced each round's extra damage (a spell slot, Action Surge...) — feeds the "where the numbers come from" table. */
  picks: Pick[];
}

/** Damage that comes from a limited pool (Arcane Jolt, Hurl Through Hell) — spent on the first rounds, one use per round. */
interface LimitedRider {
  label: string;
  /** What using it costs — most ride on a hit for free; a poison coating takes the bonus action. */
  economy: ActionKind;
  gain: number;
  uses: number;
  detail: string;
  calc: DamageCalc;
  note?: string;
  ref?: DamageSource["ref"];
  hint: string;
  from: string;
}

/** The turn's bonus-action budget: who has already taken it, so a second bonus action is never booked in the same round. */
interface BonusBudget {
  /** A Monk's Martial Arts / Flurry strikes spend the bonus action every round. */
  everyRound: boolean;
  /** A concentration spell (Hex, Hunter's Mark) is cast with the bonus action in round 1. */
  castInRoundOne: boolean;
}

const castingIs = (spell: KnownSpell, pattern: RegExp) => pattern.test(spell.castingTime ?? "");

/**
 * Spends limited resources round by round, best use first, and books each use
 * against the turn it takes: an action spell (or a Witch Bolt repeat) replaces
 * the attacks, a bonus-action spell or a 2024 Divine Smite (a bonus-action
 * spell) adds to them — but only in a round whose bonus action is still free —
 * and a reaction spell (Hellish Rebuke) comes on top with a slot of its own.
 * A Witch Bolt or Insect Plague style concentration spell can be cast once and
 * keep paying in later rounds, and Action Surge adds a second attack action in
 * round 1. A spell is cast at the highest slot that is left (its dice grow by
 * the rules in `spellRules.ts`).
 */
function scheduleExtras(c: Character, ctx: DamageContext, mode: EncounterResourceMode, rounds: number, standard: number, repeatable: number, hitChance: number, critChance: number, attacks: number, limited: LimitedRider[], reserveSlot: boolean, concentrating: boolean, bonus: BonusBudget): ExtraSchedule {
  const allSlots = slotPool(c, mode).sort((a, b) => b - a);
  // A concentration rider (Hex, Hunter's Mark) costs the smallest slot, unless it is free.
  if (reserveSlot && allSlots.length > 0) allSlots.pop();
  const ruleset = rulesetOf(c);
  const damaging = dedupe(c.knownSpells).filter((s) => s.level >= 1 && spellDice(s) && (s.name === "Magic Missile" || parseHitOrDc(s.hitOrDc)));
  const catalogued = (s: KnownSpell) => findRule(s.name, ruleset, "spell") !== undefined;
  // Spells with a rule of their own (Hex, the smites…) are riders or "not counted"; the rest are sorted by what they cost.
  const actionSpells = damaging.filter((s) => !catalogued(s) && !castingIs(s, /bonus|reaction/i) && s.name !== "Divine Smite");
  const bonusSpells = damaging.filter((s) => !catalogued(s) && castingIs(s, /bonus/i) && s.name !== "Divine Smite");
  const reactionSpells = damaging.filter((s) => !catalogued(s) && castingIs(s, /reaction/i));
  const smite = c.knownSpells.find((s) => s.name === "Divine Smite");
  // 2024: Divine Smite is a bonus-action spell; 2014 (no casting time on the sheet): it is free on a hit.
  const smiteCostsBonus = smite ? castingIs(smite, /bonus/i) : false;
  // A smite is added to a hit, and its dice are doubled on a crit.
  const pHitOnce = 1 - (1 - hitChance) ** attacks + (1 - (1 - critChance) ** attacks);
  // The Paladin's free Divine Smite (once per Long Rest, no slot) is a "level 0" token only a smite can use.
  if (smite) for (let i = 0; i < (limitedUses(c, /^Divine Smite/i, mode) ?? 0); i++) allSlots.push(0);
  // Quickened Spell (2 sorcery points): a spell with a casting time of an action is cast with the bonus action, leaving the action for a cantrip or weapon.
  const quickenedCasts = c.features.some((f) => /^(Metamagic: )?Quickened Spell/i.test(f.name)) ? Math.floor((limitedUses(c, /Sorcery Points/i, mode) ?? 0) / 2) : 0;
  const smiteCalc = (level: number): DamageCalc => ({
    chance: `${pct(1 - (1 - hitChance) ** attacks)} that at least one of ${countOf(attacks, "attack")} hits; a crit (${pct(1 - (1 - critChance) ** attacks)}) doubles the dice`,
    damage: `${Math.min(5, 1 + Math.max(1, level))}d8 = ${r1(diceAverage(Math.min(5, 1 + Math.max(1, level)), 8))}`,
    times: "once per turn, one spell slot (or the free cast)",
  });
  const bonusFree = (r: number) => !bonus.everyRound && !(r === 0 && bonus.castInRoundOne);

  /** Greedy plan for the given slots: each round, the single best use — an action spell, a Smite or a bonus-action spell. */
  const greedy = (pool: number[], blocked: Set<number>, skip: (s: KnownSpell) => boolean) => {
    const extra: number[] = Array.from({ length: rounds }, () => 0);
    const picks: Pick[] = [];
    const remaining = [...pool];
    let quickened = quickenedCasts;
    for (let r = 0; r < rounds && remaining.length > 0; r++) {
      if (blocked.has(r)) continue;
      let best = { gain: 0, index: -1, label: "", economy: "action" as ActionKind, quick: false, spell: undefined as KnownSpell | undefined, level: 0 };
      // `remaining` runs from the highest slot to the lowest, and a tie goes to the lower one: a smite maxes out at 5d8, so a 5th-level slot is not wasted on it.
      remaining.forEach((level, index) => {
        let gain = 0;
        let label = "";
        let economy: ActionKind = "action";
        let quick = false;
        let chosen: KnownSpell | undefined;
        for (const spell of actionSpells) {
          if (spell.level > level || skip(spell)) continue;
          const g = spellExpected(spell, c, ctx, level) - standard;
          if (g > gain) {
            gain = g;
            label = spell.name;
            chosen = spell;
            economy = "action";
            quick = false;
          }
          // Quickened: the same spell with the bonus action instead, on top of the basic action (which then can only be a cantrip or a weapon attack).
          if (quickened > 0 && bonusFree(r)) {
            const q = spellExpected(spell, c, ctx, level);
            if (q > gain) {
              gain = q;
              label = spell.name;
              chosen = spell;
            chosen = spell;
              economy = "bonus";
              quick = true;
            }
          }
        }
        if (bonusFree(r)) {
          for (const spell of bonusSpells) {
            if (spell.level > level || skip(spell)) continue;
            const g = spellExpected(spell, c, ctx, level);
            if (g > gain) {
              gain = g;
              label = spell.name;
              chosen = spell;
            chosen = spell;
              economy = "bonus";
              quick = false;
            }
          }
        }
        if (smite && (!smiteCostsBonus || bonusFree(r))) {
          const g = diceAverage(Math.min(5, 1 + Math.max(1, level)), 8) * pHitOnce;
          if (g > gain) {
            gain = g;
            label = "Divine Smite";
            chosen = smite;
            economy = smiteCostsBonus ? "bonus" : "free";
            quick = false;
          }
        }
        if (gain > 1e-9 && gain >= best.gain - 1e-9) {
          const where = level === 0 ? "free cast, no slot" : `level ${level} slot`;
          best = { gain, index, label: `${label}${quick ? " (quickened, " : " ("}${where})`, economy, quick, spell: chosen, level };
        }
      });
      // Nothing helps this round (its bonus action is spent, say) — a later round may still use a slot.
      if (best.index < 0) continue;
      extra[r] = best.gain;
      const isSmite = best.spell?.name === "Divine Smite";
      picks.push({
        round: r,
        label: best.label,
        gain: best.gain,
        economy: best.economy,
        ref: best.spell ? { kind: "spell", name: best.spell.name } : undefined,
        calc: best.spell ? (isSmite ? smiteCalc(best.level) : spellCalc(best.spell, ctx, best.level)) : undefined,
        note: best.quick ? "Cast with the bonus action; the action itself goes to a cantrip or weapon attack, so the turn's only other spell is a cantrip." : best.economy === "action" ? "Replaces the basic attack, so the row shows only the gain over it." : best.economy === "bonus" ? "Added on top of the basic attack." : undefined,
        detail: best.quick ? "Quickened Spell (2 sorcery points): cast with the bonus action; the action itself goes to a cantrip or weapon attack — the turn's only other spell may be a cantrip" : undefined,
      });
      if (best.quick) quickened -= 1;
      remaining.splice(best.index, 1);
    }
    return { extra, picks, remaining };
  };
  const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  let { extra, picks, remaining } = greedy(allSlots, new Set(), () => false);
  let blocked = new Set<number>();

  // A concentration spell that keeps dealing damage: cast it once, then collect from it in the following rounds.
  let bestPlan: { total: number; extra: number[]; picks: Pick[]; blocked: Set<number>; remaining: number[] } | null = null;
  for (const spell of actionSpells) {
    const kind = sustainedSpell(spell.name);
    // Hex / Hunter's Mark already hold the character's concentration.
    if (!kind || concentrating) continue;
    for (const level of new Set(allSlots)) {
      if (level < spell.level) continue;
      const cast = spellExpected(spell, c, ctx, level);
      let repeat = cast;
      if (kind.mode === "repeat" && kind.repeatDicePerSlotLevel) repeat = diceAverage(kind.repeatDicePerSlotLevel * level, kind.repeatSides ?? 6);
      const gains = Array.from({ length: rounds }, (_, r) => (r === 0 ? cast - standard : kind.mode === "zone" ? cast : Math.max(0, repeat - standard)));
      const planBlocked = new Set<number>([0]);
      if (kind.mode === "repeat") gains.forEach((g, r) => r > 0 && g > 0 && planBlocked.add(r));
      const rest = [...allSlots];
      rest.splice(rest.indexOf(level), 1);
      const others = greedy(rest, planBlocked, (s) => !!sustainedSpell(s.name));
      const sum = total(gains) + total(others.extra);
      if (sum > total(extra) + 1e-9 && (!bestPlan || sum > bestPlan.total)) {
        const label = `${spell.name} (level ${level} slot)`;
        const detail =
          kind.mode === "zone"
            ? `Cast in round 1 with the action (replaces the attacks), then deals about ${Math.round(cast * 10) / 10} every round to the enemies in its area while you concentrate — that costs nothing more`
            : `Cast in round 1 with the action (replaces the attacks), then each later round your action deals about ${Math.round(repeat * 10) / 10} again with no slot, when that beats the basic attacks`;
        const tick: ActionKind = kind.mode === "zone" ? "free" : "action";
        const planPicks: Pick[] = gains.flatMap((gain, round) =>
          round === 0 || gain > 0
            ? [
                {
                  round,
                  label,
                  gain,
                  economy: round === 0 ? ("action" as ActionKind) : tick,
                  ref: { kind: "spell" as const, name: spell.name },
                  calc: { ...spellCalc(spell, ctx, level), times: kind.mode === "zone" ? "cast once with the action, then hits everyone in the area every round while you concentrate" : "cast once; later each round your action repeats it, when that beats the basic attacks" },
                  note: kind.mode === "zone" ? "Replaces the basic attack in round 1; the later rounds cost nothing more." : "Replaces the basic attack in the rounds it is used.",
                  detail,
                },
              ]
            : []
        );
        const merged = new Array<number>(rounds).fill(0).map((_, r) => gains[r] + others.extra[r]);
        bestPlan = { total: sum, extra: merged, picks: [...planPicks, ...others.picks], blocked: planBlocked, remaining: others.remaining };
      }
    }
  }
  if (bestPlan) {
    extra = bestPlan.extra;
    picks = bestPlan.picks;
    blocked = bestPlan.blocked;
    remaining = bestPlan.remaining;
  }

  // A reaction spell (Hellish Rebuke) is cast on an enemy's turn: it comes on top, once a round, with a slot of its own.
  if (reactionSpells.length > 0) {
    const pool = [...remaining].sort((a, b) => b - a);
    for (let r = 0; r < rounds && pool.length > 0; r++) {
      let best = { gain: 0, index: -1, label: "", spell: undefined as KnownSpell | undefined, level: 0 };
      pool.forEach((level, index) => {
        for (const spell of reactionSpells) {
          if (spell.level > level) continue;
          const g = spellExpected(spell, c, ctx, level);
          if (g > best.gain + 1e-9) best = { gain: g, index, label: `${spell.name} (level ${level} slot)`, spell, level };
        }
      });
      if (best.index < 0) break;
      extra[r] += best.gain;
      picks.push({ round: r, label: best.label, gain: best.gain, economy: "reaction", ref: best.spell ? { kind: "spell", name: best.spell.name } : undefined, calc: best.spell ? { ...spellCalc(best.spell, ctx, best.level), times: "once per round, as a reaction on an enemy's turn" } : undefined, note: "Comes on top of everything else: the reaction is separate from the action and the bonus action." });
      pool.splice(best.index, 1);
    }
  }

  // Limited-use damage riders fall in the first rounds in which the character actually attacks; they ride on a hit, so they are free.
  for (const rider of limited) {
    let left = rider.uses;
    for (let r = 0; r < rounds && left > 0; r++) {
      if (blocked.has(r)) continue;
      // A rider that costs the bonus action needs a round where it is still free: not the round of a Hex cast or a Smite.
      if (rider.economy === "bonus" && (!bonusFree(r) || picks.some((p) => p.round === r && p.economy === "bonus"))) continue;
      extra[r] += rider.gain;
      picks.push({ round: r, label: rider.label, gain: rider.gain, economy: rider.economy, detail: rider.detail, calc: rider.calc, note: rider.note, ref: rider.ref, hint: rider.hint, from: rider.from });
      left -= 1;
    }
  }

  if (c.features.some((f) => /^Action Surge/i.test(f.name))) {
    const uses = limitedUses(c, /^Action Surge/i, mode) ?? 1;
    if (uses > 0) {
      // A second Attack action repeats the attacks, not the once-per-turn riders. It costs no action of its own: it *is* an extra one.
      extra[0] += repeatable;
      picks.push({ round: 0, label: "Action Surge", gain: repeatable, economy: "action", ref: { kind: "feature", name: "Action Surge" }, calc: { chance: `${pct(hitChance)} to hit, as in the Attack action`, damage: `the same attacks again, without the once-per-turn riders (expected ${r1(repeatable)})`, times: "once, in round 1" }, note: "Action Surge grants an extra action, so it does not use the turn's own.", detail: "A second Attack action in round 1 (Action Surge grants an extra action, so it does not use the turn's own)" });
    }
  }
  return { perRound: extra, picks };
}

/** Damage in each of the next `FORECAST_ROUNDS` rounds: the standard routine plus that round's best resource spend. */
function schedule(c: Character, ctx: DamageContext, mode: EncounterResourceMode, standard: number, repeatable: number, hitChance: number, critChance: number, attacks: number, limited: LimitedRider[], reserveSlot: boolean, concentrating: boolean, bonus: BonusBudget): { values: number[]; picks: ExtraSchedule["picks"] } {
  const { perRound, picks } = scheduleExtras(c, ctx, mode, FORECAST_ROUNDS, standard, repeatable, hitChance, critChance, attacks, limited, reserveSlot, concentrating, bonus);
  return { values: perRound.map((extra) => standard + extra), picks };
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
}

/** Share of a character's tracked limited resources still available, 0–100 (100 when nothing is tracked). */
export function resourcePercent(c: Character): number {
  let current = 0;
  let max = 0;
  for (const slot of c.spellSlots) {
    current += slot.current;
    max += slot.max;
  }
  for (const resource of c.resources) {
    if (resource.max > 0 && resource.recovery !== "manual") {
      current += Math.min(resource.current, resource.max);
      max += resource.max;
    }
  }
  return max > 0 ? Math.round((current / max) * 100) : 100;
}

/** Average of one weapon die when a face below `min` counts as `min` ("floor"), or a face of `min` or less is rolled again once ("reroll"). */
function dieAverageLifted(sides: number, mode: "floor" | "reroll", min: number): number {
  const plain = (sides + 1) / 2;
  let total = 0;
  for (let face = 1; face <= sides; face++) {
    if (mode === "floor") total += Math.max(face, min);
    else total += face <= min ? plain : face;
  }
  return total / sides;
}

/**
 * Damage figures for a character, built only from the parsed sheet
 * (`attacks`, `knownSpells`, `features`, `resources`, `spellSlots`) — nothing
 * is read from the raw D&D Beyond response. `setup` carries the DM's manual
 * corrections for this encounter.
 */
export function characterDamage(c: Character, ctx: DamageContext, mode: EncounterResourceMode, rounds: number, setup?: EncounterAllySetup): CombatantDamage {
  const len = Math.max(1, Math.round(rounds));
  const gaps: string[] = [];

  const candidates = candidateRoutines(c, ctx, mode);
  candidates.sort((a, b) => b.expected - a.expected);
  if (candidates.length === 0) gaps.push("No weapon attack or damaging cantrip found");
  if (c.knownSpells.length > 0 && c.knownSpells.every((s) => s.effect === undefined && s.hitOrDc === undefined)) {
    gaps.push("Spell damage data missing — re-sync the character to count spells");
  }

  // Features and spells the catalog describes (Reckless Attack's advantage, Frenzy, Radiant Strikes, Hex...) — see `combatRuleCatalog.ts`.
  const rules = matchRules(c);

  /** Everything one choice of basic routine leads to: advantage, riders, Sneak Attack — so candidates can be compared on their real total. */
  const analyze = (best: CandidateRoutine | undefined, override: AttackRoutineOverride | undefined) => {
    let routine = best?.routine ?? null;
    let attackDamage = best?.base ?? 0;
    const baseCtx: EffectContext = { character: c, mode, attack: best?.attack ?? null, isAttackRoll: routine !== null, rageBonus: rageBonus(c, mode), reckless: false };

    // Advantage first: it changes the hit chance every rider below is forecast with.
    let reckless = false;
    const advantageFrom: string[] = [];
    for (const { rule, feature } of rules) {
      if (rule.status !== "modeled" || rule.effect.kind !== "advantage" || !routine) continue;
      const { on, when } = rule.effect;
      const applies = on === "melee-str" ? isMeleeStrength(best?.attack ?? null, c) : on === "spell-attack" ? !best?.attack : true;
      if (!applies || !conditionHolds(when, baseCtx)) continue;
      advantageFrom.push(feature.name);
      if (rule.match === "Reckless Attack") reckless = true;
    }
    if (routine && advantageFrom.length > 0) {
      routine = { ...routine, advantage: routine.advantage === "disadvantage" ? "normal" : "advantage" };
      attackDamage = routineDamage(routine, ctx.armorClass);
    }

    if (routine && override) {
      routine = applyRoutineOverride(routine, override);
      attackDamage = routineDamage(routine, ctx.armorClass);
    }

    const breakdown = routine ? routineBreakdown(routine, ctx.armorClass) : null;
    // How many of the routine's attacks are bonus-action strikes (a Monk's) — they use up the turn's one bonus action every round.
    const split = attackSplit(c, mode);
    const bonusStrikes = best?.attack && routine && routine.attacks === split.action + split.bonus ? split.bonus : 0;
    const dropped: string[] = [];
    // The Light-weapon off-hand attack: it rolls with the same advantage, and takes the bonus action unless the main weapon has Nick.
    const offRoutine: AttackRoutine | null = best?.offhand && routine ? { ...best.offhand.routine, advantage: routine.advantage } : null;
    const offDamage = offRoutine ? routineDamage(offRoutine, ctx.armorClass) : 0;
    const offBonus = offRoutine !== null && best?.offhand?.economy === "bonus";
    const bonusBlocked = bonusStrikes > 0 || offBonus;
    const bonusUser = bonusStrikes > 0 ? `${best?.label} strikes` : `the off-hand ${best?.offhand?.attack.name} attack`;
    // What the riders are forecast from: an attack roll's hit and crit chances, or a saving-throw cantrip's chance to fail.
    const core = routine && breakdown ? { attacks: routine.attacks + (offRoutine ? 1 : 0), hit: breakdown.hitChance, crit: breakdown.critChance } : best && !routine ? { attacks: 1, hit: best.hitChance ?? 0.6, crit: 0 } : null;
    const effectCtx: EffectContext = { ...baseCtx, reckless: reckless && routine?.advantage === "advantage" };

    // Riders from the catalog: what each feature adds, forecast from hit and crit chances alone.
    const riders: DamageSource[] = [];
    const limited: LimitedRider[] = [];
    const concentrationRiders: Array<{ source: DamageSource; free: boolean }> = [];
    let forgoAdvantage: { match: MatchedRule; value: number; detail: string; calc: DamageCalc } | null = null;
    if (core) {
      const pHit = 1 - (1 - core.hit) ** core.attacks;
      const pCrit = 1 - (1 - core.crit) ** core.attacks;
      const hitWord = routine ? "to hit" : "that the target fails its save";
      const slotsLeft = slotPool(c, mode).length > 0;
      for (const matched of rules) {
        const { feature, rule } = matched;
        if (rule.status !== "modeled") continue;
        const effect = rule.effect;
        let value = 0;
        let detail = "";
        let calc: DamageCalc | undefined;
        const anyHit = `${pct(pHit)} ${core.attacks === 1 ? hitWord : `that at least one of ${core.attacks} attacks ${routine ? "hits" : "makes the target fail"}`}`;
        if (effect.kind === "damageOncePerTurn" && conditionHolds(effect.when, effectCtx)) {
          value = quantityAverage(effect.amount, effectCtx) * pHit;
          detail = `${quantityText(effect.amount, effectCtx)} once per turn × ${pct(pHit)} that an attack hits`;
          calc = { chance: anyHit, damage: `${quantityText(effect.amount, effectCtx)} = ${r1(quantityAverage(effect.amount, effectCtx))}`, times: "once per turn" };
        } else if (effect.kind === "damagePerHit" && conditionHolds(effect.when, effectCtx)) {
          value = quantityAverage(effect.amount, effectCtx) * core.attacks * core.hit;
          detail = `${quantityText(effect.amount, effectCtx)} on every hit × ${core.attacks} ${core.attacks === 1 ? "attack" : "attacks"} × ${pct(core.hit)} ${hitWord}`;
          calc = { chance: `${pct(core.hit)} ${hitWord}`, damage: `${quantityText(effect.amount, effectCtx)} = ${r1(quantityAverage(effect.amount, effectCtx))} per hit`, times: `on every hit — ${countOf(core.attacks, "attack")}` };
        } else if (effect.kind === "rerollWeaponDice" && best?.attack && routine && routine.diceCount > 0) {
          const gain = expectedBestOfTwo(routine.diceCount, routine.dieSides) - diceAverage(routine.diceCount, routine.dieSides);
          value = gain * pHit;
          detail = `the better of two ${routine.diceCount}d${routine.dieSides} rolls (+${r1(gain)}) once per turn × ${pct(pHit)} that an attack hits`;
          calc = { chance: anyHit, damage: `+${r1(gain)} (the better of two ${routine.diceCount}d${routine.dieSides} rolls averages ${r1(expectedBestOfTwo(routine.diceCount, routine.dieSides))}, one roll ${r1(diceAverage(routine.diceCount, routine.dieSides))})`, times: "once per turn" };
        } else if (effect.kind === "bonusAttackOnCrit" && routine && best?.attack && conditionHolds(effect.when, effectCtx)) {
          value = pCrit * routineDamage({ ...routine, attacks: 1 }, ctx.armorClass);
          detail = `a bonus attack when one of ${routine.attacks} attacks crits (${pct(pCrit)}); a kill would also trigger it, but kills are not forecast`;
          calc = { chance: `${pct(pCrit)} that ${routine.attacks === 1 ? "the attack" : `one of ${routine.attacks} attacks`} is a critical hit, then ${pct(breakdownHit(routine, ctx))} that the bonus attack hits`, damage: `${r1(damagePerHit(routine))} per hit (one more attack)`, times: "once per crit, with the bonus action" };
        } else if ((effect.kind === "weaponDieFloor" || effect.kind === "weaponDieRerollLow") && routine && best?.attack && routine.diceCount > 0 && conditionHolds(effect.when, effectCtx)) {
          const lifted = effect.kind === "weaponDieFloor" ? dieAverageLifted(routine.dieSides, "floor", effect.min) : dieAverageLifted(routine.dieSides, "reroll", effect.upTo);
          const perDie = lifted - (routine.dieSides + 1) / 2;
          value = perDie * routine.diceCount * routine.attacks * core.hit;
          detail = `+${r1(perDie)} on each of ${routine.diceCount} d${routine.dieSides} × ${routine.attacks} attacks × ${pct(core.hit)} to hit`;
          calc = { chance: `${pct(core.hit)} to hit`, damage: `+${r1(perDie)} per die × ${countOf(routine.diceCount, "die")} (d${routine.dieSides}) = ${r1(perDie * routine.diceCount)} per hit`, times: `on every hit — ${countOf(routine.attacks, "attack")}` };
        } else if (effect.kind === "forgoAdvantage" && routine && best?.attack && routine.advantage === "advantage" && effectCtx.reckless) {
          // One attack gives up its advantage for the extra dice: worth it only when that beats what the lost advantage was worth.
          const plainRoutine: AttackRoutine = { ...routine, advantage: "normal", attacks: 1 };
          const plain = routineBreakdown(plainRoutine, ctx.armorClass);
          const withAdv = routineBreakdown({ ...plainRoutine, advantage: "advantage" }, ctx.armorClass);
          const lost = routineDamage({ ...plainRoutine, advantage: "advantage" }, ctx.armorClass) - routineDamage(plainRoutine, ctx.armorClass);
          const gain = quantityAverage(effect.amount, effectCtx) * plain.hitChance;
          if (gain - lost > 0) {
            forgoAdvantage = { match: matched, value: gain - lost, calc: { chance: `${pct(plain.hitChance)} to hit without advantage (${pct(withAdv.hitChance)} with it)`, damage: `${quantityText(effect.amount, effectCtx)} = ${r1(quantityAverage(effect.amount, effectCtx))} extra, minus ${r1(lost)} that the attack loses without advantage`, times: "one attack per turn" }, detail: `${quantityText(effect.amount, effectCtx)} × ${pct(plain.hitChance)} to hit without advantage (${r1(gain)}), minus ${r1(lost)} lost by not having advantage on that one attack (${pct(withAdv.hitChance)} → ${pct(plain.hitChance)})` };
          }
          continue;
        } else if (effect.kind === "limitedDamage" && core && conditionHolds(effect.when, effectCtx)) {
          let chance = pHit;
          let savePart = "";
          let failChance = 1;
          if (effect.save) {
            const fail = 1 - Math.min(1, Math.max(0, (21 + ctx.saveBonus(effect.save.ability) - formulaValue(effect.save.dc, effectCtx)) / 20));
            chance *= fail;
            failChance = fail;
            savePart = ` × ${pct(fail)} that it fails its save`;
          }
          const uses = limitedUses(c, effect.uses, mode) ?? effect.defaultUses;
          const gain = quantityAverage(effect.amount, effectCtx) * chance;
          if (gain > 0 && uses > 0) {
            limited.push({ label: feature.name, economy: "free", ref: refOf(rule, feature.name), calc: { chance: `${anyHit}${effect.save ? `, then ${pct(failChance)} that the target fails its save` : ""}`, damage: `${quantityText(effect.amount, effectCtx)} = ${r1(quantityAverage(effect.amount, effectCtx))}`, times: `${countOf(uses, "use")} — one per round from round 1` }, gain, uses, from: feature.source, hint: rule.hint, detail: `${quantityText(effect.amount, effectCtx)} on a hit × ${pct(pHit)} that an attack hits${savePart}; ${uses} ${uses === 1 ? "use" : "uses"}, one per round from round 1` });
          }
          continue;
        }
        if (value <= 0) continue;
        const economy = rule.economy ?? "free";
        // The bonus action is spent: a second bonus-action use (Hew's attack, casting Hex) would double-book it, so it is not counted.
        if ((economy === "bonus" || rule.concentration) && bonusBlocked) {
          dropped.push(`${feature.name} needs a bonus action, and ${bonusUser} already uses it every round`);
          continue;
        }
        const source: DamageSource = { label: feature.name, ref: refOf(rule, feature.name), economy, detail, calc, hint: rule.hint, from: feature.source, standard: value, perRound: value, opening: value };
        if (rule.concentration) {
          const free = c.resources.some((r) => r.name.replace(/[’‘]/g, "'").startsWith(feature.name) && (mode === "rested" ? r.max : r.current) > 0);
          if (free || slotsLeft) concentrationRiders.push({ source, free });
        } else {
          riders.push(source);
        }
      }
    }
    // A weapon whose extra damage is a one-time coating (Whisper of the Underdark): applied with the bonus action, dealt once, unless the target saves.
    for (const [used, swings] of [[best?.attack, routine?.attacks ?? 1], [best?.offhand?.attack, 1]] as const) {
      if (!used || !core) continue;
      const coat = coatingRule(used, c);
      const extra = parseDamage(used.extraDamage);
      if (!coat || !extra) continue;
      if (bonusBlocked) {
        dropped.push(`${used.name}'s poison coating needs a bonus action, and ${bonusUser} already uses it every round`);
        continue;
      }
      const { ability, dc } = coat.effect.save;
      const fail = 1 - Math.min(1, Math.max(0, (21 + ctx.saveBonus(ability) - dc) / 20));
      const pHitWeapon = 1 - (1 - core.hit) ** swings;
      const average = diceAverage(extra.diceCount, extra.dieSides) + extra.modifier;
      limited.push({
        label: `${used.name} · poison coating`,
        economy: "bonus",
        gain: average * pHitWeapon * fail,
        uses: 1,
        from: "Item",
        ref: { kind: "weapon", name: used.name },
        calc: { chance: `${pct(pHitWeapon)} that ${swings === 1 ? "the swing hits" : `one of ${swings} swings hits`}, then ${pct(fail)} that the target fails the save`, damage: `${used.extraDamage} = ${r1(average)}`, times: "once — the bonus action coats the blade" },
        note: "The poison is not added to every hit: it is one coating, dealt by the next hit.",
        hint: coat.rule.status === "modeled" ? coat.rule.hint : "",
        detail: `${used.extraDamage} once, when the coated blade hits (${Math.round(pHitWeapon * 100)}% that one of ${swings} ${swings === 1 ? "swing hits" : "swings hits"}) and the target fails its save (${Math.round(fail * 100)}%); the bonus action is spent coating it, and it is not added to every hit`,
      });
    }
    // Only one concentration spell can be kept up: the one that adds the most.
    let reserveSlot = false;
    const concentrating = concentrationRiders.length > 0;
    if (concentrationRiders.length > 0) {
      concentrationRiders.sort((a, b) => b.source.standard - a.source.standard);
      const { source, free } = concentrationRiders[0];
      riders.push({ ...source, economy: "free", note: `Cast with the bonus action of round 1${free ? " (a free cast)" : " using your smallest spell slot"}, then kept up by concentration — it costs nothing after that.`, detail: `${source.detail}; cast with the bonus action of round 1${free ? " (a free cast)" : " using your smallest spell slot"}, then kept up by concentration — it costs nothing after that` });
      reserveSlot = !free;
    }
    if (forgoAdvantage) riders.push({ label: forgoAdvantage.match.feature.name, ref: { kind: "feature", name: forgoAdvantage.match.feature.name }, economy: "free", calc: forgoAdvantage.calc, detail: forgoAdvantage.detail, hint: forgoAdvantage.match.rule.status === "modeled" ? forgoAdvantage.match.rule.hint : undefined, from: forgoAdvantage.match.feature.source, standard: forgoAdvantage.value, perRound: forgoAdvantage.value, opening: forgoAdvantage.value });

    const ridersTotal = riders.reduce((t, x) => t + x.standard, 0);
    const sneak = breakdown && routine ? sneakExpected(c, best?.attack, breakdown.hitChance, routine.attacks + (offRoutine ? 1 : 0)) : 0;
    const standard = attackDamage + offDamage + sneak + ridersTotal;

    return { best, routine, attackDamage, breakdown, core, riders, limited, reserveSlot, concentrating, sneak, ridersTotal, standard, advantageFrom, bonusStrikes, dropped, offDamage, offBonus, bonusBlocked };
  };

  // Compare the strongest few candidates on their full totals (a cantrip can beat a weapon until the weapon's riders are added), then redo the winner with the DM's overrides.
  let chosen = analyze(candidates[0], undefined);
  for (const candidate of candidates.slice(1, 16)) {
    const trial = analyze(candidate, undefined);
    // On a tie the plan that leaves the bonus action free is the better one (it can still be spent on a spell or a smite).
    const tie = Math.abs(trial.standard - chosen.standard) <= 1e-6;
    if (trial.standard > chosen.standard + 1e-6 || (tie && chosen.bonusBlocked && !trial.bonusBlocked)) chosen = trial;
  }
  const { best, routine, attackDamage, breakdown, core, riders, limited, reserveSlot, concentrating, sneak, standard, advantageFrom, bonusStrikes, dropped, offDamage, offBonus, bonusBlocked } = analyze(chosen.best, setup?.attack);
  for (const note of dropped) gaps.push(`Not counted — ${note}`);
  const bonusBudget: BonusBudget = { everyRound: bonusBlocked, castInRoundOne: concentrating };
  for (const used of [best?.attack, best?.offhand?.attack]) {
    if (used?.conditionalDamage) gaps.push(`Not counted — bonus damage that applies only in a stated case: ${used.name} ${used.conditionalDamage}`);
  }
  const routineLabel = best?.label ?? "No attack";

  // Features that depend on where the enemies stand are never counted — say so rather than hide it.
  const positional = rules.filter(({ rule }) => rule.status === "positional");
  if (positional.length > 0) gaps.push(`Not counted — depends on enemy positions: ${positional.map(({ feature }) => feature.name).join(", ")}`);
  // So are the ones that add damage in a way that cannot be forecast from hit chances yet.
  const byReason = new Map<string, string[]>();
  for (const { feature, rule } of rules) if (rule.status === "unmodeled") byReason.set(rule.reason, [...(byReason.get(rule.reason) ?? []), feature.name]);
  for (const [reason, names] of byReason) {
    const shown = names.slice(0, 4).join(", ");
    gaps.push(`Not counted — ${reason}: ${shown}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`);
  }
  const hitChance = core?.hit ?? 0.6;
  const critChance = core?.crit ?? 0.05;
  const attacks = core?.attacks ?? 1;

  const current = schedule(c, ctx, mode, standard, attackDamage, hitChance, critChance, attacks, limited, reserveSlot, concentrating, bonusBudget);
  let currentSchedule = current.values;
  const fullSchedule = schedule(c, ctx, "rested", standard, attackDamage, hitChance, critChance, attacks, limited, reserveSlot, concentrating, bonusBudget).values;

  let opening = currentSchedule[0];
  let perRound = mean(currentSchedule.slice(0, len));
  let openingFull = fullSchedule[0];
  let perRoundFull = mean(fullSchedule.slice(0, len));

  // A manual figure replaces the derived one at full resources; in "current" mode it is scaled by the same
  // share of the derived extra damage that is still available, so a spent character still shows lower.
  const scale = (derivedCurrent: number, derivedFull: number, manual: number) => {
    const span = derivedFull - standard;
    const ratio = span > 1e-9 ? Math.min(1, Math.max(0, (derivedCurrent - standard) / span)) : 1;
    return standard + (manual - standard) * ratio;
  };
  if (setup?.sustainedDamage !== undefined) {
    perRound = scale(perRound, perRoundFull, setup.sustainedDamage);
    perRoundFull = setup.sustainedDamage;
  }
  if (setup?.openingDamage !== undefined) {
    opening = scale(opening, openingFull, setup.openingDamage);
    openingFull = setup.openingDamage;
  }

  // After a manual correction there is no per-round resource plan to follow: round 1 is the opening figure and
  // every later round is the constant that makes the average over the target length equal the per-round figure.
  if (setup?.sustainedDamage !== undefined || setup?.openingDamage !== undefined) {
    const later = len > 1 ? Math.max(0, (perRound * len - opening) / (len - 1)) : perRound;
    currentSchedule = Array.from({ length: FORECAST_ROUNDS }, (_, r) => (r === 0 ? opening : later));
  }

  const weaponHit = routine ? damagePerHit(routine) : 0;
  const damaging = dedupe(c.knownSpells).filter((s) => spellDice(s));
  const singleTarget = damaging
    .filter((s) => !s.isAreaEffect)
    .map((s) => {
      const dice = spellDice(s)!;
      const average = diceAverage(dice.diceCount, dice.dieSides) + dice.modifier;
      return { name: s.name, damage: s.name === "Magic Missile" ? 3 * average : average };
    });
  const bestSpell = singleTarget.sort((a, b) => b.damage - a.damage)[0];
  const smiteMax = c.knownSpells.some((s) => s.name === "Divine Smite") && c.spellSlots.length > 0 ? 4.5 * Math.min(5, 1 + Math.max(...c.spellSlots.map((s) => s.level))) : 0;
  const hits = [
    { name: routineLabel, damage: weaponHit + smiteMax },
    ...(bestSpell ? [bestSpell] : []),
  ].sort((a, b) => b.damage - a.damage);

  const areaSpell = damaging
    .filter((s) => s.isAreaEffect)
    .map((s) => {
      const dice = spellDice(s)!;
      return { name: s.name, damage: diceAverage(dice.diceCount, dice.dieSides) + dice.modifier };
    })
    .sort((a, b) => b.damage - a.damage)[0];


  // ---- Where the numbers come from: the basic routine (and Sneak Attack), then what spending resources adds per round.
  const sources: DamageSource[] = [];
  /** An attack roll in its three parts: the chance to hit (and to crit), the damage of one hit, and how many attacks. */
  const attackCalc = (r: AttackRoutine, b: ReturnType<typeof routineBreakdown>, times: string): DamageCalc => {
    const dice = diceAverage(r.diceCount, r.dieSides);
    const how = r.advantage === "advantage" ? (advantageFrom.length > 0 ? `, advantage from ${advantageFrom.join(", ")}` : ", advantage") : r.advantage === "disadvantage" ? ", disadvantage" : "";
    const modText = r.modifier ? ` ${r.modifier > 0 ? "+" : "−"} ${r1(Math.abs(r.modifier))}` : "";
    return {
      chance: `${pct(b.hitChance)} to hit (${r.attackBonus >= 0 ? "+" : ""}${r.attackBonus} vs AC ${Math.round(ctx.armorClass)}${how}), ${pct(b.critChance)} to crit`,
      damage: `${r1(dice + r.modifier)} per hit (${r.diceCount}d${r.dieSides}${modText}); a crit adds ${r1(dice)}`,
      times,
    };
  };
  if (routine && breakdown) {
    const perAttack = attackDamage / routine.attacks;
    const advText = routine.advantage === "advantage" && advantageFrom.length > 0 ? `, rolled with advantage (${advantageFrom.join(", ")})` : "";
    const actionAttacks = routine.attacks - bonusStrikes;
    const mainRef: DamageSource["ref"] = best?.attack ? { kind: "weapon", name: best.attack.name } : { kind: "spell", name: routineLabel };
    // A Monk's strikes come from two different parts of the turn, so they are two rows: the Attack action and the bonus action.
    sources.push({
      label: `${routineLabel} ×${actionAttacks}`,
      ref: mainRef,
      economy: "action",
      calc: attackCalc(routine, breakdown, `${countOf(actionAttacks, "attack")} of the Attack action`),
      detail: `${countOf(actionAttacks, "attack")} of the Attack action${advText}`,
      standard: perAttack * actionAttacks,
      perRound: perAttack * actionAttacks,
      opening: perAttack * actionAttacks,
    });
    if (bonusStrikes > 0) {
      sources.push({
        label: `${bonusStrikes > 1 ? "Flurry of Blows" : "Martial Arts"} ×${bonusStrikes}`,
        ref: { kind: "feature", name: bonusStrikes > 1 ? "Flurry of Blows" : "Martial Arts" },
        economy: "bonus",
        calc: attackCalc(routine, breakdown, `${countOf(bonusStrikes, "strike")} with the bonus action`),
        detail: `${countOf(bonusStrikes, "strike")} with the bonus action${advText}`,
        standard: perAttack * bonusStrikes,
        perRound: perAttack * bonusStrikes,
        opening: perAttack * bonusStrikes,
      });
    }
    if (best?.offhand && offDamage > 0) {
      const off = best.offhand;
      const offRoutine: AttackRoutine = { ...off.routine, advantage: routine.advantage };
      sources.push({
        label: `${off.attack.name} off-hand ×1`,
        ref: { kind: "weapon", name: off.attack.name },
        economy: off.economy,
        calc: attackCalc(offRoutine, routineBreakdown(offRoutine, ctx.armorClass), off.economy === "action" ? "one extra attack, part of the Attack action" : "one extra attack, with the bonus action"),
        note: `${off.economy === "action" ? `A different Light weapon, made as part of the Attack action because ${off.attack.name} has Nick.` : "A different Light weapon, made with the bonus action."} ${off.style ? "The Two-Weapon Fighting style adds the ability modifier to its damage." : "Its damage has no ability modifier (no Two-Weapon Fighting style)."}`,
        detail: `${off.economy === "action" ? `One extra attack with a different Light weapon as part of the Attack action (${off.attack.name} has Nick)` : "One attack with a different Light weapon as a bonus action"}; ${off.style ? "the Two-Weapon Fighting style adds the ability modifier to its damage" : "no ability modifier on its damage (no Two-Weapon Fighting style)"}`,
        standard: offDamage,
        perRound: offDamage,
        opening: offDamage,
      });
    }
    if (sneak > 1e-9) {
      const swings = routine.attacks + (best?.offhand ? 1 : 0);
      sources.push({
        label: "Sneak Attack",
        ref: { kind: "feature", name: "Sneak Attack" },
        economy: "free",
        calc: { chance: `${pct(1 - (1 - breakdown.hitChance) ** swings)} that at least one of ${countOf(swings, "attack")} hits`, damage: `${Math.ceil(c.level / 2)}d6 = ${r1(sneakAttackAverage(c))}`, times: "once per turn" },
        detail: `${Math.ceil(c.level / 2)}d6 once per turn, when at least one attack hits`,
        standard: sneak,
        perRound: sneak,
        opening: sneak,
      });
    }
    sources.push(...riders);
  } else if (best && core) {
    // A saving-throw cantrip: no attack roll, so the row is the damage times the chance the target fails.
    const cantrip = c.knownSpells.find((sp) => sp.name === routineLabel);
    sources.push({
      label: routineLabel,
      ref: { kind: "spell", name: routineLabel },
      economy: "action",
      calc: cantrip ? spellCalc(cantrip, ctx) : { chance: `${pct(core.hit)} that the target fails its save`, damage: "—", times: "one cast" },
      detail: `Saving-throw cantrip: its damage × ${Math.round(core.hit * 100)}% that the target fails its save`,
      standard: attackDamage,
      perRound: attackDamage,
      opening: attackDamage,
    });
    sources.push(...riders);
  }
  const byLabel = new Map<string, { rounds: number; total: number; first: number; economy?: ActionKind; detail?: string; calc?: DamageCalc; note?: string; ref?: DamageSource["ref"]; hint?: string; from?: string }>();
  for (const pick of current.picks) {
    if (pick.round >= len && pick.round !== 0) continue;
    const entry = byLabel.get(pick.label) ?? { rounds: 0, total: 0, first: 0 };
    if (pick.round < len) {
      entry.rounds += 1;
      entry.total += pick.gain;
    }
    if (pick.round === 0) entry.first += pick.gain;
    entry.economy ??= pick.economy;
    entry.detail ??= pick.detail;
    entry.calc ??= pick.calc;
    entry.note ??= pick.note;
    entry.ref ??= pick.ref;
    entry.hint ??= pick.hint;
    entry.from ??= pick.from;
    byLabel.set(pick.label, entry);
  }
  for (const [label, entry] of byLabel) {
    const economy = entry.economy ?? "action";
    const how = economy === "action" ? "Replaces the basic attack" : economy === "bonus" ? "Added with the bonus action, on top of the basic attack" : economy === "reaction" ? "Cast as a reaction on an enemy's turn, on top of everything else" : "Rides on a hit, on top of the basic attack";
    sources.push({
      label,
      economy,
      detail: entry.detail ?? `${how} in ${entry.rounds} of the ${len} target ${len === 1 ? "round" : "rounds"}; counted as the extra over the basic attack`,
      ref: entry.ref,
      calc: entry.calc ? { ...entry.calc, times: /slot\)|free cast/.test(label) && entry.calc.times && entry.economy !== "free" ? `${entry.calc.times} — in ${entry.rounds} of the ${len} target rounds` : entry.calc.times } : undefined,
      note: entry.note,
      hint: entry.hint,
      from: entry.from,
      standard: 0,
      perRound: entry.total / len,
      opening: entry.first,
    });
  }
  const sum = (f: "standard" | "perRound" | "opening") => sources.reduce((t, x) => t + x[f], 0);
  if (Math.abs(sum("perRound") - perRound) > 0.05 || Math.abs(sum("opening") - opening) > 0.05) {
    sources.push({ label: "Manual correction", detail: "Your figure for this encounter replaces the derived one", standard: 0, perRound: perRound - sum("perRound"), opening: opening - sum("opening") });
  }

  // ---- Turn ledger: what each round spends, so a double-booked bonus action or reaction is visible (and caught by the tests).
  const ledger: TurnLedger[] = Array.from({ length: Math.min(FORECAST_ROUNDS, Math.max(len, 3)) }, (_, r) => {
    const action: string[] = [];
    const bonusUsed: string[] = [];
    const reaction: string[] = [];
    const roundPicks = current.picks.filter((p) => p.round === r);
    const replacing = roundPicks.find((p) => p.economy === "action" && p.label !== "Action Surge");
    if (replacing) action.push(replacing.label);
    else if (best) action.push((routine ? `${routineLabel} ×${routine.attacks - bonusStrikes}` : routineLabel) + (best.offhand?.economy === "action" ? ` + ${best.offhand.attack.name} (Nick)` : ""));
    if (roundPicks.some((p) => p.label === "Action Surge")) action.push("Action Surge (an extra action)");
    // A round whose action went on a spell has no weapon hit to strike with.
    if (bonusStrikes > 0 && !replacing) bonusUsed.push(`${bonusStrikes > 1 ? "Flurry of Blows" : "Martial Arts"} ×${bonusStrikes}`);
    if (offBonus && !replacing && best?.offhand) bonusUsed.push(`${best.offhand.attack.name} off-hand`);
    if (r === 0 && concentrating) bonusUsed.push(`Cast ${riders.find((x) => x.detail.includes("kept up by concentration"))?.label ?? "a concentration spell"}`);
    for (const p of roundPicks) {
      if (p.economy === "bonus") bonusUsed.push(p.label);
      if (p.economy === "reaction") reaction.push(p.label);
    }
    if (riders.some((x) => x.economy === "bonus") && bonusUsed.length === 0) bonusUsed.push(`${riders.find((x) => x.economy === "bonus")!.label} (only on a crit)`);
    return { action, bonus: bonusUsed, reaction };
  });

  const types = new Set<string>();
  for (const a of c.attacks) if (a.damageType) types.add(a.damageType.toLowerCase());
  for (const s of damaging) if (s.effectType) types.add(s.effectType.toLowerCase());

  return {
    standard,
    perRound,
    opening,
    schedule: currentSchedule,
    perRoundFull,
    openingFull,
    routine,
    routineLabel,
    maxHit: hits[0]?.damage ?? 0,
    maxHitSource: hits[0]?.name ?? "—",
    area: areaSpell ?? null,
    sources,
    ledger,
    damageTypes: [...types],
    gaps,
  };
}
