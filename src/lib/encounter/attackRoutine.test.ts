import { describe, expect, test } from "vitest";
import { AttackRoutine, applyRoutineOverride, routineBreakdown, routineDamage } from "./attackRoutine";

// The worked example from the design review: two attacks, +8 to hit, 2d6+5 each, against AC 16.
const example: AttackRoutine = { attacks: 2, attackBonus: 8, diceCount: 2, dieSides: 6, modifier: 5, advantage: "normal" };

describe("routineBreakdown", () => {
  test("matches the worked example: 65% to hit, 5% crit, 24 if all hit, 16.3 expected", () => {
    const result = routineBreakdown(example, 16);
    expect(result.hitChance).toBeCloseTo(0.65, 5);
    expect(result.critChance).toBeCloseTo(0.05, 5);
    expect(result.damageIfAllHit).toBe(24);
    expect(result.expectedDamage).toBeCloseTo(16.3, 5);
  });

  test("a natural 20 always hits and a natural 1 always misses", () => {
    expect(routineBreakdown({ ...example, attackBonus: -5 }, 30).hitChance).toBeCloseTo(0.05, 5);
    expect(routineBreakdown({ ...example, attackBonus: 30 }, 5).hitChance).toBeCloseTo(0.95, 5);
  });

  test("advantage raises and disadvantage lowers the hit and crit chances", () => {
    const normal = routineBreakdown(example, 16);
    const adv = routineBreakdown({ ...example, advantage: "advantage" }, 16);
    const dis = routineBreakdown({ ...example, advantage: "disadvantage" }, 16);
    expect(adv.hitChance).toBeCloseTo(1 - 0.35 ** 2, 5);
    expect(dis.hitChance).toBeCloseTo(0.65 ** 2, 5);
    expect(adv.expectedDamage).toBeGreaterThan(normal.expectedDamage);
    expect(dis.expectedDamage).toBeLessThan(normal.expectedDamage);
  });

  test("routineDamage is the expected damage", () => {
    expect(routineDamage(example, 16)).toBeCloseTo(16.3, 5);
  });
});

describe("applyRoutineOverride", () => {
  test("only the provided fields change", () => {
    const next = applyRoutineOverride(example, { attackBonus: 10, advantage: "advantage" });
    expect(next).toEqual({ ...example, attackBonus: 10, advantage: "advantage" });
  });

  test("no override returns the routine itself", () => {
    expect(applyRoutineOverride(example, undefined)).toBe(example);
  });
});
