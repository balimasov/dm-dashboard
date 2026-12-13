import type { AttackRoutine } from "../attackRoutine";
import { routineBreakdown } from "../attackRoutine";
import type { ChanceStep, DamageContext, DamageFigure, DamageSource, DamageTerms, TimesUnit } from "../damageContext";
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

// ---------------------------------------------------------------------------
// Explanations: the working behind a figure, in the same words as the row's own Chance / Damage / Times lines

const avg = (n: number) => `${r1(n)}`;

/** The "To hit" figure of a row: the whole chain multiplied (a recharge is availability, not a roll), or `null` when nothing is rolled. */
export function toHitPercent(chain: ChanceStep[]): number | null {
  const rolled = chain.filter((s) => s.kind !== "recharge");
  return rolled.length === 0 ? null : Math.round(chanceProduct(rolled) * 100);
}

/** What a hint shows: a title and the lines of working. No prose on top — the figure explains itself through its parts. */
export interface Explanation {
  title: string;
  lines: string[];
}

/** The steps exactly as the row's Chance line writes them, and the product when there is more than one. */
export function toHitExplain(terms: DamageTerms): Explanation {
  const lines = chanceLines(terms.chance).map((l) => `${l.pct}% ${l.text}`);
  const rolled = terms.chance.filter((s) => s.kind !== "recharge");
  if (rolled.length > 1) lines.push(`${rolled.map((s) => `${s.pct}%`).join(" × ")} = ${toHitPercent(terms.chance)}%`);
  return { title: "To hit", lines };
}

/** Expected damage of one use, from the terms alone — the same parts the row lists (chance × damage × times, crit and targets included). */
function expectedOf(terms: DamageTerms): number {
  const { damage, times: t } = terms;
  if (damage.kind === "none") return 0;
  if (damage.kind === "parts") return damage.parts.reduce((sum, p) => sum + p.average, 0);
  const attack = terms.chance.find((s): s is Extract<ChanceStep, { kind: "attack" }> => s.kind === "attack");
  const save = terms.chance.find((s): s is Extract<ChanceStep, { kind: "save" }> => s.kind === "save");
  const others = chanceProduct(terms.chance.filter((s) => s.kind !== "attack" && s.kind !== "save"));
  let one = damage.average;
  if (attack) one = (attack.pct / 100) * damage.average + (attack.crit / 100) * (damage.critExtra ?? 0);
  else if (save) one = (save.pct / 100) * damage.average + (damage.onSave === "half" ? ((100 - save.pct) / 100) * (damage.average / 2) : 0);
  const adjust = (damage.adjust ?? []).reduce((sum, a) => sum + a.value, 0);
  return others * one * t.count * (t.targets ?? 1) + adjust;
}

/** The working of one use, as lines: chance × damage × times — the same parts the row lists under its name. */
function workingOf(terms: DamageTerms): string[] {
  const { damage, times: t } = terms;
  if (damage.kind === "none") return [damage.reason];
  if (damage.kind === "parts") return damage.parts.map((p) => `${p.label}: ${avg(p.average)}`);
  const attack = terms.chance.find((s): s is Extract<ChanceStep, { kind: "attack" }> => s.kind === "attack");
  const save = terms.chance.find((s): s is Extract<ChanceStep, { kind: "save" }> => s.kind === "save");
  const others = terms.chance.filter((s) => s.kind !== "attack" && s.kind !== "recharge" && s !== save);
  const before = others.length > 0 ? `${others.map((s) => `${s.pct}%`).join(" × ")} × ` : "";
  let one: string;
  if (attack) one = `${before}(${attack.pct}% to hit × ${avg(damage.average)}${attack.crit > 0 && damage.critExtra ? ` + ${attack.crit}% crit × ${avg(damage.critExtra)}` : ""})`;
  else if (save) one = `${before}(${save.pct}% fail × ${avg(damage.average)}${damage.onSave === "half" ? ` + ${100 - save.pct}% success × ${avg(damage.average / 2)}` : ""})`;
  else one = `${before}${avg(damage.average)}`;
  const count = t.count > 1 ? `${t.count} × ` : "";
  const targets = t.targets !== undefined && t.targets > 1 ? ` × ${t.targets} targets` : "";
  const adjust = (damage.adjust ?? []).filter((a) => a.value).map((a) => ` ${a.value > 0 ? "+" : "−"} ${avg(Math.abs(a.value))} (${a.label})`).join("");
  return [`${count}${one}${targets}${adjust}`];
}

/** Why a row shows the number it shows in the basic, average-round or burst column — always as a sum, built from the row's own terms. */
export function figureExplain(source: DamageSource, figure: "standard" | "perRound" | "opening"): Explanation {
  const value = source[figure];
  const title = figure === "standard" ? "Dmg · basic" : figure === "perRound" ? "Dmg · avg round" : "Dmg · burst";
  const terms = source.terms;
  const working = terms ? workingOf(terms) : [];
  const last = (line: string) => (working.length === 1 ? `${working[0]} ${line}` : line);
  if (figure === "standard") {
    if (value === 0) return { title, lines: ["Not in the basic turn: it costs a limited resource or a recharge"] };
    return { title, lines: working.length === 1 ? [`${working[0]} ≈ ${avg(value)}`] : [...working, `≈ ${avg(value)}`] };
  }
  if (value === 0) return { title, lines: [figure === "perRound" ? "Not used in the rounds the forecast covers" : "Not used in round 1"] };
  const rounds = terms?.times.rounds;
  if (figure === "perRound") {
    if (rounds && rounds.used > 0 && terms) {
      const gain = (value * rounds.of) / rounds.used;
      const perUse = expectedOf(terms);
      const lines = [...working, `one use ≈ ${avg(perUse)}`];
      if (source.economy === "action" && perUse > gain + 0.05) lines.push(`minus the attack it replaces ≈ ${avg(perUse - gain)} → +${avg(gain)}`);
      lines.push(`+${avg(gain)} × ${rounds.used} of ${rounds.of} rounds ÷ ${rounds.of} ≈ ${avg(value)}`);
      return { title, lines };
    }
    if (Math.abs(value - source.standard) < 0.05) return { title, lines: [...working, `every round ≈ ${avg(value)}`] };
    return { title, lines: [...working, ...(terms ? [`one use ≈ ${avg(expectedOf(terms))}`] : []), `limited uses spread over the rounds it is used in ≈ ${avg(value)}`] };
  }
  if (Math.abs(value - source.standard) < 0.05) return { title, lines: [last(`in round 1 ≈ ${avg(value)}`)] };
  return { title, lines: [...working, `used in round 1 → +${avg(value)}`] };
}
