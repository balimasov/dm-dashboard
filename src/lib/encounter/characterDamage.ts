import { AbilityScores, Attack, Character, EncounterAllySetup, EncounterResourceMode, KnownSpell } from "@/lib/types";
import { AttackRoutine, applyRoutineOverride, damagePerHit, routineBreakdown, routineDamage } from "./attackRoutine";
import { CombatantDamage, DamageContext, DamageSource, FORECAST_ROUNDS } from "./damageContext";
import { diceAverage, expectedBestOfTwo, parseDamage } from "./dice";
import { EffectContext, conditionHolds, isMeleeStrength, matchRules, quantityAverage, quantityText } from "./combatRules";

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

/** How many attacks one Attack action makes: Extra Attack, with Fighter's 11th/20th-level upgrades; a Monk's Martial Arts adds a bonus-action strike. */
export function attacksPerTurn(c: Character): number {
  let attacks = 1;
  if (c.features.some((f) => /^Extra Attack/i.test(f.name))) {
    attacks = c.className === "Fighter" ? (c.level >= 20 ? 4 : c.level >= 11 ? 3 : 2) : 2;
  }
  if (c.className === "Monk") attacks += 1;
  return attacks;
}

function spellDice(spell: KnownSpell): ReturnType<typeof parseDamage> {
  if (!spell.effect || !spell.effectType || /heal/i.test(spell.effectType)) return null;
  const parsed = parseDamage(spell.effect);
  return parsed && parsed.diceCount > 0 ? parsed : null;
}

