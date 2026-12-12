import { describe, expect, test } from "vitest";
import { creatureDamage, creatureSaveBonus, multiattackCount } from "./creatureDamage";
import { DamageContext } from "./damageContext";
import { makeCreature, makeTrait } from "./encounterTestUtils";
import { AttackRoutine, routineDamage } from "./attackRoutine";

const ctx: DamageContext = { armorClass: 15, saveBonus: () => 2, areaTargets: 3 };
const claw = makeTrait({ name: "Claw", attack: { attackType: "melee", attackBonus: 7, damage: [{ dice: "2d6 +4", damageType: "slashing" }] } });
const clawRoutine = (attacks = 1): AttackRoutine => ({ attacks, attackBonus: 7, diceCount: 2, dieSides: 6, modifier: 4, advantage: "normal" });

describe("multiattackCount", () => {
  test("reads the number before 'attacks'", () => {
    expect(multiattackCount("The ogre makes two Greatclub attacks.")).toBe(2);
    expect(multiattackCount("The knight makes three attacks.")).toBe(3);
    expect(multiattackCount("The dragon makes 3 melee attacks.")).toBe(3);
  });
  test("sums the groups of 'one X attack and two Y attacks'", () => {
    expect(multiattackCount("The creature makes one Bite attack and two Claw attacks.")).toBe(3);
    expect(multiattackCount("The fiend makes two Fist attacks and one Tail attack.")).toBe(3);
    expect(multiattackCount("The creature makes a Bite attack and two Claw attacks.")).toBe(3);
  });
  test("reads 'N with its X' groups", () => {
    expect(multiattackCount("The dragon can use its Frightful Presence. It then makes three attacks: one with its bite and two with its claws.")).toBe(3);
  });
  test("offers alternatives with 'or' and ignores a replacement offer", () => {
    expect(multiattackCount("The captain makes three melee attacks or two ranged attacks.")).toBe(3);
    expect(multiattackCount("The knight makes two Greatsword attacks, and it can replace one attack with Spellcasting.")).toBe(2);
  });
  test("returns null when the text has no number", () => {
    expect(multiattackCount("The creature attacks twice.")).toBeNull();
    expect(multiattackCount(undefined)).toBeNull();
  });
});

describe("attacks", () => {
  test("a single structured attack uses its own to-hit and damage", () => {
    const d = creatureDamage(makeCreature({ traits: [claw] }), ctx);
    expect(d.standard).toBeCloseTo(routineDamage(clawRoutine(), 15), 5);
    expect(d.damageTypes).toEqual(["slashing"]);
    expect(d.maxHit).toBeCloseTo(11, 5);
  });

  test("Multiattack multiplies by the attack count", () => {
    const multi = makeTrait({ name: "Multiattack", description: "The beast makes three attacks." });
    const d = creatureDamage(makeCreature({ traits: [multi, claw] }), ctx);
    expect(d.standard).toBeCloseTo(routineDamage(clawRoutine(), 15) * 3, 5);
    expect(d.routine?.attacks).toBe(3);
  });

  test("a Multiattack that names its attacks weighs each by its own damage", () => {
    const bite = makeTrait({ name: "Bite", attack: { attackType: "melee", attackBonus: 7, damage: [{ dice: "1d6 +2", damageType: "piercing" }] } });
    const multi = makeTrait({ name: "Multiattack", description: "The beast makes three attacks: one with its Bite and two with its Claws." });
    const d = creatureDamage(makeCreature({ traits: [multi, bite, claw] }), ctx);
    const bitePart = routineDamage({ attacks: 1, attackBonus: 7, diceCount: 1, dieSides: 6, modifier: 2, advantage: "normal" }, 15);
    expect(d.standard).toBeCloseTo(bitePart + 2 * routineDamage(clawRoutine(), 15), 5);
    expect(d.routine?.attacks).toBe(3);
  });

  test("an unparseable Multiattack is flagged, not guessed", () => {
    const multi = makeTrait({ name: "Multiattack", description: "It attacks several times." });
    const d = creatureDamage(makeCreature({ traits: [multi, claw] }), ctx);
    expect(d.gaps.join(" ")).toMatch(/no attack count/);
  });

  test("an attack with no to-hit bonus is flagged", () => {
    const noBonus = makeTrait({ name: "Slam", attack: { attackType: "melee", damage: [{ dice: "1d6 +2" }] } });
    expect(creatureDamage(makeCreature({ traits: [noBonus] }), ctx).gaps.join(" ")).toMatch(/attack bonus missing/);
  });

  test("the damage multiplier scales every figure", () => {
    const base = creatureDamage(makeCreature({ traits: [claw] }), ctx);
    const doubled = creatureDamage(makeCreature({ traits: [claw] }), ctx, { damageMultiplier: 2 });
    expect(doubled.standard).toBeCloseTo(base.standard * 2, 5);
    expect(doubled.opening).toBeCloseTo(base.opening * 2, 5);
    expect(doubled.maxHit).toBeCloseTo(base.maxHit * 2, 5);
  });

  test("a manual attack correction replaces the routine", () => {
    const d = creatureDamage(makeCreature({ traits: [claw] }), ctx, { attack: { attackBonus: 15 } });
    expect(d.standard).toBeGreaterThan(creatureDamage(makeCreature({ traits: [claw] }), ctx).standard);
  });
});

