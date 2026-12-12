import { describe, expect, test } from "vitest";
import { calculateEncounter, estimateRounds } from "./calculate";
import { makeAttack, makeCharacter, makeCreature, makeEncounter, makeTrait } from "./encounterTestUtils";
import { recommend } from "./recommendations";

const club = makeTrait({ name: "Greatclub", attack: { attackType: "melee", attackBonus: 6, damage: [{ dice: "2d8 +4", damageType: "bludgeoning" }] } });

function party(n = 4) {
  return Array.from({ length: n }, (_, i) =>
    makeCharacter({ id: `pc-${i}`, name: `Hero ${i}`, level: 5, attacks: [makeAttack({ attackBonus: 7, damage: "1d8 +4" })], combat: { hp: 40, maxHp: 40, tempHp: 0, ac: 16, speed: 30, passivePerception: 10, passiveInvestigation: 10, passiveInsight: 10, conditions: [], exhaustion: 0 } })
  );
}

const ogre = (id: string, over = {}) => makeCreature({ id, name: `Ogre ${id}`, traits: [club], challengeRating: "2", hp: 59, maxHp: 59, ...over });

describe("official difficulty", () => {
  test("builds the budget from the counted player characters and totals enemy XP", () => {
    const calc = calculateEncounter({
      encounter: makeEncounter({ enemies: { o1: { included: true, count: 2, hpPercent: 100, acDelta: 0, damageMultiplier: 1 } } }),
      characters: party(),
      creatures: [ogre("o1")],
    });
    expect(calc.official.budget).toEqual({ low: 2000, moderate: 3000, high: 4400 });
    expect(calc.official.xp).toBe(900);
    expect(calc.official.difficulty).toBe("Low");
    expect(calc.official.percentOfHigh).toBe(20);
  });

  test("enemies are not counted until the DM includes them", () => {
    const calc = calculateEncounter({ encounter: makeEncounter(), characters: party(), creatures: [ogre("o1")] });
    expect(calc.official.xp).toBe(0);
    expect(calc.enemies[0].included).toBe(false);
  });

  test("a CR override changes the budget only, not the creature's damage", () => {
    const input = { characters: party(), creatures: [ogre("o1")] };
    const base = calculateEncounter({ ...input, encounter: makeEncounter({ enemies: { o1: { included: true, count: 1, hpPercent: 100, acDelta: 0, damageMultiplier: 1 } } }) });
    const raised = calculateEncounter({ ...input, encounter: makeEncounter({ enemies: { o1: { included: true, count: 1, hpPercent: 100, acDelta: 0, damageMultiplier: 1, crOverride: "5" } } }) });
    expect(raised.official.xp).toBe(1800);
    expect(raised.enemies[0].crChanged).toBe(true);
    expect(raised.enemy.perRound).toBeCloseTo(base.enemy.perRound, 5);
    expect(raised.enemy.hp).toBe(base.enemy.hp);
  });

  test("NPCs and companions strengthen the party but do not add to the XP budget", () => {
    const companion = makeCreature({ id: "wolf", category: "companion", name: "Wolf", traits: [club] });
    const without = calculateEncounter({ encounter: makeEncounter({ allies: { wolf: { included: false } } }), characters: party(), creatures: [companion] });
    const withCompanion = calculateEncounter({ encounter: makeEncounter(), characters: party(), creatures: [companion] });
    expect(withCompanion.official.budget).toEqual(without.official.budget);
    expect(withCompanion.party.turns).toBe(without.party.turns + 1);
    expect(withCompanion.party.perRound).toBeGreaterThan(without.party.perRound);
  });

  test("hidden characters and creatures are never offered or counted", () => {
    const heroes = party(2);
    heroes[1] = makeCharacter({ ...heroes[1], hidden: true });
    const hiddenOgre = ogre("o2", { hidden: true });
    const calc = calculateEncounter({ encounter: makeEncounter(), characters: heroes, creatures: [ogre("o1"), hiddenOgre] });
    expect(calc.allies.map((a) => a.id)).toEqual(["pc-0"]);
    expect(calc.enemies.map((e) => e.id)).toEqual(["o1"]);
  });
});

describe("enemy tweaks", () => {
  test("HP percent, AC change and damage multiplier apply to this encounter only", () => {
    const creature = ogre("o1");
    const calc = calculateEncounter({
      encounter: makeEncounter({ enemies: { o1: { included: true, count: 2, hpPercent: 50, acDelta: 2, damageMultiplier: 2 } } }),
      characters: party(),
      creatures: [creature],
    });
    expect(calc.enemies[0].hpEach).toBe(30);
    expect(calc.enemies[0].ac).toBe(13);
    expect(calc.enemies[0].modified).toBe(true);
    expect(calc.enemy.hp).toBe(60);
    expect(creature.maxHp).toBe(59);
  });

  test("higher enemy AC lowers the party's damage", () => {
    const run = (acDelta: number) =>
      calculateEncounter({ encounter: makeEncounter({ enemies: { o1: { included: true, count: 1, hpPercent: 100, acDelta, damageMultiplier: 1 } } }), characters: party(), creatures: [ogre("o1")] }).party.perRound;
    expect(run(5)).toBeLessThan(run(0));
  });
});

