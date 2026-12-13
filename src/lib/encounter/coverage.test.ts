import { describe, expect, test } from "vitest";
import { featureCoverage, mentionsDamage } from "./coverage";
import { makeCharacter, makeFeature } from "./encounterTestUtils";
import { parseDdbCharacter } from "@/lib/ddbParser";
import type { Character } from "@/lib/types";
import fs from "node:fs";
import path from "node:path";

describe("featureCoverage", () => {
  test("a feature with no damage wording is triaged on its own; one that mentions damage waits for a rule", () => {
    expect(mentionsDamage("You can speak with beasts.")).toBe(false);
    expect(mentionsDamage("Deal an extra 1d8 radiant damage")).toBe(true);
    const c = makeCharacter({
      ruleset: "2024",
      features: [
        { ...makeFeature("Beast Speech"), description: "You can speak with beasts." },
        { ...makeFeature("Mystery Strike"), description: "Once a turn you deal extra damage." },
        { ...makeFeature("Blazing Burst"), damage: { dice: "4d6", type: "fire", saveAbility: "dex" } },
        makeFeature("Darkvision"),
      ],
    });
    const r = featureCoverage(c);
    expect(r.total).toBe(4);
    expect(r.noDamage).toBe(1);
    expect(r.unknown).toEqual(["Mystery Strike"]);
    expect(r.active).toEqual(["Blazing Burst (4d6 fire, DEX save)"]);
    expect(r.ignored + r.noDamage + r.counted + r.notCounted + r.active.length + r.unknown.length).toBe(r.total);
  });
});

describe("D&D Beyond actions carry typed damage", () => {
  test("a rogue's Sneak Attack keeps its level-resolved dice", () => {
    const dir = path.join(__dirname, "../__fixtures__");
    const raw = JSON.parse(fs.readFileSync(path.join(dir, "rogue-arcane-trickster-20.json"), "utf8"));
    const c = parseDdbCharacter(raw, { id: "x", campaignId: "x", name: "" } as unknown as Character);
    const sneak = c.features.find((f) => f.name === "Sneak Attack");
    expect(sneak?.damage?.dice).toBe("10d6");
  });
});

describe("coverage over the real sheets", () => {
  test("every feature lands in exactly one bucket for every fixture", () => {
    const dir = path.join(__dirname, "../__fixtures__");
    let total = 0, resolved = 0;
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
      if (!raw?.data) continue;
      const c = parseDdbCharacter(raw, { id: "x", campaignId: "x", name: "" } as unknown as Character);
      const r = featureCoverage(c);
      expect(r.counted + r.notCounted + r.ignored + r.noDamage + r.active.length + r.unknown.length).toBe(r.total);
      total += r.total;
      resolved += r.total - r.unknown.length - r.active.length;
    }
    expect(total).toBeGreaterThan(100);
    expect(resolved / total).toBeGreaterThan(0.6);
  });
});
