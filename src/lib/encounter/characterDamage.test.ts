import { describe, expect, test } from "vitest";
import { demoCharacters } from "@/lib/mockData";
import { characterDamage, parseHitOrDc, resourcePercent } from "./characterDamage";
import { DamageContext, NEUTRAL_CONTEXT } from "./damageContext";
import { routineDamage } from "./attackRoutine";
import { makeAttack, makeCharacter, makeFeature, makeSpell } from "./encounterTestUtils";

const ctx: DamageContext = { armorClass: 15, saveBonus: () => 2, areaTargets: 3 };

describe("parseHitOrDc", () => {
  test("reads attack bonuses and save DCs", () => {
    expect(parseHitOrDc("+8")).toEqual({ kind: "attack", bonus: 8 });
    expect(parseHitOrDc("DC 16 DEX")).toEqual({ kind: "save", dc: 16, ability: "dex" });
    expect(parseHitOrDc(undefined)).toBeNull();
    expect(parseHitOrDc("Buff")).toBeNull();
  });
});

describe("weapon fighters", () => {
  const fighter = makeCharacter({
    className: "Fighter",
    level: 5,
    attacks: [makeAttack({ name: "Longsword", attackBonus: 7, damage: "1d8 +4" })],
    features: [makeFeature("Extra Attack"), makeFeature("Action Surge")],
  });

  test("Extra Attack doubles the routine and the standard figure matches the routine's expected damage", () => {
    const d = characterDamage(fighter, ctx, "rested", 4);
    expect(d.routine?.attacks).toBe(2);
    expect(d.standard).toBeCloseTo(routineDamage(d.routine!, 15), 5);
  });

  test("Action Surge adds a second attack action to round 1 only", () => {
    const d = characterDamage(fighter, ctx, "rested", 4);
    expect(d.opening).toBeCloseTo(d.standard * 2, 5);
    expect(d.schedule[1]).toBeCloseTo(d.standard, 5);
    expect(d.perRound).toBeCloseTo(d.standard + d.standard / 4, 5);
  });

  test("a spent Action Surge in current mode no longer counts, rested still does", () => {
    const spent = makeCharacter({ ...fighter, resources: [{ id: "r", name: "Action Surge", current: 0, max: 1, recovery: "short-rest" }] });
    expect(characterDamage(spent, ctx, "current", 4).opening).toBeCloseTo(characterDamage(spent, ctx, "current", 4).standard, 5);
    expect(characterDamage(spent, ctx, "rested", 4).opening).toBeCloseTo(characterDamage(spent, ctx, "rested", 4).standard * 2, 5);
  });

  test("a Fighter's attacks per turn rise at level 11 and 20", () => {
    const at = (level: number) => characterDamage({ ...fighter, level }, ctx, "rested", 3).routine?.attacks;
    expect([at(5), at(11), at(20)]).toEqual([2, 3, 4]);
  });

  test("the best weapon is chosen by expected damage", () => {
    const c = makeCharacter({ attacks: [makeAttack({ name: "Dagger", damage: "1d4 +2" }), makeAttack({ id: "a2", name: "Greataxe", damage: "1d12 +4" })] });
    expect(characterDamage(c, ctx, "rested", 3).routineLabel).toBe("Greataxe");
  });

  test("a manual attack correction changes the routine and the standard figure", () => {
    const base = characterDamage(fighter, ctx, "rested", 4);
    const tuned = characterDamage(fighter, ctx, "rested", 4, { included: true, attack: { attackBonus: 12 } });
    expect(tuned.standard).toBeGreaterThan(base.standard);
    expect(tuned.routine?.attackBonus).toBe(12);
  });
});

describe("class features", () => {
  test("Rage adds its bonus to melee hits while uses remain, and not when none are left", () => {
    const barbarian = makeCharacter({
      className: "Barbarian",
      level: 5,
      attacks: [makeAttack({ name: "Greataxe", damage: "1d12 +4" })],
      features: [makeFeature("Rage"), makeFeature("Extra Attack")],
      resources: [{ id: "r", name: "Rage", current: 0, max: 3, recovery: "long-rest" }],
    });
    expect(characterDamage(barbarian, ctx, "rested", 3).routine?.modifier).toBe(6);
    expect(characterDamage(barbarian, ctx, "current", 3).routine?.modifier).toBe(4);
  });

  test("Sneak Attack adds ceil(level/2)d6 weighted by the chance that at least one attack hits", () => {
    const attacks = [makeAttack({ name: "Rapier", attackBonus: 7, damage: "1d8 +4", properties: ["Finesse"] })];
    const plain = characterDamage(makeCharacter({ className: "Rogue", level: 5, attacks }), ctx, "rested", 3);
    const rogue = characterDamage(makeCharacter({ className: "Rogue", level: 5, attacks, features: [makeFeature("Sneak Attack")] }), ctx, "rested", 3);
    const pHit = routineDamageHit(rogue.routine!);
    expect(rogue.standard - plain.standard).toBeCloseTo(10.5 * pHit, 5);
  });

  test("a Monk's Martial Arts adds a bonus-action strike", () => {
    const monk = makeCharacter({ className: "Monk", attacks: [makeAttack({ name: "Unarmed Strike", damage: "1d8 +3" })], features: [makeFeature("Extra Attack")] });
    expect(characterDamage(monk, ctx, "rested", 3).routine?.attacks).toBe(3);
  });
});

