import type { AttackRoutine } from "../attackRoutine";
import { routineBreakdown } from "../attackRoutine";
import type { ChanceStep, DamageContext, DamageFigure, DamageTerms, TimesUnit } from "../damageContext";
import { diceAverage } from "../dice";

/**
 * Builders and text for `DamageTerms`: the one place that knows how a chance, a damage and a number of times are written. Every row of the
 * damage table is built from these, so a weapon, a spell, a feature, an item and a creature's action all read the same way.
 */

export const r1 = (n: number) => Math.round(n * 10) / 10;
const whole = (p: number) => Math.round(p * 100);

/** "2d10", "1d6 + 6", "1d4 − 1" — or just the number when there are no dice. */
export function diceText(diceCount: number, dieSides: number, modifier: number): string {
  if (diceCount <= 0) return `${r1(modifier)}`;
  return `${diceCount}d${dieSides}${modifier ? ` ${modifier > 0 ? "+" : "−"} ${r1(Math.abs(modifier))}` : ""}`;
}

/** An attack roll against the average AC. */
export function attackStep(routine: AttackRoutine, ctx: DamageContext, withCrit = true): ChanceStep {
  const b = routineBreakdown(routine, ctx.armorClass);
  return {
    kind: "attack",
    bonus: routine.attackBonus,
    ac: Math.round(ctx.armorClass),
    adv: routine.advantage === "normal" ? undefined : routine.advantage,
    pct: whole(b.hitChance),
    crit: withCrit ? whole(b.critChance) : 0,
  };
}

/** "At least one of `of` attacks hits" (or crits), as a step. A single attack needs no trigger of its own. */
export function triggerStep(need: "hit" | "crit", of: number, probability: number): ChanceStep {
  return { kind: "trigger", need, of, pct: whole(probability) };
}

export function saveStep(ability: string, dc: number, ctx: DamageContext, failChance: number): ChanceStep {
  return { kind: "save", ability: ability.toUpperCase(), dc, bonus: Math.round(ctx.saveBonus(ability as never) * 10) / 10, pct: whole(failChance) };
}

export function inheritStep(from: string, probability: number): ChanceStep {
  return { kind: "inherit", from, pct: whole(probability) };
}

/** The chain's overall chance, 0–1. */
export function chanceProduct(chain: ChanceStep[]): number {
  // A recharge step is how often the ability is available, not a roll, so it is not part of the chance of one use.
  return chain.filter((step) => step.kind !== "recharge").reduce((p, step) => p * (step.pct / 100), 1);
}

export function diceFigure(dice: string, average: number, extra: Partial<Extract<DamageFigure, { kind: "dice" }>> = {}): DamageFigure {
  return { kind: "dice", dice, average: r1(average), ...extra };
}

/** Dice figure for a damage expression of `count`d`sides` + `modifier`; a crit adds the dice once more. */
export function weaponFigure(diceCount: number, dieSides: number, modifier: number, type?: string, crit = true): DamageFigure {
  const dice = diceAverage(diceCount, dieSides);
  return diceFigure(diceText(diceCount, dieSides, modifier), dice + modifier, { type, ...(crit && diceCount > 0 ? { critExtra: r1(dice) } : {}) });
}

export function times(count: number, per: TimesUnit, extra: Partial<DamageTerms["times"]> = {}): DamageTerms["times"] {
  return { count, per, ...extra };
}

// ---------------------------------------------------------------------------
// Text

export interface ChanceLine {
  pct: number;
  text: string;
}

export function chanceLines(chain: ChanceStep[]): ChanceLine[] {
  return chain.map((step): ChanceLine => {
    switch (step.kind) {
      case "trigger":
        return { pct: step.pct, text: step.of === 1 ? (step.need === "crit" ? "the attack crits" : "the attack hits") : step.need === "crit" ? `one of ${step.of} attacks crits` : `at least one of ${step.of} attacks hits` };
      case "attack": {
        const adv = step.adv === "advantage" ? (step.advFrom && step.advFrom.length > 0 ? `, advantage from ${step.advFrom.join(", ")}` : ", advantage") : step.adv === "disadvantage" ? ", disadvantage" : "";
        return { pct: step.pct, text: `attack ${step.bonus >= 0 ? "+" : ""}${step.bonus} vs AC ${step.ac} (avg)${adv}${step.crit > 0 ? `, crit ${step.crit}%` : ""}` };
      }
      case "save":
        return { pct: step.pct, text: `target fails DC ${step.dc} ${step.ability} (avg save ${step.bonus >= 0 ? "+" : ""}${step.bonus})` };
      case "inherit":
        return { pct: step.pct, text: `as the ${step.from}` };
      case "recharge":
        return { pct: step.pct, text: "recharged (used in round 1, then when it recharges)" };
    }
  });
}

export function damageText(figure: DamageFigure): string {
  if (figure.kind === "dice") return /\d/.test(figure.dice) && /d\d/.test(figure.dice) ? `${figure.dice} = ${figure.average}` : `${figure.average}`;
  if (figure.kind === "parts") return figure.parts.map((p) => `${p.label} ${r1(p.average)}`).join(" / ");
  return figure.reason;
}

const UNIT_TEXT: Record<TimesUnit, string> = {
  "attack action": "per Attack action",
  "bonus action": "per bonus action",
  turn: "per turn",
  hit: "per hit",
  crit: "per crit",
  cast: "per cast",
  round: "per round",
  use: "per use",
};

export function timesText(t: DamageTerms["times"]): string {
  return `${t.count} × ${UNIT_TEXT[t.per]}`;
}

/** The extras of the Damage part, as chips: `tone: "crit"` is the one drawn in its own colour. */
export function damageChips(figure: DamageFigure): Array<{ label: string; tone?: "crit" }> {
  if (figure.kind !== "dice") return [];
  const out: Array<{ label: string; tone?: "crit" }> = [];
  if (figure.critExtra) out.push({ label: `crit +${r1(figure.critExtra)}`, tone: "crit" });
  if (figure.onSave) out.push({ label: figure.onSave === "half" ? "half on a save" : "nothing on a save" });
  for (const a of figure.adjust ?? []) if (a.value) out.push({ label: `${r1(a.value)} ${a.label}` });
  return out;
}

export function timesChips(t: DamageTerms["times"]): string[] {
  const out: string[] = [];
  if (t.targets !== undefined) out.push(`${t.targets} ${t.targets === 1 ? "target" : "targets"}`);
  if (t.uses) out.push(t.uses.max !== undefined ? `${t.uses.left} of ${t.uses.max} uses` : `${t.uses.left} ${t.uses.left === 1 ? "use" : "uses"}`);
  if (t.rounds) out.push(`${t.rounds.used} of the ${t.rounds.of} target rounds`);
  for (const tag of t.tags ?? []) out.push({ concentration: "concentration", legendary: "legendary", lair: "lair", "one slot": "one slot", "free cast": "free cast", carried: "carried" }[tag]);
  return out;
}

// ---------------------------------------------------------------------------
// Terms of an option (see `core/options.ts`)
