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
import { optionTerms, optionDamage, spellOption } from "./options";
import { chanceLines, timesChips } from "./terms";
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
    expect(chanceLines(optionTerms(option, ctx).chance).map((l) => `${l.pct}% ${l.text}`)[0]).toMatch(/^60% target fails DC 15 DEX/);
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

describe("consumables: a carried item is spent like a slot, in the rounds it adds the most", () => {
  const acid = (quantity: number) => ({ id: "acid", name: "Acid (vial)", rarity: "Common" as const, category: "Gear" as const, quantity, type: "Adventuring Gear" });
  const fighter = (quantity: number) =>
    makeCharacter({ className: "Wizard", level: 5, stats: { str: 8, dex: 14, con: 12, int: 18, wis: 10, cha: 10 }, attacks: [makeAttack({ name: "Dagger", attackBonus: 4, damage: "1d4 +2" })], inventory: [acid(quantity)] });

  test("three vials are used in three rounds, then they are gone", () => {
    const d = characterDamage(fighter(3), ctx, "rested", 6);
    const used = d.ledger!.slice(0, 6).filter((t) => t.action[0]?.startsWith("Acid"));
    expect(used.length).toBeGreaterThanOrEqual(3);
    const row = d.sources.find((s) => s.label === "Acid (vial)")!;
    expect(row.economy).toBe("action");
    expect(row.ref).toEqual({ kind: "item", name: "Acid (vial)" });
    expect(row.terms?.times.uses?.left).toBe(3);
    expect(row.terms?.times.tags).toContain("carried");
    expect(timesChips(row.terms!.times)).toContain("carried");
    expect(d.opening).toBeGreaterThan(d.standard);
    expect(d.schedule[3]).toBeCloseTo(d.standard, 5);
  });

  test("no vials, no row; and a legal turn either way", () => {
    expect(characterDamage(fighter(0), ctx, "rested", 4).sources.some((s) => s.label.startsWith("Acid"))).toBe(false);
    expect(ledgerViolations(characterDamage(fighter(3), ctx, "rested", 4).ledger!, CHARACTER_ECONOMY)).toEqual([]);
  });

  test("a spell scroll is reported as not counted, not guessed", () => {
    const c = makeCharacter({ inventory: [{ id: "s", name: "Spell Scroll (Fireball)", rarity: "Rare", category: "Gear", quantity: 1, type: "Scroll" }] });
    expect(characterDamage(c, ctx, "rested", 3).gaps.join(" ")).toMatch(/an item that casts a spell: Spell Scroll \(Fireball\)/);
  });
});

describe("lair actions: one a round, never the same one twice in a row", () => {
  const intro = makeTrait({ name: "Lair Actions", group: "lair", description: "On initiative count 20, the dragon can take a lair action." });
  const quake = makeTrait({ name: "Tremor", group: "lair", description: "Each creature must make a DC 15 Dexterity saving throw, taking 10 (3d6) bludgeoning damage on a failure.", save: { ability: "dex", dc: 15 }, aoe: { shape: "sphere", size: 20 } });
  const fume = makeTrait({ name: "Fumes", group: "lair", description: "Each creature must make a DC 15 Constitution saving throw, taking 14 (4d6) poison damage on a failure.", save: { ability: "con", dc: 15 }, aoe: { shape: "sphere", size: 20 } });
  const claw = makeTrait({ name: "Claw", attack: { attackType: "melee", attackBonus: 7, damage: [{ dice: "2d6 +4", damageType: "slashing" }] } });

  test("outside the lair they add nothing; inside they add a row, a ledger entry and damage", () => {
    const dragon = makeCreature({ traits: [claw, intro, quake, fume] });
    const outside = creatureDamage(dragon, ctx);
    const inside = creatureDamage(dragon, ctx, { inLair: true });
    expect(outside.sources.some((s) => s.economy === "lair")).toBe(false);
    expect(inside.sources.find((s) => s.economy === "lair")?.label).toBe("Lair actions");
    expect(inside.opening).toBeGreaterThan(outside.opening);
    expect(inside.perRound).toBeGreaterThan(outside.perRound);
    expect(ledgerViolations(inside.ledger!, creatureEconomy(0, true))).toEqual([]);
  });

  test("with two options the best two alternate; with one it is used every other round", () => {
    const two = creatureDamage(makeCreature({ traits: [claw, intro, quake, fume] }), ctx, { inLair: true });
    expect(two.ledger![0].lair).toEqual(["Fumes"]);
    expect(two.ledger![1].lair).toEqual(["Tremor"]);
    expect(two.ledger![2].lair).toEqual(["Fumes"]);
    const one = creatureDamage(makeCreature({ traits: [claw, intro, quake] }), ctx, { inLair: true });
    expect(one.ledger!.map((t) => t.lair.length)).toEqual([1, 0, 1]);
  });

  test("a second lair action in a round would be reported", () => {
    expect(ledgerViolations([{ ...emptyTurn(), lair: ["Tremor", "Fumes"] }], creatureEconomy(0, true))).toHaveLength(1);
    expect(ledgerViolations([{ ...emptyTurn(), lair: ["Tremor"] }], creatureEconomy(0, false))).toHaveLength(1);
  });
});