describe("save-based and limited abilities", () => {
  const breath = makeTrait({
    name: "Fire Breath",
    recharge: "Recharge 5-6",
    save: { ability: "dex", dc: 15 },
    aoe: { shape: "cone", size: 30 },
    description: "Each creature in a 30-foot cone must make a DC 15 Dexterity saving throw, taking 45 (13d6) fire damage on a failed save, or half as much damage on a successful one.",
  });

  test("a recharge breath lifts the opening round and adds its recharge chance to later rounds", () => {
    const d = creatureDamage(makeCreature({ traits: [claw, breath] }), ctx);
    expect(d.opening).toBeGreaterThan(d.standard);
    expect(d.perRound).toBeGreaterThan(d.standard);
    expect(d.perRound).toBeLessThan(d.opening);
    expect(d.area?.name).toBe("Fire Breath");
    expect(d.area?.damage).toBeCloseTo(45.5, 5);
    expect(d.damageTypes).toContain("fire");
  });

  test("an unlimited save action competes with the attacks every round", () => {
    const gaze = makeTrait({ name: "Gaze", save: { ability: "wis", dc: 14 }, description: "must succeed on a DC 14 Wisdom saving throw or take 22 (4d10) psychic damage." });
    const d = creatureDamage(makeCreature({ traits: [gaze] }), ctx);
    expect(d.standard).toBeGreaterThan(0);
    expect(d.opening).toBeCloseTo(d.standard, 5);
  });

  test("save damage read from text is reported as partial data", () => {
    expect(creatureDamage(makeCreature({ traits: [breath] }), ctx).gaps.join(" ")).toMatch(/description/);
  });
});

describe("legendary actions", () => {
  test("legendary attacks add what the action cost allows per round, to every round", () => {
    const tail = makeTrait({ name: "Tail Attack", group: "legendary", attack: { attackType: "melee", attackBonus: 7, damage: [{ dice: "2d6 +4" }] } });
    const d = creatureDamage(makeCreature({ traits: [claw, tail] }), ctx);
    expect(d.standard).toBeCloseTo(routineDamage(clawRoutine(), 15), 5);
    expect(d.perRound).toBeCloseTo(d.standard + 3 * routineDamage(clawRoutine(), 15), 5);
    const costly = makeTrait({ ...tail, name: "Wing Attack (Costs 2 Actions)" });
    expect(creatureDamage(makeCreature({ traits: [claw, costly] }), ctx).perRound).toBeCloseTo(d.standard + routineDamage(clawRoutine(), 15), 5);
  });
});

describe("gaps", () => {
  test("a creature with no structured attack says so", () => {
    expect(creatureDamage(makeCreature({ traits: [] }), ctx).gaps.join(" ")).toMatch(/No structured attack/);
  });
  test("a spellcaster with no structured damage points at the missing structure", () => {
    const caster = makeCreature({ traits: [], spellcasting: { ability: "int", saveDc: 14, attackBonus: 6, spellGroups: [] } });
    expect(creatureDamage(caster, ctx).gaps.join(" ")).toMatch(/Spellcasting/);
  });
  test("an NPC or a companion is read exactly like an enemy", () => {
    const companion = makeCreature({ category: "companion", traits: [claw] });
    expect(creatureDamage(companion, ctx).standard).toBeCloseTo(creatureDamage(makeCreature({ traits: [claw] }), ctx).standard, 5);
  });
});

describe("creatureSaveBonus", () => {
  test("uses the explicit save or falls back to the ability modifier", () => {
    const c = makeCreature({ savingThrows: { dex: 6 } });
    expect(creatureSaveBonus(c, "dex")).toBe(6);
    expect(creatureSaveBonus(c, "str")).toBe(4);
  });
});

describe("damage sources", () => {
  const totals = (d: ReturnType<typeof creatureDamage>) => ({
    standard: d.sources.reduce((t, s) => t + s.standard, 0),
    perRound: d.sources.reduce((t, s) => t + s.perRound, 0),
    opening: d.sources.reduce((t, s) => t + s.opening, 0),
  });
  const breath = makeTrait({
    name: "Fire Breath",
    recharge: "Recharge 5-6",
    save: { ability: "dex", dc: 14 },
    aoe: { shape: "cone", size: 30 },
    description: "Each creature in a 30-foot cone makes a DC 14 Dexterity saving throw, taking 45 (13d6) fire damage on a failed save, or half as much damage on a successful one.",
  });
  const legendaryClaw = makeTrait({ name: "Claw Swipe", group: "legendary", attack: { attackType: "melee", attackBonus: 7, damage: [{ dice: "1d6 +4", damageType: "slashing" }] } });

  test("the rows add up to the three headline figures", () => {
    for (const traits of [[claw], [claw, breath], [claw, breath, legendaryClaw]]) {
      const d = creatureDamage(makeCreature({ traits }), ctx);
      const t = totals(d);
      expect(t.standard).toBeCloseTo(d.standard, 5);
      expect(t.perRound).toBeCloseTo(d.perRound, 5);
      expect(t.opening).toBeCloseTo(d.opening, 5);
    }
  });

  test("a recharge breath is a burst-heavy row: full in round 1, a share of later rounds", () => {
    const d = creatureDamage(makeCreature({ traits: [claw, breath] }), ctx);
    const row = d.sources.find((s) => s.label === "Fire Breath");
    expect(row).toBeDefined();
    expect(row!.standard).toBe(0);
    expect(row!.opening).toBeGreaterThan(row!.perRound);
  });

  test("a damage multiplier and a manual figure show up as their own rows and keep the sums exact", () => {
    const d = creatureDamage(makeCreature({ traits: [claw] }), ctx, { damageMultiplier: 1.5, sustainedDamage: 30 });
    expect(d.sources.map((s) => s.label)).toEqual(expect.arrayContaining(["Damage ×1.5", "Manual correction"]));
    expect(totals(d).perRound).toBeCloseTo(30, 5);
  });
});