function routineDamageHit(routine: NonNullable<ReturnType<typeof characterDamage>["routine"]>): number {
  const base = Math.min(0.95, Math.max(0.05, (21 + routine.attackBonus - 15) / 20));
  return 1 - (1 - base) ** routine.attacks;
}

describe("spellcasters", () => {
  const fireBolt = makeSpell({ name: "Fire Bolt", level: 0, effect: "2d10", effectType: "Fire", hitOrDc: "+7" });
  const fireball = makeSpell({ id: "s2", name: "Fireball", level: 3, effect: "8d6", effectType: "Fire", hitOrDc: "DC 15 DEX", isAreaEffect: true });
  const wizard = makeCharacter({
    className: "Wizard",
    level: 5,
    attacks: [makeAttack({ name: "Dagger", attackBonus: 2, damage: "1d4" })],
    knownSpells: [fireBolt, fireball],
    spellSlots: [{ level: 3, current: 2, max: 2 }],
  });

  test("the best damaging cantrip is the standard routine", () => {
    const d = characterDamage(wizard, ctx, "rested", 4);
    expect(d.routineLabel).toBe("Fire Bolt");
    expect(d.damageTypes).toContain("fire");
  });

  test("slots are spent best-first, one per round, then the standard routine resumes", () => {
    const d = characterDamage(wizard, ctx, "rested", 4);
    expect(d.schedule[0]).toBeGreaterThan(d.standard);
    expect(d.schedule[1]).toBeGreaterThan(d.standard);
    expect(d.schedule[2]).toBeCloseTo(d.standard, 5);
  });

  test("an area save spell is multiplied by the assumed number of targets", () => {
    const single = characterDamage(wizard, { ...ctx, areaTargets: 1 }, "rested", 4);
    const group = characterDamage(wizard, { ...ctx, areaTargets: 3 }, "rested", 4);
    expect(group.opening).toBeGreaterThan(single.opening);
  });

  test("current mode with no slots left falls back to the standard routine; rested keeps the full figure", () => {
    const empty = makeCharacter({ ...wizard, spellSlots: [{ level: 3, current: 0, max: 2 }] });
    const d = characterDamage(empty, ctx, "current", 4);
    expect(d.opening).toBeCloseTo(d.standard, 5);
    expect(d.openingFull).toBeGreaterThan(d.opening);
  });

  test("the area tile reports the strongest area spell per target", () => {
    const d = characterDamage(wizard, ctx, "rested", 4);
    expect(d.area?.name).toBe("Fireball");
    expect(d.area?.damage).toBeCloseTo(28, 5);
  });

  test("Eldritch Blast gains a beam at level 5 and Agonizing Blast adds the casting modifier to each", () => {
    const blast = makeSpell({ name: "Eldritch Blast", level: 0, effect: "1d10", effectType: "Force", hitOrDc: "+7" });
    const warlock = makeCharacter({ className: "Warlock", level: 5, knownSpells: [blast], spellcasting: { modifier: 4, attack: 7, saveDc: 15 }, features: [makeFeature("Agonizing Blast (Eldritch Blast)")] });
    const d = characterDamage(warlock, ctx, "rested", 3);
    expect(d.routine?.attacks).toBe(2);
    expect(d.routine?.modifier).toBe(4);
  });
});

describe("Divine Smite", () => {
  const paladin = makeCharacter({
    className: "Paladin",
    level: 5,
    attacks: [makeAttack({ name: "Longsword", attackBonus: 7, damage: "1d8 +4" })],
    features: [makeFeature("Extra Attack")],
    knownSpells: [makeSpell({ name: "Divine Smite", level: 1, effect: "2d8", effectType: "Radiant" })],
    spellSlots: [{ level: 1, current: 4, max: 4 }, { level: 2, current: 3, max: 3 }],
  });

  test("a smite on top of the attacks raises the opening round and scales with the slot", () => {
    const d = characterDamage(paladin, ctx, "rested", 3);
    expect(d.opening).toBeGreaterThan(d.standard);
    const noSlots = characterDamage(makeCharacter({ ...paladin, spellSlots: [] }), ctx, "rested", 3);
    expect(noSlots.opening).toBeCloseTo(noSlots.standard, 5);
  });
});

