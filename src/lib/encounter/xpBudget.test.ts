import { describe, expect, test } from "vitest";
import { XP_BUDGET_PER_CHARACTER, XP_BY_CR, crValue, difficultyFor, normalizeCr, partyXpBudget, ratingFor, targetBudget } from "./xpBudget";

describe("partyXpBudget", () => {
  test("sums the per-character budgets", () => {
    expect(partyXpBudget([5, 5, 5, 5])).toEqual({ low: 2000, moderate: 3000, high: 4400 });
  });

  test("mixed levels add up row by row", () => {
    expect(partyXpBudget([3, 4])).toEqual({ low: 400, moderate: 600, high: 900 });
  });

  test("levels outside 1-20 contribute nothing", () => {
    expect(partyXpBudget([0, 21])).toEqual({ low: 0, moderate: 0, high: 0 });
  });

  test("every level 1-20 is present and rises monotonically", () => {
    for (let level = 1; level < 20; level++) {
      const row = XP_BUDGET_PER_CHARACTER[level];
      const next = XP_BUDGET_PER_CHARACTER[level + 1];
      expect(row[0]).toBeLessThan(row[1]);
      expect(row[1]).toBeLessThan(row[2]);
      expect(next[2]).toBeGreaterThan(row[2]);
    }
  });
});

describe("difficultyFor", () => {
  const budget = { low: 2000, moderate: 3000, high: 4400 };
  test("at or under each budget", () => {
    expect(difficultyFor(2000, budget)).toBe("Low");
    expect(difficultyFor(2450, budget)).toBe("Moderate");
    expect(difficultyFor(3000, budget)).toBe("Moderate");
    expect(difficultyFor(4400, budget)).toBe("High");
  });
  test("past High is Above High", () => {
    expect(difficultyFor(4401, budget)).toBe("Above High");
  });
});

describe("normalizeCr", () => {
  test("reads the plain forms", () => {
    expect(normalizeCr("1/4")).toBe("1/4");
    expect(normalizeCr("2")).toBe("2");
  });
  test("tolerates trailing XP text and decimals", () => {
    expect(normalizeCr("5 (1,800 XP)")).toBe("5");
    expect(normalizeCr("0.5")).toBe("1/2");
  });
  test("unknown text is undefined", () => {
    expect(normalizeCr("None")).toBeUndefined();
    expect(normalizeCr(undefined)).toBeUndefined();
    expect(normalizeCr("99")).toBeUndefined();
  });
});


describe("DMG 2024 acceptance figures", () => {
  const fiveAtLevel5 = partyXpBudget([5, 5, 5, 5, 5]);

  test("five level-5 characters", () => {
    expect(fiveAtLevel5).toEqual({ low: 2500, moderate: 3750, high: 5500 });
  });

  test("a mixed party of levels 6, 7, 7, 7 and 8", () => {
    expect(partyXpBudget([6, 7, 7, 7, 8])).toEqual({ low: 3850, moderate: 6600, high: 8600 });
  });

  test.each([
    [2000, "Low"],
    [2500, "Low"],
    [2525, "Moderate"],
    [3750, "Moderate"],
    [3775, "High"],
    [5500, "High"],
    [5525, "Above High"],
    [6600, "Above High"],
  ])("%i XP rates %s", (xp, expected) => {
    expect(difficultyFor(xp, fiveAtLevel5)).toBe(expected);
  });

  test("XP sums from the CR table: 3 × CR 5, and 2 × CR 4 + 3 × CR 2", () => {
    expect(3 * XP_BY_CR["5"]).toBe(5400);
    expect(2 * XP_BY_CR["4"] + 3 * XP_BY_CR["2"]).toBe(3550);
  });

  test("a 120% multiplier moves only the target: High × 120% = 6600", () => {
    const target = targetBudget(6600, fiveAtLevel5, "high", 120);
    expect(target).toEqual({ value: 6600, utilization: 100, remaining: 0, exceeded: 0 });
    expect(difficultyFor(6600, fiveAtLevel5)).toBe("Above High");
  });

  test("remaining and exceeded budget", () => {
    expect(targetBudget(2000, fiveAtLevel5, "low", 100)).toMatchObject({ remaining: 500, exceeded: 0, utilization: 80 });
    expect(targetBudget(3000, fiveAtLevel5, "low", 100)).toMatchObject({ remaining: 0, exceeded: 500 });
  });

  test("no budget never divides by zero", () => {
    expect(targetBudget(500, { low: 0, moderate: 0, high: 0 }, "high", 100)).toEqual({ value: 0, utilization: 0, remaining: 0, exceeded: 500 });
  });
});

describe("ratingFor", () => {
  const budget = { low: 2500, moderate: 3750, high: 5500 };
  test("no characters, no enemies", () => {
    expect(ratingFor(0, { low: 0, moderate: 0, high: 0 }, 0, 3)).toBe("No Party");
    expect(ratingFor(0, budget, 5, 0)).toBe("No Encounter");
  });
  test("enemies worth 0 XP are still an encounter", () => {
    expect(ratingFor(0, budget, 5, 2)).toBe("Low");
  });
});

describe("crValue", () => {
  test("fractions and integers", () => {
    expect(crValue("1/4")).toBe(0.25);
    expect(crValue("7")).toBe(7);
    expect(crValue(undefined)).toBeUndefined();
  });
});
