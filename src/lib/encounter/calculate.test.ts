import { describe, expect, test } from "vitest";
import { calculateEncounter, estimateRounds } from "./calculate";
import { makeAttack, makeCharacter, makeCreature, makeEncounter, makeTrait } from "./encounterTestUtils";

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

  test("the forecast stops at the round the enemies run out and tracks the party's HP too", () => {
    const calc = calculateEncounter({ encounter: makeEncounter({ enemies }), characters: party(), creatures: [ogre("o1")] });
    const { forecast, endRound, partyHpStart } = calc.duration;
    expect(endRound).toBe(forecast.length);
    expect(forecast[forecast.length - 1].enemyHpLeft).toBe(0);
    expect(forecast.slice(0, -1).every((row) => row.enemyHpLeft > 0)).toBe(true);
    expect(partyHpStart).toBe(party().reduce((t, c) => t + c.combat.hp, 0));
    let previous = partyHpStart;
    for (const row of forecast) {
      expect(row.partyHpLeft).toBeLessThanOrEqual(previous);
      expect(row.partyHpLeft).toBeGreaterThanOrEqual(0);
      previous = row.partyHpLeft;
    }
  });

  test("enemies deal less as their HP falls", () => {
    const rows = calculateEncounter({ encounter: makeEncounter({ enemies }), characters: party(), creatures: [ogre("o1")] }).duration.forecast;
    if (rows.length >= 2) expect(rows[1].enemyDamage).toBeLessThan(rows[0].enemyDamage + 1e-9);
  });

  test("no enemies means no forecast", () => {
    const calc = calculateEncounter({ encounter: makeEncounter(), characters: party(), creatures: [ogre("o1")] });
    expect(calc.duration.forecast).toEqual([]);
    expect(calc.duration.endRound).toBeNull();
  });

  test("estimateRounds interpolates within the round that finishes the fight", () => {
    expect(estimateRounds(150, [100, 100, 100])).toBeCloseTo(1.5, 5);
    expect(estimateRounds(0, [100])).toBe(0);
    expect(estimateRounds(1000, [100, 100])).toBeCloseTo(10, 5);
  });
});

describe("focus fire", () => {
  test("focused enemy fire adds up the three strongest attackers", () => {
    const strong = makeTrait({ name: "Slam", attack: { attackType: "melee", attackBonus: 12, damage: [{ dice: "6d10 +10" }] } });
    const brutes = ["a", "b", "c"].map((id) => makeCreature({ id, name: `Brute ${id}`, traits: [strong], challengeRating: "5" }));
    const include = { included: true, count: 1, hpPercent: 100, acDelta: 0, damageMultiplier: 1 };
    const calc = calculateEncounter({ encounter: makeEncounter({ enemies: { a: include, b: include, c: include } }), characters: party(), creatures: brutes });
    expect(calc.enemyTiles.focused).toBeGreaterThan(40);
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
    expect(calculateEncounter({ encounter: makeEncounter(), characters: [], creatures: [] }).official.difficulty).toBe("No Party");
  });
});

describe("counting NPCs and companions in the budget (house rule)", () => {
  const setup = (over = {}) => ({ included: true, count: 1, hpPercent: 100, acDelta: 0, damageMultiplier: 1, ...over });
  const mara = makeCreature({ id: "mara", category: "npc", name: "Mara", challengeRating: "1/2", experiencePoints: 100, traits: [] });
  const galen = makeCreature({ id: "galen", category: "npc", name: "Galen", challengeRating: "5", traits: [] });
  const run = (countAllies: boolean, creatures = [mara]) =>
    calculateEncounter({ encounter: makeEncounter({ countAllies, enemies: { o1: setup({ crOverride: "5" }) } }), characters: party(), creatures: [ogre("o1"), ...creatures] });

  test("off by default: the budget is the characters' only", () => {
    const calc = run(false);
    expect(calc.official.budget).toEqual({ low: 2000, moderate: 3000, high: 4400 });
    expect(calc.official.allyShares).toEqual([]);
  });

  test("a weak NPC adds a small fraction of a character", () => {
    const calc = run(true);
    // 100 XP against 1,800 XP (a CR 5 monster, the party's average level) = 0.056 of one of the four characters.
    expect(calc.official.allyShares[0].share).toBeCloseTo(100 / 1800, 5);
    expect(calc.official.budget.high).toBe(Math.round(4400 * (1 + 100 / 1800 / 4)));
    expect(calc.official.characterBudget).toEqual({ low: 2000, moderate: 3000, high: 4400 });
  });

  test("an ally at the party's level counts as a whole extra character, never more", () => {
    const calc = run(true, [galen, makeCreature({ id: "big", category: "companion", name: "Big", challengeRating: "10", traits: [] })]);
    expect(calc.official.allyShares.map((a) => a.share)).toEqual([1, 1]);
    expect(calc.official.budget.high).toBe(Math.round(4400 * (1 + 2 / 4)));
  });

  test("the characters-only rating is reported next to the adjusted one", () => {
    const calc = calculateEncounter({
      encounter: makeEncounter({ countAllies: true, enemies: { o1: setup({ xpOverride: 3050 }) } }),
      characters: party(),
      creatures: [ogre("o1"), galen],
    });
    expect(calc.official.charactersOnly).toBe("High");
    expect(calc.official.difficulty).toBe("Moderate");
  });

  test("a player-less encounter ignores the rule without dividing by zero", () => {
    const calc = calculateEncounter({ encounter: makeEncounter({ countAllies: true }), characters: [], creatures: [mara] });
    expect(calc.official.budget).toEqual({ low: 0, moderate: 0, high: 0 });
  });

  test("an excluded NPC does not count", () => {
    const calc = calculateEncounter({ encounter: makeEncounter({ countAllies: true, allies: { mara: { included: false } } }), characters: party(), creatures: [ogre("o1"), mara] });
    expect(calc.official.allyShares).toEqual([]);
  });
});
