import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseDdbCharacter } from "../../ddbParser";
import { Character } from "../../types";
import { characterDamage } from "../characterDamage";
import { DamageContext } from "../damageContext";
import { abilityUses } from "./abilities";

const ctx: DamageContext = { armorClass: 17, saveBonus: () => 3, areaTargets: 3 };
const load = (name: string): Character =>
  parseDdbCharacter(JSON.parse(fs.readFileSync(path.join(__dirname, "../../__fixtures__", `${name}.json`), "utf8")), { id: "x", campaignId: "x", name: "" } as unknown as Character);

describe("active abilities read from D&D Beyond's own dice", () => {
  test("the artificer's dragonborn Breath Weapon becomes a spendable option with a save DC", () => {
    const c = load("lori-artificer");
    const uses = abilityUses(c, "rested", 5);
    const breath = uses.find((u) => u.item.name.startsWith("Breath Weapon"));
    expect(breath).toBeDefined();
    expect(breath!.option.roll.kind).toBe("save");
    expect(breath!.uses).toBeGreaterThan(0);
  });

  test("every standalone ability is booked in the ledger within the action economy", () => {
    for (const name of ["sorcerer-draconic-sorcery-20", "artificer-battle-smith-20", "lori-artificer", "monk-warrior-open-hand-20"]) {
      const d = characterDamage(load(name), ctx, "rested", 5);
      for (const turn of d.ledger ?? []) expect(turn.action.length).toBeLessThanOrEqual(2);
      expect(d.sources.reduce((t, s) => t + s.standard, 0)).toBeCloseTo(d.standard, 5);
    }
  });
});

describe("pooled abilities", () => {
  test("Divine Spark draws on Channel Divinity rather than firing every round", () => {
    const c = load("cleric-life-domain-20");
    const spark = abilityUses(c, "rested", 5).find((u) => u.item.name.includes("Divine Spark"));
    expect(spark).toBeDefined();
    expect(spark!.uses).toBeLessThan(5);
  });
});