describe("gaps and overrides", () => {
  test("a character with no usable attack reports a gap instead of inventing damage", () => {
    const d = characterDamage(makeCharacter({ attacks: [], knownSpells: [] }), ctx, "rested", 3);
    expect(d.standard).toBe(0);
    expect(d.gaps.join(" ")).toMatch(/No weapon attack/);
  });

  test("spells without damage data ask for a re-sync", () => {
    const d = characterDamage(makeCharacter({ knownSpells: [makeSpell({ name: "Fireball", level: 3 })] }), ctx, "rested", 3);
    expect(d.gaps.join(" ")).toMatch(/re-sync/);
  });

  test("manual per-round and opening figures replace the derived ones at full resources", () => {
    const base = makeCharacter({ attacks: [makeAttack()] });
    const d = characterDamage(base, ctx, "rested", 4, { included: true, sustainedDamage: 30, openingDamage: 50 });
    expect(d.openingFull).toBe(50);
    expect(d.perRoundFull).toBe(30);
    expect(d.opening).toBe(50);
    expect(d.schedule[0]).toBe(50);
    expect((d.schedule[0] + d.schedule[1] + d.schedule[2] + d.schedule[3]) / 4).toBeCloseTo(30, 5);
  });
});

describe("resourcePercent", () => {
  test("is the share of tracked slots and resources still available", () => {
    const c = makeCharacter({ spellSlots: [{ level: 1, current: 1, max: 4 }], resources: [{ id: "r", name: "Rage", current: 3, max: 4, recovery: "long-rest" }] });
    expect(resourcePercent(c)).toBe(50);
  });
  test("a character with nothing tracked counts as fully rested", () => {
    expect(resourcePercent(makeCharacter())).toBe(100);
  });
});

describe("demo characters (the parsed layer the app really holds)", () => {
  test("Ragnar's turn is built from his features: Extra Attack, Rage, Reckless, Frenzy, Great Weapon Master, Savage Attacker, Hew", () => {
    const ragnar = demoCharacters.find((c) => c.name.startsWith("Ragnar"))!;
    const d = characterDamage(ragnar, { armorClass: 15, saveBonus: () => 2, areaTargets: 1 }, "rested", 3);
    expect(d.routine?.attacks).toBe(2);
    expect(d.routine?.advantage).toBe("advantage");
    const byLabel = Object.fromEntries(d.sources.map((s) => [s.label, s.standard]));
    // 2 attacks with advantage vs AC 15 at +7, 1d12+6 per hit (Rage included).
    expect(byLabel["Greataxe ×2"]).toBeCloseTo(23.2, 0);
    expect(byLabel["Frenzy"]).toBeCloseTo(6.9, 0); // 2d6 × 98.5% that an attack hits
    expect(byLabel["Heavy Weapon Mastery"]).toBeCloseTo(2.95, 1); // +3 (proficiency) × 98.5%
    expect(byLabel["Savage Attacker"]).toBeCloseTo(1.96, 1);
    expect(byLabel["Hew"]).toBeGreaterThan(1.5);
    expect(d.standard).toBeGreaterThan(34);
    expect(d.standard).toBeLessThan(40);
    expect(d.sources.reduce((t, x) => t + x.standard, 0)).toBeCloseTo(d.standard, 5);
    expect(d.gaps.join(" ")).toMatch(/Cleave/);
  });

  test("a manual Normal advantage override undoes Reckless Attack's advantage and the Frenzy that needs it", () => {
    const ragnar = demoCharacters.find((c) => c.name.startsWith("Ragnar"))!;
    const d = characterDamage(ragnar, { armorClass: 15, saveBonus: () => 2, areaTargets: 1 }, "rested", 3, { included: true, attack: { advantage: "normal" } });
    expect(d.routine?.advantage).toBe("normal");
    expect(d.sources.some((s) => s.label === "Frenzy")).toBe(false);
  });

  test("every demo character yields finite, non-negative figures", () => {
    for (const c of demoCharacters) {
      const d = characterDamage(c, NEUTRAL_CONTEXT, "current", 4);
      for (const value of [d.standard, d.perRound, d.opening, d.perRoundFull, d.openingFull, d.maxHit]) {
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
      }
      expect(d.schedule).toHaveLength(10);
    }
  });
});

describe("damage sources", () => {
  test("the rows add up to the headline figures, with spell slots and Action Surge as their own rows", () => {
    const fighter = makeCharacter({
      className: "Fighter",
      level: 5,
      features: [{ name: "Extra Attack" }, { name: "Action Surge" }] as never,
      attacks: [makeAttack({ attackBonus: 7, damage: "1d8 +4" })],
      resources: [{ name: "Action Surge", current: 1, max: 1, recovery: "short-rest" }] as never,
    });
    const d = characterDamage(fighter, { armorClass: 15, saveBonus: () => 2, areaTargets: 1 }, "rested", 4);
    expect(d.sources.reduce((t, s) => t + s.standard, 0)).toBeCloseTo(d.standard, 5);
    expect(d.sources.reduce((t, s) => t + s.perRound, 0)).toBeCloseTo(d.perRound, 5);
    expect(d.sources.reduce((t, s) => t + s.opening, 0)).toBeCloseTo(d.opening, 5);
    const surge = d.sources.find((s) => s.label === "Action Surge");
    expect(surge?.opening).toBeCloseTo(d.standard, 5);
  });
});