describe("N per day and recharge: how often a limited action is available", () => {
  const claw = makeTrait({ name: "Claw", attack: { attackType: "melee", attackBonus: 7, damage: [{ dice: "1d6 +2", damageType: "slashing" }] } });
  const blast = (recharge: string) => makeTrait({ name: "Soul Blast", recharge, description: "Each creature in the sphere must make a DC 15 Constitution saving throw, taking 36 (8d8) necrotic damage on a failed save, or half as much damage on a successful one.", save: { ability: "con", dc: 15 }, aoe: { shape: "sphere", size: 20 } });

  test("the text is read once into a typed limit", async () => {
    const { usesPerFight } = await import("./extractCreature");
    expect(usesPerFight("3/Day")).toBe(3);
    expect(usesPerFight("1/Day (each)")).toBe(1);
    expect(usesPerFight("2 times per day")).toBe(2);
    expect(usesPerFight("Recharge after a Short or Long Rest")).toBe(1);
    expect(usesPerFight("Recharge 5-6")).toBeNull();
  });

  test("3 per day: the action is used in the first three rounds of a four-round fight, then it is gone", () => {
    const d = creatureDamage(makeCreature({ traits: [claw, blast("3/Day")] }), ctx, { rounds: 4 });
    const base = creatureDamage(makeCreature({ traits: [claw] }), ctx, { rounds: 4 });
    const gain = d.schedule[0] - base.schedule[0];
    expect(gain).toBeGreaterThan(5);
    expect(d.schedule[1] - base.schedule[1]).toBeCloseTo(gain, 5);
    expect(d.schedule[2] - base.schedule[2]).toBeCloseTo(gain, 5);
    expect(d.schedule[3]).toBeCloseTo(base.schedule[3], 5);
    expect(d.perRound).toBeCloseTo(base.perRound + (gain * 3) / 4, 5);
    expect(d.ledger!.map((t) => t.action[0])).toEqual(["Soul Blast", "Soul Blast", "Soul Blast"]);
  });

  test("a single use per day is round 1 only, however long the fight", () => {
    const d = creatureDamage(makeCreature({ traits: [claw, blast("1/Day")] }), ctx, { rounds: 6 });
    const base = creatureDamage(makeCreature({ traits: [claw] }), ctx, { rounds: 6 });
    expect(d.schedule[0]).toBeGreaterThan(base.schedule[0]);
    expect(d.schedule[1]).toBeCloseTo(base.schedule[1], 5);
    expect(d.perRound).toBeCloseTo(base.perRound + (d.schedule[0] - base.schedule[0]) / 6, 5);
  });

  test("a recharge is round 1, then a chance each round (2 in 6 for 5-6)", () => {
    const d = creatureDamage(makeCreature({ traits: [claw, blast("Recharge 5-6")] }), ctx, { rounds: 4 });
    const base = creatureDamage(makeCreature({ traits: [claw] }), ctx, { rounds: 4 });
    const gain = d.schedule[0] - base.schedule[0];
    expect(d.schedule[1] - base.schedule[1]).toBeCloseTo(gain / 3, 5);
    expect(d.perRound).toBeCloseTo(base.perRound + (gain * (1 + 3 / 3)) / 4, 5);
  });

  test("the rows still add up to the figures", () => {
    for (const recharge of ["3/Day", "Recharge 5-6"]) {
      const d = creatureDamage(makeCreature({ traits: [claw, blast(recharge)] }), ctx, { rounds: 4, damageMultiplier: 1.5 });
      const sum = (f: "standard" | "perRound" | "opening") => d.sources.reduce((t, s) => t + s[f], 0);
      expect(sum("perRound")).toBeCloseTo(d.perRound, 4);
      expect(sum("opening")).toBeCloseTo(d.opening, 4);
    }
  });
});

