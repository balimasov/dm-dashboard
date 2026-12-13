import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseDdbCharacter } from "@/lib/ddbParser";
import { Character, KnownSpell } from "@/lib/types";
import { characterDamage } from "../characterDamage";
import { creatureDamage } from "../creatureDamage";
import { DamageContext } from "../damageContext";
import { makeAttack, makeCharacter, makeCreature, makeFeature, makeSpell, makeTrait } from "../encounterTestUtils";
import { CHARACTER_ECONOMY, creatureEconomy, emptyTurn, ledgerViolations } from "./economy";
import { optionCalc, optionDamage, spellOption } from "./options";
import { traitSaveOption } from "./extractCreature";

const ctx: DamageContext = { armorClass: 15, saveBonus: () => 2, areaTargets: 3 };
const FIXTURES = path.join(__dirname, "../../__fixtures__");
const load = (name: string): Character => parseDdbCharacter(JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.json`), "utf8")), { id: "x", campaignId: "x", name: "" } as unknown as Character);

describe("options: one damage math for a spell and a stat-block action", () => {
  const fireball: KnownSpell = makeSpell({ name: "Fireball", level: 3, effect: "8d6", effectType: "Fire", hitOrDc: "DC 15 DEX", isAreaEffect: true });

  test("a save spell: damage × (fail + half × pass) on every target of the area, more dice with a higher slot", () => {
    const option = spellOption(fireball)!;
    const pass = 0.4; // +2 vs DC 15 needs a 13
    expect(optionDamage(option, ctx)).toBeCloseTo(28 * (1 - pass + 0.5 * pass) * 3, 5);
    expect(optionDamage(option, ctx, 5)).toBeCloseTo(optionDamage(option, ctx) * (10 / 8), 5);
  });

  test("the same math reads a dragon's breath: the trait's dice and DC, full damage on a fail, half on a save", () => {
    const breath = makeTrait({ name: "Fire Breath", recharge: "Recharge 5-6", description: "Each creature in the cone must make a DC 15 Dexterity saving throw, taking 56 (16d6) fire damage on a failed save, or half as much damage on a successful one.", save: { ability: "dex", dc: 15 }, aoe: { shape: "cone", size: 30 } });
    const option = traitSaveOption(breath)!;
    expect(option.cost.availability).toBeCloseTo(2 / 6, 5);
    expect(option.roll).toMatchObject({ kind: "save", half: 0.5, area: true });
    expect(optionDamage(option, ctx)).toBeCloseTo(56 * (0.6 + 0.5 * 0.4) * 3, 5);
    expect(optionCalc(option, ctx).chance).toMatch(/60% that a target fails its save \(DC 15 DEX\)/);
  });

  test("a spell that heals or only buffs is not an option", () => {
    expect(spellOption(makeSpell({ name: "Cure Wounds", level: 1, effect: "2d8", effectType: "Healing" }))).toBeNull();
    expect(spellOption(makeSpell({ name: "Bless", level: 1 }))).toBeNull();
  });

  test("what a spell costs follows its casting time", () => {
    expect(spellOption(makeSpell({ name: "Shield of Fire", level: 1, effect: "1d6", effectType: "Fire", hitOrDc: "+5", castingTime: "1 bonus action" }))!.cost.kind).toBe("bonus");
    expect(spellOption(makeSpell({ name: "Hellish Rebuke", level: 1, effect: "2d10", effectType: "Fire", hitOrDc: "DC 13 DEX", castingTime: "1 reaction" }))!.cost.kind).toBe("reaction");
  });
});

describe("economy: the ledger never books more than the rules allow", () => {
  test("a double-booked bonus action is reported", () => {
    const turn = { ...emptyTurn(), bonus: ["Cast Hex", "Divine Smite"] };
    expect(ledgerViolations([turn], CHARACTER_ECONOMY)).toEqual(["Round 1: 2 bonus actions (Cast Hex + Divine Smite)"]);
  });

  test("Action Surge allows the second action of its round, and nothing else does", () => {
    expect(ledgerViolations([{ ...emptyTurn(), action: ["Greatsword ×4", "Action Surge (an extra action)"] }], CHARACTER_ECONOMY)).toEqual([]);
    expect(ledgerViolations([{ ...emptyTurn(), action: ["Greatsword ×4", "Fireball"] }], CHARACTER_ECONOMY)).toHaveLength(1);
  });

  test("legendary actions are limited by the creature's pool", () => {
    expect(ledgerViolations([{ ...emptyTurn(), legendary: ["Tail Attack ×4"], legendarySpent: 4 }], creatureEconomy(3))).toHaveLength(1);
    expect(ledgerViolations([{ ...emptyTurn(), legendary: ["Tail Attack ×3"], legendarySpent: 3 }], creatureEconomy(3))).toEqual([]);
  });

  const characters = [
    "artificer-battle-smith-20", "barbarian-path-of-the-wild-heart-20", "bard-college-of-valor-20", "cleric-life-domain-20", "druid-circle-of-the-moon-20",
    "fighter-eldritch-knight-20", "monk-warrior-open-hand-20", "paladin-oath-of-vengeance-20", "ranger-beast-master-20", "rogue-arcane-trickster-20",
    "sorcerer-draconic-sorcery-20", "warlock-fiend-patron-20", "wizard-diviner-20", "alor-fighter-two-weapons-6", "lilith-paladin-two-weapons-6",
  ];
  test.each(characters)("%s: the planner books a legal turn in every round, resting or not", (name) => {
    const c = load(name);
    for (const mode of ["rested", "current"] as const) {
      const d = characterDamage(c, ctx, mode, 5);
      expect(ledgerViolations(d.ledger!, CHARACTER_ECONOMY), `${name} ${mode}`).toEqual([]);
    }
  });

  test("a synthetic caster with every bonus-action source is still legal", () => {
    const c = makeCharacter({
      ruleset: "2024",
      className: "Paladin",
      level: 9,
      features: [makeFeature("Extra Attack"), makeFeature("Two-Weapon Fighting")],
      attacks: [makeAttack({ id: "a", name: "Dagger", attackBonus: 8, damage: "1d4 +4", properties: ["Finesse", "Light"] }), makeAttack({ id: "b", name: "Shortsword", attackBonus: 8, damage: "1d6 +4", properties: ["Finesse", "Light"] })],
      knownSpells: [
        makeSpell({ name: "Divine Smite", level: 1, effect: "2d8", effectType: "Radiant", castingTime: "1 bonus action" }),
        makeSpell({ name: "Hunter's Mark", level: 1, effect: "1d6", effectType: "Force", castingTime: "1 bonus action", isConcentration: true }),
        makeSpell({ id: "hr", name: "Hellish Rebuke", level: 1, effect: "2d10", effectType: "Fire", hitOrDc: "DC 15 DEX", castingTime: "1 reaction" }),
      ],
      spellSlots: [{ level: 1, current: 4, max: 4 }, { level: 2, current: 3, max: 3 }],
    });
    const d = characterDamage(c, ctx, "rested", 5);
    expect(ledgerViolations(d.ledger!, CHARACTER_ECONOMY)).toEqual([]);
  });
});

describe("creatures get the same ledger", () => {
  const claw = makeTrait({ name: "Claw", attack: { attackType: "melee", attackBonus: 11, damage: [{ dice: "2d6 +6", damageType: "slashing" }] } });
  const bite = makeTrait({ name: "Bite", attack: { attackType: "melee", attackBonus: 11, damage: [{ dice: "2d10 +6", damageType: "piercing" }] } });
  const multi = makeTrait({ name: "Multiattack", description: "The dragon makes three attacks: one with its Bite and two with its Claws." });
  const breath = makeTrait({ name: "Fire Breath", recharge: "Recharge 5-6", description: "Each creature in the cone must make a DC 17 Dexterity saving throw, taking 56 (16d6) fire damage on a failed save, or half as much damage on a successful one.", save: { ability: "dex", dc: 17 }, aoe: { shape: "cone", size: 60 } });
  const legendary = makeTrait({ name: "Legendary Actions", group: "legendary", description: "The dragon can take 3 legendary actions, choosing from the options below." });
  const tail = makeTrait({ name: "Tail Attack", group: "legendary", attack: { attackType: "melee", attackBonus: 11, damage: [{ dice: "2d8 +6", damageType: "bludgeoning" }] }, description: "The dragon makes a tail attack." });
  const wing = makeTrait({ name: "Wing Attack", group: "legendary", description: "Costs 2 Actions. The dragon beats its wings. DC 17 Dexterity.", save: { ability: "dex", dc: 17 }, aoe: { shape: "sphere", size: 10 } });
  const riposte = makeTrait({ name: "Riposte", group: "reaction", attack: { attackType: "melee", attackBonus: 11, damage: [{ dice: "2d6 +6", damageType: "slashing" }] } });
  const dragon = makeCreature({ traits: [multi, bite, claw, breath, legendary, tail, wing, riposte] });

  test("one action — a Multiattack is one action — its reaction, and a legendary pool that is never overspent", () => {
    const d = creatureDamage(dragon, ctx);
    const profile = creatureEconomy(3);
    expect(ledgerViolations(d.ledger!, profile)).toEqual([]);
    expect(d.ledger![0].action).toEqual(["Fire Breath"]);
    expect(d.ledger![1].action).toHaveLength(1);
    expect(d.ledger![1].action[0]).toMatch(/^Multiattack/);
    expect(d.ledger![0].reaction).toEqual(["Riposte (not counted)"]);
    expect(d.ledger![0].legendarySpent).toBeGreaterThan(0);
    expect(d.ledger![0].legendarySpent).toBeLessThanOrEqual(3);
  });

  test("a creature with a bonus action books exactly one", () => {
    const wolf = makeCreature({ traits: [claw, makeTrait({ name: "Tail", group: "bonusAction", attack: { attackType: "melee", attackBonus: 5, damage: [{ dice: "1d6 +2", damageType: "bludgeoning" }] } })] });
    const d = creatureDamage(wolf, ctx);
    expect(d.ledger!.every((t) => t.bonus.length === 1 && t.action.length === 1)).toBe(true);
    expect(ledgerViolations(d.ledger!, creatureEconomy(0))).toEqual([]);
  });
});

describe("the rows of the table always add up to the figures — there is no manual figure left to absorb a mistake", () => {
  const names = [
    "artificer-battle-smith-20", "barbarian-path-of-the-wild-heart-20", "bard-college-of-valor-20", "cleric-life-domain-20", "druid-circle-of-the-moon-20",
    "fighter-eldritch-knight-20", "monk-warrior-open-hand-20", "paladin-oath-of-vengeance-20", "ranger-beast-master-20", "rogue-arcane-trickster-20",
    "sorcerer-draconic-sorcery-20", "warlock-fiend-patron-20", "wizard-diviner-20", "alor-fighter-two-weapons-6", "lilith-paladin-two-weapons-6",
  ];
  test.each(names)("%s: sum of rows = standard / avg round / burst, resting or not, over any target length", (name) => {
    const c = load(name);
    for (const mode of ["rested", "current"] as const) {
      for (const rounds of [1, 2, 4, 6]) {
        const d = characterDamage(c, ctx, mode, rounds);
        const sum = (f: "standard" | "perRound" | "opening") => d.sources.reduce((t, s) => t + s[f], 0);
        expect(sum("standard"), `${mode}/${rounds}`).toBeCloseTo(d.standard, 4);
        expect(sum("perRound"), `${mode}/${rounds}`).toBeCloseTo(d.perRound, 4);
        expect(sum("opening"), `${mode}/${rounds}`).toBeCloseTo(d.opening, 4);
        expect(d.sources.some((s) => s.label === "Manual correction")).toBe(false);
      }
    }
  });
});
