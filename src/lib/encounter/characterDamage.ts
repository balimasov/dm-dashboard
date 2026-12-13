import { AbilityScores, Attack, AttackRoutineOverride, Character, EncounterAllySetup, EncounterResourceMode, KnownSpell } from "@/lib/types";
import { AttackRoutine, applyRoutineOverride, damagePerHit, routineBreakdown, routineDamage } from "./attackRoutine";
import { CombatantDamage, DamageContext, DamageSource, FORECAST_ROUNDS } from "./damageContext";
import { diceAverage, expectedBestOfTwo, parseDamage } from "./dice";
import { EffectContext, MatchedRule, conditionHolds, formulaValue, isMeleeStrength, limitedUses, matchRules, quantityAverage, quantityText } from "./combatRules";
import { multiHit, sustainedSpell, upcastDice } from "./spellRules";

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
 * How many attacks one turn makes: Extra Attack (with Fighter's 11th/20th-level upgrades, or a Warlock's Thirsting Blade),
 * a Monk's Martial Arts bonus strike — which Flurry of Blows (3 strikes with Heightened Focus) turns into several while Focus Points last.
 */
export function attacksPerTurn(c: Character, mode: EncounterResourceMode = "rested"): number {
  let attacks = 1;
  if (c.features.some((f) => /^(Extra Attack|Thirsting Blade)/i.test(f.name))) {
    attacks = c.className === "Fighter" ? (c.level >= 20 ? 4 : c.level >= 11 ? 3 : 2) : 2;
  }
  if (c.className === "Monk") attacks += 1;
  let strikes = 1;
  for (const { rule } of matchRules(c)) {
    if (rule.status !== "modeled" || rule.effect.kind !== "bonusAttacks") continue;
    const uses = rule.effect.resource ? limitedUses(c, rule.effect.resource, mode) : null;
    if (uses === null || uses > 0) strikes = Math.max(strikes, rule.effect.total);
  }
  return attacks + strikes - 1;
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
  detail?: string;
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
  gain: number;
  uses: number;
  detail: string;
  hint: string;
  from: string;
}

/**
 * Spends limited resources round by round, best use first: each round takes
 * the slot whose best use (an action spell that replaces the attacks, or a
 * Divine Smite on top of them) adds the most damage, a Witch Bolt or Insect
 * Plague style concentration spell can be cast once and keep paying in later
 * rounds, and Action Surge adds a second attack action in round 1. A spell
 * is cast at the highest slot that is left (its dice grow by the rules in
 * `spellRules.ts`).
 */
