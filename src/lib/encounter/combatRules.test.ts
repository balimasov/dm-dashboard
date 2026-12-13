import { describe, expect, test } from "vitest";
import { demoCharacters } from "@/lib/mockData";
import { COMBAT_RULES, findRule, matchRules, rulesetOf } from "./combatRules";
import { expectedBestOfTwo } from "./dice";
import { makeCharacter, makeFeature, makeSpell } from "./encounterTestUtils";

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

  test("spell riders are looked up as spells, in either ruleset; ’ and ' are the same letter", () => {
    expect(findRule("Hex", "2014", "spell")?.status).toBe("modeled");
    expect(findRule("Hunter’s Mark", "2024", "spell")?.status).toBe("modeled");
    expect(findRule("Hex", "2024", "feature")).toBeUndefined();
  });

  test("the same feature name can carry a different rule per rulebook (Great Weapon Fighting)", () => {
    const kind = (ruleset: "2014" | "2024") => {
      const rule = findRule("Great Weapon Fighting", ruleset);
      return rule?.status === "modeled" ? rule.effect.kind : undefined;
    };
    expect(kind("2014")).toBe("weaponDieRerollLow");
    expect(kind("2024")).toBe("weaponDieFloor");
  });

  test("a known spell is matched like a feature; a name is matched once", () => {
    const c = makeCharacter({ ruleset: "2024", features: [makeFeature("Slow Fall"), makeFeature("Slow Fall")], knownSpells: [makeSpell({ name: "Hex", level: 1 })] });
    const matched = matchRules(c).map((m) => m.feature.name);
    expect(matched).toContain("Hex");
    expect(matched.filter((n) => n === "Slow Fall")).toHaveLength(1);
  });

  test("Slow Fall is not the Slow weapon mastery", () => {
    expect(findRule("Slow Fall", "2024")?.status).toBe("ignored");
    expect(findRule("Slow (Club)", "2024")?.status).toBe("positional");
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