describe("duration", () => {
  const enemies = { o1: { included: true, count: 2, hpPercent: 100, acDelta: 0, damageMultiplier: 1 } };

  test("target HP is the party's damage over the target rounds", () => {
    const calc = calculateEncounter({ encounter: makeEncounter({ targetRounds: 3, enemies }), characters: party(), creatures: [ogre("o1")] });
    const schedule = calc.party.schedule;
    expect(calc.duration.targetHp).toBeCloseTo(schedule[0] + schedule[1] + schedule[2], 5);
    expect(calc.duration.hpDifference).toBeCloseTo(calc.enemy.hp - calc.duration.targetHp, 5);
  });

  test("the forecast accumulates party damage and floors enemy HP at zero", () => {
    const calc = calculateEncounter({ encounter: makeEncounter({ enemies }), characters: party(), creatures: [ogre("o1")] });
    const rows = calc.duration.forecast;
    expect(rows[0].cumulative).toBeCloseTo(rows[0].partyDamage, 5);
    expect(rows[1].cumulative).toBeCloseTo(rows[0].partyDamage + rows[1].partyDamage, 5);
    expect(rows[rows.length - 1].enemyHpLeft).toBeGreaterThanOrEqual(0);
  });

  test("estimateRounds interpolates within the round that finishes the fight", () => {
    expect(estimateRounds(150, [100, 100, 100])).toBeCloseTo(1.5, 5);
    expect(estimateRounds(0, [100])).toBe(0);
    expect(estimateRounds(1000, [100, 100])).toBeCloseTo(10, 5);
  });
});

describe("focus fire", () => {
  test("flags the characters a round of focused enemy attacks can drop", () => {
    const strong = makeTrait({ name: "Slam", attack: { attackType: "melee", attackBonus: 12, damage: [{ dice: "6d10 +10" }] } });
    const brutes = ["a", "b", "c"].map((id) => makeCreature({ id, name: `Brute ${id}`, traits: [strong], challengeRating: "5" }));
    const include = { included: true, count: 1, hpPercent: 100, acDelta: 0, damageMultiplier: 1 };
    const calc = calculateEncounter({ encounter: makeEncounter({ enemies: { a: include, b: include, c: include } }), characters: party(), creatures: brutes });
    expect(calc.alliesAtRisk).toHaveLength(4);
    expect(calc.enemyTiles.focused).toBeGreaterThan(40);
  });

  test("no one is at risk against a harmless enemy", () => {
    const calc = calculateEncounter({ encounter: makeEncounter(), characters: party(), creatures: [] });
    expect(calc.alliesAtRisk).toEqual([]);
  });
});

describe("recommendations", () => {
  const include = { included: true, count: 1, hpPercent: 100, acDelta: 0, damageMultiplier: 1 };

  test("suggests changing enemy HP when the fight would not last the wanted rounds, with a preview that moves toward it", () => {
    const input = { encounter: makeEncounter({ targetRounds: 6, enemies: { o1: include } }), characters: party(), creatures: [ogre("o1")] };
    const calc = calculateEncounter(input);
    const hp = recommend(input, calc).find((r) => r.id === "hp")!;
    expect(hp.title).toMatch(/Increase enemy HP/);
    expect(Math.abs(hp.preview!.duration.estimatedRounds - 6)).toBeLessThan(Math.abs(calc.duration.estimatedRounds - 6));
    const applied = hp.apply!(input.encounter);
    expect(applied.enemies.o1.hpPercent).toBeGreaterThan(100);
    expect(input.encounter.enemies.o1.hpPercent).toBe(100);
  });

  test("proposes a cheap extra enemy when the enemy side gets fewer turns", () => {
    const minion = makeCreature({ id: "m", name: "Minion", traits: [club], challengeRating: "1/8" });
    const input = { encounter: makeEncounter({ enemies: { o1: include } }), characters: party(), creatures: [ogre("o1"), minion] };
    const economy = recommend(input, calculateEncounter(input)).find((r) => r.id === "economy")!;
    expect(economy.title).toBe("Add 3 Minion");
    expect(economy.apply!(input.encounter).enemies.m).toMatchObject({ included: true, count: 3 });
  });

  test("warns, without changing anything, when an enemy is immune to the party's damage type", () => {
    const fireProof = ogre("o1", { damageImmunities: "fire, poison" });
    const mage = makeCharacter({ id: "m", attacks: [makeAttack({ damageType: "Fire" })] });
    const input = { encounter: makeEncounter({ enemies: { o1: include } }), characters: [mage], creatures: [fireProof] };
    const rec = recommend(input, calculateEncounter(input)).find((r) => r.id === "immunity")!;
    expect(rec.apply).toBeUndefined();
    expect(rec.title).toMatch(/immune to fire/);
  });
});