function scheduleExtras(c: Character, ctx: DamageContext, mode: EncounterResourceMode, rounds: number, standard: number, repeatable: number, hitChance: number, attacks: number, limited: LimitedRider[], reserveSlot: boolean, concentrating: boolean): ExtraSchedule {
  const allSlots = slotPool(c, mode).sort((a, b) => b - a);
  // A concentration rider (Hex, Hunter's Mark) costs the smallest slot, unless it is free.
  if (reserveSlot && allSlots.length > 0) allSlots.pop();
  const spells = dedupe(c.knownSpells).filter((s) => s.level >= 1 && spellDice(s) && (s.name === "Magic Missile" || parseHitOrDc(s.hitOrDc)));
  const hasSmite = c.knownSpells.some((s) => s.name === "Divine Smite");
  const pHitOnce = 1 - (1 - hitChance) ** attacks;

  /** Greedy plan for the given slots: each round, the best (slot, spell) pair that beats the basic routine. */
  const greedy = (pool: number[], blocked: Set<number>, skip: (s: KnownSpell) => boolean) => {
    const extra: number[] = Array.from({ length: rounds }, () => 0);
    const picks: Pick[] = [];
    const remaining = [...pool];
    for (let r = 0; r < rounds && remaining.length > 0; r++) {
      if (blocked.has(r)) continue;
      let best = { gain: 0, index: -1, label: "" };
      remaining.forEach((level, index) => {
        let gain = 0;
        let label = "";
        for (const spell of spells) {
          if (spell.level > level || skip(spell)) continue;
          const g = spellExpected(spell, c, ctx, level) - standard;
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
    return { extra, picks };
  };
  const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  let { extra, picks } = greedy(allSlots, new Set(), () => false);
  let blocked = new Set<number>();

  // A concentration spell that keeps dealing damage: cast it once, then collect from it in the following rounds.
  let bestPlan: { total: number; extra: number[]; picks: Pick[]; blocked: Set<number> } | null = null;
  for (const spell of spells) {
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
            ? `Cast in round 1 (replaces the attacks), then deals about ${Math.round(cast * 10) / 10} every round to the enemies in its area while you concentrate`
            : `Cast in round 1 (replaces the attacks), then each later round your action deals about ${Math.round(repeat * 10) / 10} again with no slot, when that beats the basic attacks`;
        const planPicks: Pick[] = gains.flatMap((gain, round) => (round === 0 || gain > 0 ? [{ round, label, gain, detail }] : []));
        const merged = new Array<number>(rounds).fill(0).map((_, r) => gains[r] + others.extra[r]);
        bestPlan = { total: sum, extra: merged, picks: [...planPicks, ...others.picks], blocked: planBlocked };
      }
    }
  }
  if (bestPlan) {
    extra = bestPlan.extra;
    picks = bestPlan.picks;
    blocked = bestPlan.blocked;
  }

  // Limited-use damage riders fall in the first rounds in which the character actually attacks.
  for (const rider of limited) {
    let left = rider.uses;
    for (let r = 0; r < rounds && left > 0; r++) {
      if (blocked.has(r)) continue;
      extra[r] += rider.gain;
      picks.push({ round: r, label: rider.label, gain: rider.gain, detail: rider.detail, hint: rider.hint, from: rider.from });
      left -= 1;
    }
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
function schedule(c: Character, ctx: DamageContext, mode: EncounterResourceMode, standard: number, repeatable: number, hitChance: number, attacks: number, limited: LimitedRider[], reserveSlot: boolean, concentrating: boolean): { values: number[]; picks: ExtraSchedule["picks"] } {
  const { perRound, picks } = scheduleExtras(c, ctx, mode, FORECAST_ROUNDS, standard, repeatable, hitChance, attacks, limited, reserveSlot, concentrating);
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
    // What the riders are forecast from: an attack roll's hit and crit chances, or a saving-throw cantrip's chance to fail.
    const core = routine && breakdown ? { attacks: routine.attacks, hit: breakdown.hitChance, crit: breakdown.critChance } : best && !routine ? { attacks: 1, hit: best.hitChance ?? 0.6, crit: 0 } : null;
    const effectCtx: EffectContext = { ...baseCtx, reckless: reckless && routine?.advantage === "advantage" };

    // Riders from the catalog: what each feature adds, forecast from hit and crit chances alone.
    const riders: DamageSource[] = [];
    const limited: LimitedRider[] = [];
    const concentrationRiders: Array<{ source: DamageSource; free: boolean }> = [];
    let forgoAdvantage: { match: MatchedRule; value: number; detail: string } | null = null;
    if (core) {
      const pHit = 1 - (1 - core.hit) ** core.attacks;
      const pCrit = 1 - (1 - core.crit) ** core.attacks;
      const pct = (p: number) => `${Math.round(p * 100)}%`;
      const r1 = (n: number) => Math.round(n * 10) / 10;
      const hitWord = routine ? "to hit" : "that the target fails its save";
      const slotsLeft = slotPool(c, mode).length > 0;
      for (const matched of rules) {
        const { feature, rule } = matched;
        if (rule.status !== "modeled") continue;
        const effect = rule.effect;
        let value = 0;
        let detail = "";
        if (effect.kind === "damageOncePerTurn" && conditionHolds(effect.when, effectCtx)) {
          value = quantityAverage(effect.amount, effectCtx) * pHit;
          detail = `${quantityText(effect.amount, effectCtx)} once per turn × ${pct(pHit)} that an attack hits`;
        } else if (effect.kind === "damagePerHit" && conditionHolds(effect.when, effectCtx)) {
          value = quantityAverage(effect.amount, effectCtx) * core.attacks * core.hit;
          detail = `${quantityText(effect.amount, effectCtx)} on every hit × ${core.attacks} ${core.attacks === 1 ? "attack" : "attacks"} × ${pct(core.hit)} ${hitWord}`;
        } else if (effect.kind === "rerollWeaponDice" && best?.attack && routine && routine.diceCount > 0) {
          const gain = expectedBestOfTwo(routine.diceCount, routine.dieSides) - diceAverage(routine.diceCount, routine.dieSides);
          value = gain * pHit;
          detail = `the better of two ${routine.diceCount}d${routine.dieSides} rolls (+${r1(gain)}) once per turn × ${pct(pHit)} that an attack hits`;
        } else if (effect.kind === "bonusAttackOnCrit" && routine && best?.attack && conditionHolds(effect.when, effectCtx)) {
          value = pCrit * routineDamage({ ...routine, attacks: 1 }, ctx.armorClass);
          detail = `a bonus attack when one of ${routine.attacks} attacks crits (${pct(pCrit)}); a kill would also trigger it, but kills are not forecast`;
        } else if ((effect.kind === "weaponDieFloor" || effect.kind === "weaponDieRerollLow") && routine && best?.attack && routine.diceCount > 0 && conditionHolds(effect.when, effectCtx)) {
          const lifted = effect.kind === "weaponDieFloor" ? dieAverageLifted(routine.dieSides, "floor", effect.min) : dieAverageLifted(routine.dieSides, "reroll", effect.upTo);
          const perDie = lifted - (routine.dieSides + 1) / 2;
          value = perDie * routine.diceCount * routine.attacks * core.hit;
          detail = `+${r1(perDie)} on each of ${routine.diceCount} d${routine.dieSides} × ${routine.attacks} attacks × ${pct(core.hit)} to hit`;
        } else if (effect.kind === "forgoAdvantage" && routine && best?.attack && routine.advantage === "advantage" && effectCtx.reckless) {
          // One attack gives up its advantage for the extra dice: worth it only when that beats what the lost advantage was worth.
          const plainRoutine: AttackRoutine = { ...routine, advantage: "normal", attacks: 1 };
          const plain = routineBreakdown(plainRoutine, ctx.armorClass);
          const withAdv = routineBreakdown({ ...plainRoutine, advantage: "advantage" }, ctx.armorClass);
          const lost = routineDamage({ ...plainRoutine, advantage: "advantage" }, ctx.armorClass) - routineDamage(plainRoutine, ctx.armorClass);
          const gain = quantityAverage(effect.amount, effectCtx) * plain.hitChance;
          if (gain - lost > 0) {
            forgoAdvantage = { match: matched, value: gain - lost, detail: `${quantityText(effect.amount, effectCtx)} × ${pct(plain.hitChance)} to hit without advantage (${r1(gain)}), minus ${r1(lost)} lost by not having advantage on that one attack (${pct(withAdv.hitChance)} → ${pct(plain.hitChance)})` };
          }
          continue;
        } else if (effect.kind === "limitedDamage" && core && conditionHolds(effect.when, effectCtx)) {
          let chance = pHit;
          let savePart = "";
          if (effect.save) {
            const fail = 1 - Math.min(1, Math.max(0, (21 + ctx.saveBonus(effect.save.ability) - formulaValue(effect.save.dc, effectCtx)) / 20));
            chance *= fail;
            savePart = ` × ${pct(fail)} that it fails its save`;
          }
          const uses = limitedUses(c, effect.uses, mode) ?? effect.defaultUses;
          const gain = quantityAverage(effect.amount, effectCtx) * chance;
          if (gain > 0 && uses > 0) {
            limited.push({ label: feature.name, gain, uses, from: feature.source, hint: rule.hint, detail: `${quantityText(effect.amount, effectCtx)} on a hit × ${pct(pHit)} that an attack hits${savePart}; ${uses} ${uses === 1 ? "use" : "uses"}, one per round from round 1` });
          }
          continue;
        }
        if (value <= 0) continue;
        const source: DamageSource = { label: feature.name, detail, hint: rule.hint, from: feature.source, standard: value, perRound: value, opening: value };
        if (rule.concentration) {
          const free = c.resources.some((r) => r.name.replace(/[’‘]/g, "'").startsWith(feature.name) && (mode === "rested" ? r.max : r.current) > 0);
          if (free || slotsLeft) concentrationRiders.push({ source, free });
        } else {
          riders.push(source);
        }
      }
    }
    // Only one concentration spell can be kept up: the one that adds the most.
    let reserveSlot = false;
    const concentrating = concentrationRiders.length > 0;
    if (concentrationRiders.length > 0) {
      concentrationRiders.sort((a, b) => b.source.standard - a.source.standard);
      const { source, free } = concentrationRiders[0];
      riders.push({ ...source, detail: `${source.detail}; cast as a bonus action in round 1${free ? " (a free cast)" : " with your smallest spell slot"} and kept up by concentration` });
      reserveSlot = !free;
    }
    if (forgoAdvantage) riders.push({ label: forgoAdvantage.match.feature.name, detail: forgoAdvantage.detail, hint: forgoAdvantage.match.rule.status === "modeled" ? forgoAdvantage.match.rule.hint : undefined, from: forgoAdvantage.match.feature.source, standard: forgoAdvantage.value, perRound: forgoAdvantage.value, opening: forgoAdvantage.value });

    const ridersTotal = riders.reduce((t, x) => t + x.standard, 0);
    const sneak = breakdown && routine ? sneakExpected(c, best?.attack, breakdown.hitChance, routine.attacks) : 0;
    const standard = attackDamage + sneak + ridersTotal;

    return { best, routine, attackDamage, breakdown, core, riders, limited, reserveSlot, concentrating, sneak, ridersTotal, standard, advantageFrom };
  };

  // Compare the strongest few candidates on their full totals (a cantrip can beat a weapon until the weapon's riders are added), then redo the winner with the DM's overrides.
  let chosen = analyze(candidates[0], undefined);
  for (const candidate of candidates.slice(1, 8)) {
    const trial = analyze(candidate, undefined);
    if (trial.standard > chosen.standard + 1e-9) chosen = trial;
  }
  const { best, routine, attackDamage, breakdown, core, riders, limited, reserveSlot, concentrating, sneak, standard, advantageFrom } = analyze(chosen.best, setup?.attack);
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
  const attacks = core?.attacks ?? 1;

  const current = schedule(c, ctx, mode, standard, attackDamage, hitChance, attacks, limited, reserveSlot, concentrating);
  let currentSchedule = current.values;
  const fullSchedule = schedule(c, ctx, "rested", standard, attackDamage, hitChance, attacks, limited, reserveSlot, concentrating).values;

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
  if (routine && breakdown) {
    const dice = diceAverage(routine.diceCount, routine.dieSides);
    sources.push({
      label: `${routineLabel} ×${routine.attacks}`,
      detail: `${routine.attacks} ${routine.attacks === 1 ? "attack" : "attacks"} × (${Math.round(breakdown.hitChance * 100)}% to hit AC ${Math.round(ctx.armorClass)} × ${Math.round((dice + routine.modifier) * 10) / 10} per hit + ${Math.round(breakdown.critChance * 100)}% crit × ${Math.round(dice * 10) / 10} extra dice)${routine.advantage === "advantage" && advantageFrom.length > 0 ? `, rolled with advantage (${advantageFrom.join(", ")})` : ""}`,
      standard: attackDamage,
      perRound: attackDamage,
      opening: attackDamage,
    });
    if (sneak > 1e-9) {
      sources.push({ label: "Sneak Attack", detail: `${Math.ceil(c.level / 2)}d6 once per turn, when at least one attack hits`, standard: sneak, perRound: sneak, opening: sneak });
    }
    sources.push(...riders);
  } else if (best && core) {
    // A saving-throw cantrip: no attack roll, so the row is the damage times the chance the target fails.
    sources.push({ label: routineLabel, detail: `Saving-throw cantrip: its damage × ${Math.round(core.hit * 100)}% that the target fails its save`, standard: attackDamage, perRound: attackDamage, opening: attackDamage });
    sources.push(...riders);
  }
  const byLabel = new Map<string, { rounds: number; total: number; first: number; detail?: string; hint?: string; from?: string }>();
  for (const pick of current.picks) {
    if (pick.round >= len && pick.round !== 0) continue;
    const entry = byLabel.get(pick.label) ?? { rounds: 0, total: 0, first: 0 };
    if (pick.round < len) {
      entry.rounds += 1;
      entry.total += pick.gain;
    }
    if (pick.round === 0) entry.first += pick.gain;
    entry.detail ??= pick.detail;
    entry.hint ??= pick.hint;
    entry.from ??= pick.from;
    byLabel.set(pick.label, entry);
  }
  for (const [label, entry] of byLabel) {
    const isSurge = label === "Action Surge";
    sources.push({
      label,
      detail: entry.detail ?? (isSurge ? "A second Attack action in round 1" : `Replaces the basic attack in ${entry.rounds} of the ${len} target ${len === 1 ? "round" : "rounds"}; counted as the extra over the basic attack`),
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
