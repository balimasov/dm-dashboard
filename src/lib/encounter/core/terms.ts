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
// Explanations: the plain words behind a figure, built from the same terms the row shows

const pctText = (p: number) => `${Math.round(p)}%`;

/** One sentence on how a step's percentage comes about. */
export function chanceExplain(step: ChanceStep): string {
  switch (step.kind) {
    case "attack": {
      const need = Math.min(20, Math.max(2, step.ac - step.bonus));
      const base = Math.min(95, Math.max(5, (21 - need) * 5));
      const adv = step.adv === "advantage" ? ` With advantage (two d20, the higher counts) that rises to ${pctText(step.pct)}.` : step.adv === "disadvantage" ? ` With disadvantage (two d20, the lower counts) it drops to ${pctText(step.pct)}.` : "";
      return `d20 + ${step.bonus} against the average AC ${step.ac} of the other side: it needs a ${need}+ on the die, ${pctText(base)} of the time. A natural 20 always hits, a natural 1 always misses.${adv}${step.crit > 0 ? ` Chance of a critical hit: ${pctText(step.crit)}.` : ""}`;
    }
    case "save":
      return `The target rolls d20 + ${step.bonus} (the average ${step.ability} save of the other side) against DC ${step.dc}, and fails ${pctText(step.pct)} of the time.`;
    case "trigger":
      return `Needs ${step.need === "crit" ? "a critical hit" : "a hit"} on at least one of ${step.of} ${step.of === 1 ? "attack" : "attacks"}: 1 − (1 − chance of one)^${step.of} = ${pctText(step.pct)}.`;
    case "inherit":
      return `Rides on the ${step.from}: it lands whenever that does (${pctText(step.pct)}).`;
    case "recharge":
      return `A recharge ability: used in round 1, then in ${pctText(step.pct)} of the later rounds.`;
  }
}

/** The "To hit" figure of a row: the whole chain multiplied (a recharge is availability, not a roll), or `null` when nothing is rolled. */
export function toHitPercent(chain: ChanceStep[]): number | null {
  const rolled = chain.filter((s) => s.kind !== "recharge");
  return rolled.length === 0 ? null : Math.round(chanceProduct(rolled) * 100);
}

/** The explanation shown on hover: a title, one summary sentence and a few lines of working. */
export interface Explanation {
  title: string;
  summary: string;
  lines: string[];
}

export function toHitExplain(terms: DamageTerms): Explanation {
  const rolled = terms.chance.filter((s) => s.kind !== "recharge");
  const lines = terms.chance.map((s) => `${s.kind === "attack" || s.kind === "save" || s.kind === "trigger" || s.kind === "inherit" || s.kind === "recharge" ? `${s.pct}% ` : ""}${chanceExplain(s)}`);
  if (rolled.length > 1) lines.push(`Together: ${rolled.map((s) => `${s.pct}%`).join(" × ")} = ${toHitPercent(terms.chance)}%`);
  return { title: "To hit", summary: "The chance that this source deals damage at all when it is used.", lines };
}

const avg = (n: number) => `${r1(n)}`;

/** The working of the basic figure, as one line: chance × damage × times — the same parts the row lists under its name. */
function basicWorking(terms: DamageTerms): string[] {
  const { damage, times: t } = terms;
  if (damage.kind === "none") return [damage.reason];
  if (damage.kind === "parts") return damage.parts.map((p) => `${p.label}: ${avg(p.average)}`);
  const attack = terms.chance.find((s): s is Extract<ChanceStep, { kind: "attack" }> => s.kind === "attack");
  const save = terms.chance.find((s): s is Extract<ChanceStep, { kind: "save" }> => s.kind === "save");
  const others = terms.chance.filter((s) => s.kind !== "attack" && s.kind !== "recharge" && s !== save);
  const before = others.length > 0 ? `${others.map((s) => `${s.pct}%`).join(" × ")} × ` : "";
  let one: string;
  if (attack) one = `${before}(${attack.pct}% to hit × ${avg(damage.average)}${attack.crit > 0 && damage.critExtra ? ` + ${attack.crit}% crit × ${avg(damage.critExtra)} extra dice` : ""})`;
  else if (save) one = `${before}(${save.pct}% fail × ${avg(damage.average)}${damage.onSave === "half" ? ` + ${100 - save.pct}% success × ${avg(damage.average / 2)}` : ""})`;
  else one = `${before}${avg(damage.average)}`;
  const count = t.count > 1 ? `${t.count} × ` : "";
  const targets = t.targets !== undefined && t.targets > 1 ? ` × ${t.targets} targets` : "";
  const adjust = (damage.adjust ?? []).filter((a) => a.value).map((a) => ` ${a.value > 0 ? "+" : "−"} ${avg(Math.abs(a.value))} (${a.label})`).join("");
  return [`${count}${one}${targets}${adjust}`];
}

/** Why a row shows the number it shows in the basic, average-round or burst column. */
export function figureExplain(source: DamageSource, figure: "standard" | "perRound" | "opening"): Explanation {
  const value = source[figure];
  if (figure === "standard") {
    if (value === 0) return { title: "Dmg · basic", summary: "Not part of the basic turn: it is paid for with a limited resource or a recharge, so it shows in the average-round and burst figures instead.", lines: [] };
    const working = source.terms ? basicWorking(source.terms) : [];
    return { title: "Dmg · basic", summary: "What this source adds to one ordinary turn, without spells or limited resources.", lines: working.map((l, i) => (i === working.length - 1 && working.length === 1 ? `${l} ≈ ${avg(value)}` : l)) };
  }
  if (figure === "perRound") {
    const rounds = source.terms?.times.rounds;
    if (value === 0) return { title: "Dmg · avg round", summary: "Not used in the rounds the forecast covers.", lines: [] };
    if (rounds && rounds.used > 0) {
      const gain = (value * rounds.of) / rounds.used;
      return { title: "Dmg · avg round", summary: "Averaged over the target rounds. A source paid for with a limited resource is used in some of them only.", lines: [`Used in ${rounds.used} of the ${rounds.of} rounds, adding about ${avg(gain)} each time`, `${avg(gain)} × ${rounds.used} ÷ ${rounds.of} ≈ ${avg(value)}`] };
    }
    if (Math.abs(value - source.standard) < 0.05) return { title: "Dmg · avg round", summary: "It happens every round, so the average round equals the basic figure.", lines: [] };
    return { title: "Dmg · avg round", summary: "Averaged over the target rounds, limited resources spent best-first.", lines: [`≈ ${avg(value)} per round`] };
  }
  if (value === 0) return { title: "Dmg · burst", summary: "Not used in round 1.", lines: [] };
  if (Math.abs(value - source.standard) < 0.05) return { title: "Dmg · burst", summary: "Round 1 with the chosen resources available: nothing extra is spent here, so it equals the basic figure.", lines: [] };
  return { title: "Dmg · burst", summary: "Round 1 with the chosen resources available: this source is spent in the first round.", lines: [`Adds ≈ ${avg(value)} in round 1`] };
}
