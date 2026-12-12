import { describe, expect, test } from "vitest";
import { XP_BUDGET_PER_CHARACTER, difficultyFor, normalizeCr, partyXpBudget } from "./xpBudget";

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