/** Expected damage of one cast of a leveled spell against the context — see the module notes for the save/half-damage convention. */
function spellExpected(spell: KnownSpell, c: Character, ctx: DamageContext): number {
  const dice = spellDice(spell);
  if (!dice) return 0;
  const average = diceAverage(dice.diceCount, dice.dieSides) + dice.modifier;
  if (spell.name === "Magic Missile") return 3 * average;
  const hitOrDc = parseHitOrDc(spell.hitOrDc);
  if (hitOrDc?.kind === "attack") {
    const routine: AttackRoutine = { attacks: 1, attackBonus: hitOrDc.bonus, ...dice, advantage: "normal" };
    return routineDamage(routine, ctx.armorClass);
  }
  if (hitOrDc?.kind === "save") {
    const saved = pSucceed(ctx, hitOrDc.ability, hitOrDc.dc);
    const onSave = spell.level >= 1 ? 0.5 : 0;
    const perTarget = average * (1 - saved + onSave * saved);
    return spell.isAreaEffect ? perTarget * ctx.areaTargets : perTarget;
  }
  return average;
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

function weaponRoutine(a: Attack, c: Character, mode: EncounterResourceMode): AttackRoutine | null {
  const parsed = parseDamage(a.damage);
  if (!parsed) return null;
  const extra = parseDamage(a.extraDamage);
  let modifier = parsed.modifier + (extra ? diceAverage(extra.diceCount, extra.dieSides) + extra.modifier : 0);
  if (a.attackType === "melee") modifier += rageBonus(c, mode);
  return {
    attacks: attacksPerTurn(c),
    attackBonus: a.attackBonus,
    diceCount: parsed.diceCount,
    dieSides: parsed.dieSides,
    modifier,
    advantage: "normal",
  };
}

function limitedUses(c: Character, pattern: RegExp, mode: EncounterResourceMode): number | null {
  const resource = c.resources.find((r) => pattern.test(r.name));
  if (!resource) return null;
  return mode === "rested" ? resource.max : resource.current;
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

function eldritchBeams(level: number): number {
  return 1 + (level >= 5 ? 1 : 0) + (level >= 11 ? 1 : 0) + (level >= 17 ? 1 : 0);
}

interface CandidateRoutine {
  label: string;
  /** The weapon the routine was built from (undefined for a cantrip). */
  attack?: Attack;
  /** Expected damage per round. */
  expected: number;
  routine: AttackRoutine | null;
}

function candidateRoutines(c: Character, ctx: DamageContext, mode: EncounterResourceMode): CandidateRoutine[] {
  const out: CandidateRoutine[] = [];
  const hasWeaponAttack = c.attacks.filter((a) => !/^Unarmed Strike$/i.test(a.name));
  const weapons = hasWeaponAttack.length > 0 ? hasWeaponAttack : c.attacks;
  for (const attack of weapons) {
    const routine = weaponRoutine(attack, c, mode);
    if (routine) out.push({ label: attack.name, attack, expected: routineDamage(routine, ctx.armorClass), routine });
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
      out.push({ label: spell.name, expected: routineDamage(routine, ctx.armorClass), routine });
    } else {
      const average = diceAverage(dice.diceCount, dice.dieSides) + dice.modifier;
      const perTarget = average * (1 - pSucceed(ctx, hitOrDc.ability, hitOrDc.dc));
      out.push({ label: spell.name, expected: perTarget, routine: null });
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

interface ExtraSchedule {
  /** Extra damage over `standard` in each round, index 0 = round 1. */
  perRound: number[];
  /** What produced each round's extra damage (a spell slot, Action Surge...) — feeds the "where the numbers come from" table. */
  picks: Array<{ round: number; label: string; gain: number }>;
}

/**
 * Spends limited resources round by round, best use first: each round takes
 * the slot whose best use (an action spell that replaces the attacks, or a
 * Divine Smite on top of them) adds the most damage, and Action Surge adds a
 * second attack action in round 1. Spells deal their listed dice at their own
 * level — upcasting is not modeled, except for Divine Smite, whose dice scale
 * with the slot by rule.
 */
function scheduleExtras(c: Character, ctx: DamageContext, mode: EncounterResourceMode, rounds: number, standard: number, repeatable: number, hitChance: number, attacks: number): ExtraSchedule {
  const slots = slotPool(c, mode).sort((a, b) => b - a);
  const spells = dedupe(c.knownSpells).filter((s) => s.level >= 1 && spellDice(s) && (s.name === "Magic Missile" || parseHitOrDc(s.hitOrDc)));
  const hasSmite = c.knownSpells.some((s) => s.name === "Divine Smite");
  const pHitOnce = 1 - (1 - hitChance) ** attacks;
  const extra: number[] = Array.from({ length: rounds }, () => 0);
  const picks: ExtraSchedule["picks"] = [];

  const remaining = [...slots];
  for (let r = 0; r < rounds && remaining.length > 0; r++) {
    let best = { gain: 0, index: -1, label: "" };
    remaining.forEach((level, index) => {
      let gain = 0;
      let label = "";
      for (const spell of spells) {
        if (spell.level > level) continue;
        const g = spellExpected(spell, c, ctx) - standard;
        if (g > gain) {
          gain = g;
          label = spell.name;
        }
      }
      if (hasSmite) {
        const g = diceAverage(Math.min(5, 1 + level), 8) * pHitOnce;
        if (g > gain) {
          gain = g;
          label = "Divine Smite";
        }
      }
      if (gain > best.gain + 1e-9) best = { gain, index, label: `${label} (level ${level} slot)` };
    });
    if (best.index < 0) break;
    extra[r] = best.gain;
    picks.push({ round: r, label: best.label, gain: best.gain });
    remaining.splice(best.index, 1);
  }

  if (c.features.some((f) => /^Action Surge/i.test(f.name))) {
    const uses = limitedUses(c, /^Action Surge/i, mode) ?? 1;
    if (uses > 0) {
      // A second Attack action repeats the attacks, not the once-per-turn riders.
      extra[0] += repeatable;
      picks.push({ round: 0, label: "Action Surge", gain: repeatable });
    }
  }
  return { perRound: extra, picks };
}

/** Damage in each of the next `FORECAST_ROUNDS` rounds: the standard routine plus that round's best resource spend. */
function schedule(c: Character, ctx: DamageContext, mode: EncounterResourceMode, standard: number, repeatable: number, hitChance: number, attacks: number): { values: number[]; picks: ExtraSchedule["picks"] } {
  const { perRound, picks } = scheduleExtras(c, ctx, mode, FORECAST_ROUNDS, standard, repeatable, hitChance, attacks);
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

const NOT_COUNTED = /^(Hex|Hunter's Mark|Searing Smite|Wrathful Smite|Branding Smite|Elemental Weapon|Divine Favor|Zephyr Strike|Spirit Guardians|Spiritual Weapon|Moonbeam)$/;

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
  const best = candidates[0];
  let routine = best?.routine ?? null;
  let attackDamage = best?.expected ?? 0;
  const routineLabel = best?.label ?? "No attack";
  if (!best) gaps.push("No weapon attack or damaging cantrip found");
  if (c.knownSpells.length > 0 && c.knownSpells.every((s) => s.effect === undefined && s.hitOrDc === undefined)) {
    gaps.push("Spell damage data missing — re-sync the character to count spells");
  }

  // Features the catalog describes (Reckless Attack's advantage, Frenzy, Heavy Weapon Mastery...) — see `combatRules.ts`.
  const rules = matchRules(c);
  const hasAdvantageRule = rules.some(({ rule }) => rule.status === "modeled" && rule.effect.kind === "advantage");
  if (routine && best?.attack && hasAdvantageRule && isMeleeStrength(best.attack, c)) {
    routine = { ...routine, advantage: routine.advantage === "disadvantage" ? "normal" : "advantage" };
    attackDamage = routineDamage(routine, ctx.armorClass);
  }

  if (routine && setup?.attack) {
    routine = applyRoutineOverride(routine, setup.attack);
    attackDamage = routineDamage(routine, ctx.armorClass);
  }

  const breakdown = routine ? routineBreakdown(routine, ctx.armorClass) : null;

  // Riders from the catalog: what each feature adds, forecast from hit and crit chances alone.
  const effectCtx: EffectContext = { character: c, attack: best?.attack ?? null, rageBonus: rageBonus(c, mode), reckless: hasAdvantageRule && routine?.advantage === "advantage" };
  const riders: DamageSource[] = [];
  if (routine && breakdown) {
    const pHit = 1 - (1 - breakdown.hitChance) ** routine.attacks;
    const pCrit = 1 - (1 - breakdown.critChance) ** routine.attacks;
    const pct = (p: number) => `${Math.round(p * 100)}%`;
    for (const { feature, rule } of rules) {
      if (rule.status !== "modeled") continue;
      const effect = rule.effect;
      let value = 0;
      let detail = "";
      if (effect.kind === "damageOncePerTurn" && conditionHolds(effect.when, effectCtx)) {
        value = quantityAverage(effect.amount, effectCtx) * pHit;
        detail = `${quantityText(effect.amount, effectCtx)} once per turn × ${pct(pHit)} that an attack hits`;
      } else if (effect.kind === "damagePerHit" && conditionHolds(effect.when, effectCtx)) {
        value = quantityAverage(effect.amount, effectCtx) * routine.attacks * breakdown.hitChance;
        detail = `${quantityText(effect.amount, effectCtx)} on every hit × ${routine.attacks} attacks × ${pct(breakdown.hitChance)} to hit`;
      } else if (effect.kind === "rerollWeaponDice" && best?.attack && routine.diceCount > 0) {
        const gain = expectedBestOfTwo(routine.diceCount, routine.dieSides) - diceAverage(routine.diceCount, routine.dieSides);
        value = gain * pHit;
        detail = `the better of two ${routine.diceCount}d${routine.dieSides} rolls (+${Math.round(gain * 10) / 10}) once per turn × ${pct(pHit)} that an attack hits`;
      } else if (effect.kind === "bonusAttackOnCrit" && conditionHolds(effect.when, effectCtx)) {
        value = pCrit * routineDamage({ ...routine, attacks: 1 }, ctx.armorClass);
        detail = `a bonus attack when one of ${routine.attacks} attacks crits (${pct(pCrit)}); a kill would also trigger it, but kills are not forecast`;
      }
      if (value > 0) riders.push({ label: feature.name, detail, hint: rule.hint, from: feature.source, standard: value, perRound: value, opening: value });
    }
  }
  const ridersTotal = riders.reduce((t, x) => t + x.standard, 0);
  const standard = attackDamage + (breakdown ? sneakAttackAverage(c) * (1 - (1 - breakdown.hitChance) ** routine!.attacks) : 0) + ridersTotal;

  // Features that depend on where the enemies stand are never counted — say so rather than hide it.
  const positional = rules.filter(({ rule }) => rule.status === "positional");
  if (positional.length > 0) gaps.push(`Not counted — depends on enemy positions: ${positional.map(({ feature }) => feature.name).join(", ")}`);
  const hitChance = breakdown?.hitChance ?? 0.6;
  const attacks = routine?.attacks ?? 1;

  const current = schedule(c, ctx, mode, standard, attackDamage, hitChance, attacks);
  let currentSchedule = current.values;
  const fullSchedule = schedule(c, ctx, "rested", standard, attackDamage, hitChance, attacks).values;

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

  const notCounted = [...new Set(damaging.filter((s) => NOT_COUNTED.test(s.name)).map((s) => s.name))];
  if (notCounted.length > 0) gaps.push(`Not counted: ${notCounted.join(", ")}`);
  if (c.className === "Monk" && c.features.some((f) => /^Flurry of Blows/i.test(f.name))) gaps.push("Focus-point abilities (Flurry of Blows) not counted");
  if (c.className === "Fighter" && c.subclass === "Battle Master") gaps.push("Battle Master maneuvers not counted");
  if (c.features.some((f) => /^Metamagic/i.test(f.name))) gaps.push("Metamagic not counted");

  // ---- Where the numbers come from: the basic routine (and Sneak Attack), then what spending resources adds per round.
  const sources: DamageSource[] = [];
  if (routine && breakdown) {
    const dice = diceAverage(routine.diceCount, routine.dieSides);
    sources.push({
      label: `${routineLabel} ×${routine.attacks}`,
      detail: `${routine.attacks} ${routine.attacks === 1 ? "attack" : "attacks"} × (${Math.round(breakdown.hitChance * 100)}% to hit AC ${Math.round(ctx.armorClass)} × ${Math.round((dice + routine.modifier) * 10) / 10} per hit + ${Math.round(breakdown.critChance * 100)}% crit × ${Math.round(dice * 10) / 10} extra dice)`,
      standard: attackDamage,
      perRound: attackDamage,
      opening: attackDamage,
    });
    const sneak = standard - attackDamage - ridersTotal;
    if (sneak > 1e-9) {
      sources.push({ label: "Sneak Attack", detail: `${Math.ceil(c.level / 2)}d6 once per turn, when at least one attack hits`, standard: sneak, perRound: sneak, opening: sneak });
    }
    sources.push(...riders);
  }
  const byLabel = new Map<string, { rounds: number; total: number; first: number }>();
  for (const pick of current.picks) {
    if (pick.round >= len && pick.round !== 0) continue;
    const entry = byLabel.get(pick.label) ?? { rounds: 0, total: 0, first: 0 };
    if (pick.round < len) {
      entry.rounds += 1;
      entry.total += pick.gain;
    }
    if (pick.round === 0) entry.first += pick.gain;
    byLabel.set(pick.label, entry);
  }
  for (const [label, entry] of byLabel) {
    const isSurge = label === "Action Surge";
    sources.push({
      label,
      detail: isSurge ? "A second Attack action in round 1" : `Replaces the basic attack in ${entry.rounds} of the ${len} target ${len === 1 ? "round" : "rounds"}; counted as the extra over the basic attack`,
      standard: 0,
      perRound: entry.total / len,
      opening: entry.first,
    });
  }
  const sum = (f: "standard" | "perRound" | "opening") => sources.reduce((t, x) => t + x[f], 0);
  if (Math.abs(sum("perRound") - perRound) > 0.05 || Math.abs(sum("opening") - opening) > 0.05) {
    sources.push({ label: "Manual correction", detail: "Your figure for this encounter replaces the derived one", standard: 0, perRound: perRound - sum("perRound"), opening: opening - sum("opening") });
  }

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
    damageTypes: [...types],
    gaps,
  };
}