import { creatureMechanicsReview } from "./extractCreature";
describe("creatureMechanicsReview", () => {
  test("flags what the engine could not read, and nothing for a clean block", () => {
    expect(creatureMechanicsReview([{ name: "Multiattack", group: "action", description: "The beast attacks in a frenzy." }])).toHaveLength(1);
    expect(creatureMechanicsReview([{ name: "Multiattack", group: "action", description: "The dragon makes three attacks." }])).toEqual([]);
    expect(creatureMechanicsReview([{ name: "Fire Breath", group: "action", description: "Each creature must make a DC 15 Dexterity saving throw, taking 20 (6d6) fire damage." }])).toHaveLength(1);
  });
});

import { figureExplain, toHitExplain, toHitPercent } from "./terms";
describe("explanations behind the damage figures", () => {
  const dc = { armorClass: 14, saveBonus: () => 2, areaTargets: 3 };
  test("a weapon row: the To hit figure, and a basic figure worked out from the same parts the row lists", () => {
    const c = makeCharacter({ className: "Fighter", level: 5, stats: { str: 16, dex: 10, con: 12, int: 8, wis: 10, cha: 10 }, attacks: [makeAttack({ name: "Longsword", attackBonus: 6, damage: "1d8 +3" })], features: [makeFeature("Extra Attack")] });
    const row = characterDamage(c, dc, "rested", 4).sources[0];
    expect(toHitPercent(row.terms!.chance)).toBe(Math.round(row.terms!.chance[0].pct));
    const toHit = toHitExplain(row.terms!);
    expect(toHit.lines).toEqual([`${row.terms!.chance[0].pct}% attack +6 vs AC 14 (avg)${(row.terms!.chance[0] as { crit: number }).crit ? `, crit ${(row.terms!.chance[0] as { crit: number }).crit}%` : ""}`]);
    const basic = figureExplain(row, "standard");
    expect(basic.lines.join(" ")).toMatch(/2 × \(\d+% to hit × 7\.5/);
    expect(figureExplain(row, "perRound").lines.join(" ")).toMatch(/every round/);
    // Burst equals basic for a plain attack — the hint says so rather than inventing a spend.
    expect(figureExplain(row, "opening").lines.join(" ")).toMatch(/in round 1 ≈/);
  });
  test("a resource row has no basic figure and says why; its average round is the gain times the rounds it is used in", () => {
    const c = makeCharacter({ className: "Wizard", level: 5, stats: { str: 8, dex: 14, con: 12, int: 18, wis: 10, cha: 10 }, attacks: [makeAttack({ name: "Dagger", attackBonus: 4, damage: "1d4 +2" })], inventory: [{ id: "a", name: "Acid (vial)", quantity: 3, type: "Gear" } as never] });
    const d = characterDamage(c, dc, "rested", 6);
    const row = d.sources.find((s) => s.label === "Acid (vial)")!;
    expect(figureExplain(row, "standard").lines.join(" ")).toMatch(/limited resource/);
    // Its average round is a sum too: the gain times the rounds it is used in.
    expect(figureExplain(row, "perRound").lines.join(" ")).toMatch(/one use ≈ [\d.]+/);
    expect(row.standard).toBe(0);
  });
});

import { creatureRatingLine } from "@/lib/format";
describe("creatureRatingLine", () => {
  test("CR then XP, each only when the stat block has it", () => {
    expect(creatureRatingLine({ challengeRating: "7", experiencePoints: 2900 })).toBe("CR 7 · 2,900 XP");
    expect(creatureRatingLine({ challengeRating: "1/4", experiencePoints: undefined })).toBe("CR 1/4");
    expect(creatureRatingLine({ challengeRating: undefined, experiencePoints: 450 })).toBe("450 XP");
    expect(creatureRatingLine({ challengeRating: undefined, experiencePoints: undefined })).toBe("");
  });
});
