import { describe, expect, it } from "vitest";
import { countRows, defenseLineBudget, splitList } from "./cardClamp";

describe("countRows", () => {
  it("counts distinct tops as rows", () => {
    expect(countRows([0, 0, 0, 32, 32, 64])).toBe(3);
  });
  it("treats no items as zero rows", () => {
    expect(countRows([])).toBe(0);
  });
  it("treats a single row as one", () => {
    expect(countRows([8, 8, 8])).toBe(1);
  });
});

describe("defenseLineBudget", () => {
  it("gives one entry the whole budget", () => {
    expect(defenseLineBudget(1)).toEqual([3]);
  });
  it("gives two entries 2 + 1", () => {
    expect(defenseLineBudget(2)).toEqual([2, 1]);
  });
  it("gives three entries one line each", () => {
    expect(defenseLineBudget(3)).toEqual([1, 1, 1]);
  });
  it("never goes below one line per entry, even past the budget", () => {
    expect(defenseLineBudget(4)).toEqual([1, 1, 1, 1]);
  });
  it("returns nothing for no entries", () => {
    expect(defenseLineBudget(0)).toEqual([]);
  });
  it("respects a custom budget", () => {
    expect(defenseLineBudget(2, 5)).toEqual([3, 2]);
  });
});

describe("splitList", () => {
  it("splits and trims a comma-separated list", () => {
    expect(splitList("Bludgeoning, Piercing ,Slashing")).toEqual(["Bludgeoning", "Piercing", "Slashing"]);
  });
  it("drops empty parts", () => {
    expect(splitList("Fire,, ,Cold,")).toEqual(["Fire", "Cold"]);
  });
  it("returns an empty list for an empty string", () => {
    expect(splitList("")).toEqual([]);
  });
});
