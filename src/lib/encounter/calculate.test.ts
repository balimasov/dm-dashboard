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

describe("enemy XP rules", () => {
  const setup = (over = {}) => ({ included: true, count: 1, hpPercent: 100, acDelta: 0, damageMultiplier: 1, ...over });
  const run = (creature: ReturnType<typeof ogre>, enemy = setup(), characters = party()) =>
    calculateEncounter({ encounter: makeEncounter({ enemies: { [creature.id]: enemy } }), characters, creatures: [creature] });

  test("the stat block's own XP wins over the CR table", () => {
    expect(run(ogre("o1", { experiencePoints: 500 })).official.xp).toBe(500);
  });

  test("an explicit 0 XP stays 0, and 0 XP is still an encounter", () => {
    const calc = run(ogre("o1", { challengeRating: "0", experiencePoints: 0 }));
    expect(calc.official.xp).toBe(0);
    expect(calc.official.difficulty).toBe("Low");
  });

  test("CR 0 without stated XP falls back to 10", () => {
    expect(run(ogre("o1", { challengeRating: "0" })).official.xp).toBe(10);
  });

  test("a re-rated CR uses the new CR's table XP, not the stat block's", () => {
    const calc = run(ogre("o1", { experiencePoints: 450 }), setup({ crOverride: "5" }));
    expect(calc.official.xp).toBe(1800);
    expect(calc.enemies[0].xpSource).toBe("cr");
  });

  test("an XP override (lair, say) beats both", () => {
    const calc = run(ogre("o1", { experiencePoints: 450 }), setup({ crOverride: "5", xpOverride: 3000 }));
    expect(calc.official.xp).toBe(3000);
    expect(calc.enemies[0].xpSource).toBe("override");
  });

  test("a stat block with neither XP nor CR counts 0 and says so", () => {
    const calc = run(ogre("o1", { challengeRating: undefined }));
    expect(calc.enemies[0].xpSource).toBe("none");
    expect(calc.enemies[0].xpMissing).toBe(true);
  });

  test("no counted characters is No Party; no counted enemies is No Encounter", () => {
    expect(run(ogre("o1"), setup(), []).official.difficulty).toBe("No Party");
    expect(calculateEncounter({ encounter: makeEncounter(), characters: party(), creatures: [ogre("o1")] }).official.difficulty).toBe("No Encounter");
    expect(calculateEncounter({ encounter: makeEncounter(), characters: [], creatures: [] }).official.percentOfHigh).toBe(0);
  });

  test("the target budget follows the encounter's difficulty and multiplier", () => {
    const calc = calculateEncounter({
      encounter: makeEncounter({ targetDifficulty: "moderate", budgetMultiplier: 120, enemies: { o1: setup({ crOverride: "5" }) } }),
      characters: party(),
      creatures: [ogre("o1")],
    });
    expect(calc.official.target.value).toBe(3600);
    expect(calc.official.target.remaining).toBe(1800);
    expect(calc.official.difficulty).toBe("Low");
  });
});

describe("encounter warnings", () => {
  const setup = (over = {}) => ({ included: true, count: 1, hpPercent: 100, acDelta: 0, damageMultiplier: 1, ...over });
  const ids = (enemies: Record<string, ReturnType<typeof setup>>, creatures: ReturnType<typeof ogre>[], extra = {}) =>
    calculateEncounter({ encounter: makeEncounter({ enemies, ...extra }), characters: party(), creatures }).official.warnings.map((w) => w.id);

  test("Many Creatures: more than twice the party", () => {
    expect(ids({ o1: setup({ count: 9 }) }, [ogre("o1", { challengeRating: "1/8" })])).toContain("many");
    expect(ids({ o1: setup({ count: 8 }) }, [ogre("o1", { challengeRating: "1/8" })])).not.toContain("many");
  });

  test("Powerful Creature: CR above the party's average level", () => {
    expect(ids({ o1: setup() }, [ogre("o1", { challengeRating: "7" })])).toContain("powerful");
    expect(ids({ o1: setup() }, [ogre("o1", { challengeRating: "5" })])).not.toContain("powerful");
  });

  test("Stat Block Complexity: more than three different stat blocks", () => {
    const four = ["a", "b", "c", "d"].map((id) => ogre(id, { templateName: `T-${id}` }));
    const enemies = Object.fromEntries(four.map((c) => [c.id, setup()]));
    expect(ids(enemies, four)).toContain("complexity");
    expect(ids(Object.fromEntries(four.slice(0, 3).map((c) => [c.id, setup()])), four.slice(0, 3))).not.toContain("complexity");
  });

  test("Above High and Over Budget", () => {
    const big = [ogre("o1", { challengeRating: "5" })];
    expect(ids({ o1: setup({ count: 4 }) }, big)).toContain("above-high");
    const warnings = ids({ o1: setup({ count: 2 }) }, big, { targetDifficulty: "low" });
    expect(warnings).toContain("over-budget");
    expect(warnings).not.toContain("above-high");
  });

  test("Modified Creature: changed stats without a CR re-rating", () => {
    expect(ids({ o1: setup({ hpPercent: 150 }) }, [ogre("o1")])).toContain("modified");
    expect(ids({ o1: setup({ hpPercent: 110 }) }, [ogre("o1")])).not.toContain("modified");
    expect(ids({ o1: setup({ hpPercent: 150, crOverride: "3" }) }, [ogre("o1")])).not.toContain("modified");
  });

  test("warnings never change the XP", () => {
    const calc = calculateEncounter({ encounter: makeEncounter({ enemies: { o1: setup({ count: 9, hpPercent: 200 }) } }), characters: party(), creatures: [ogre("o1")] });
    expect(calc.official.xp).toBe(9 * 450);
  });
});
