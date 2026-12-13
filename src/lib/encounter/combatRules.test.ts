import { describe, expect, test } from "vitest";
import { demoCharacters } from "@/lib/mockData";
import { COMBAT_RULES, findRule, matchRules, rulesetOf } from "./combatRules";
import { expectedBestOfTwo } from "./dice";
import { makeCharacter, makeFeature } from "./encounterTestUtils";

describe("rulesetOf", () => {
  test("a synced ruleset wins", () => {
    expect(rulesetOf({ ruleset: "2014", features: [makeFeature("Weapon Mastery")] })).toBe("2014");
  });
  test("without one, a feature only the 2024 books have gives it away; otherwise 2014 (for which there are no rules)", () => {
    expect(rulesetOf({ features: [makeFeature("Weapon Mastery")] })).toBe("2024");
    expect(rulesetOf({ features: [makeFeature("Core Barbarian Traits")] })).toBe("2024");
    expect(rulesetOf({ features: [makeFeature("Rage")] })).toBe("2014");
  });
});

describe("catalog", () => {
  test("rules are found by name and ruleset; families by pattern", () => {
    expect(findRule("Frenzy", "2024")?.status).toBe("modeled");
    expect(findRule("Frenzy", "2014")).toBeUndefined();
    expect(findRule("Cleave (Greataxe)", "2024")?.status).toBe("positional");
    expect(findRule("Darkvision", "2024")?.status).toBe("ignored");
  });

  test("every modeled rule has a hint for the player", () => {
    for (const rule of COMBAT_RULES) if (rule.status === "modeled") expect(rule.hint.length).toBeGreaterThan(10);
  });

  test("Ragnar's features are matched", () => {
    const ragnar = demoCharacters.find((c) => c.name.startsWith("Ragnar"))!;
    const names = matchRules(ragnar).map((m) => m.feature.name);
    expect(names).toEqual(expect.arrayContaining(["Reckless Attack", "Frenzy", "Heavy Weapon Mastery", "Savage Attacker", "Hew"]));
  });

  test("a character with no known features matches nothing", () => {
    expect(matchRules(makeCharacter({ features: [] }))).toEqual([]);
  });
});

describe("expectedBestOfTwo", () => {
  test("one d12: (n+1)(4n-1)/(6n) = 8.49", () => {
    expect(expectedBestOfTwo(1, 12)).toBeCloseTo(8.4861, 3);
  });
  test("one d6 is 4.47 and the better of two is always above the single average", () => {
    expect(expectedBestOfTwo(1, 6)).toBeCloseTo(4.4722, 3);
    expect(expectedBestOfTwo(2, 6)).toBeGreaterThan(7);
  });
});
