import { describe, expect, test } from "vitest";
import { averageDamage, diceAverage, parseDamage } from "./dice";

describe("parseDamage", () => {
  test("reads a dice group with a flat bonus", () => {
    expect(parseDamage("1d12 +4")).toEqual({ diceCount: 1, dieSides: 12, modifier: 4 });
    expect(parseDamage("2d6+3")).toEqual({ diceCount: 2, dieSides: 6, modifier: 3 });
  });

  test("handles spaced and negative modifiers", () => {
    expect(parseDamage("1d4 + 1")).toEqual({ diceCount: 1, dieSides: 4, modifier: 1 });
    expect(parseDamage("1d4 -1")).toEqual({ diceCount: 1, dieSides: 4, modifier: -1 });
  });

  test("a plain number is flat damage (Unarmed Strike)", () => {
    expect(parseDamage("3")).toEqual({ diceCount: 0, dieSides: 0, modifier: 3 });
  });

  test("folds extra dice groups into the modifier as their average", () => {
    expect(parseDamage("1d8 + 2d6 + 3")).toEqual({ diceCount: 1, dieSides: 8, modifier: 10 });
  });

  test("ignores trailing words such as the damage type", () => {
    expect(parseDamage("2d6 +4 slashing")).toEqual({ diceCount: 2, dieSides: 6, modifier: 4 });
  });

  test("returns null when there is nothing numeric", () => {
    expect(parseDamage("")).toBeNull();
    expect(parseDamage(undefined)).toBeNull();
    expect(parseDamage("Buff")).toBeNull();
  });
});

describe("averages", () => {
  test("diceAverage", () => {
    expect(diceAverage(2, 6)).toBe(7);
    expect(diceAverage(1, 12)).toBe(6.5);
  });

  test("averageDamage adds the modifier", () => {
    expect(averageDamage({ diceCount: 1, dieSides: 12, modifier: 4 })).toBe(10.5);
  });
});
