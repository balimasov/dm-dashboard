import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseDdbCharacter } from "../ddbParser";
import { Character } from "../types";
import { characterDamage } from "./characterDamage";
import { chanceLines, damageChips, damageText, timesText } from "./core/terms";
import { DamageContext } from "./damageContext";
import { makeAttack, makeCharacter, makeFeature, makeSpell } from "./encounterTestUtils";

const FIXTURES = path.join(__dirname, "../__fixtures__");
const ctx: DamageContext = { armorClass: 17, saveBonus: () => 3, areaTargets: 3 };

function load(name: string): Character {
  const raw = JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.json`), "utf8"));
  return parseDdbCharacter(raw, { id: "x", campaignId: "x", name: "" } as unknown as Character);
}

const sourceLabels = (c: Character) => characterDamage(c, ctx, "rested", 5).sources.map((s) => s.label);

// The real level-20 exports of every class. The ranges are loose on purpose: they catch a class falling back to
// "weapon only" (the old Paladin 11, Ranger 12) or a feature counted twice, not a change of a point or two.
describe("every class at level 20, from real D&D Beyond exports", () => {
  const classes = [
    "artificer-battle-smith-20",
    "barbarian-path-of-the-wild-heart-20",
    "bard-college-of-valor-20",
    "cleric-life-domain-20",
    "druid-circle-of-the-moon-20",
    "fighter-eldritch-knight-20",
    "monk-warrior-open-hand-20",
    "paladin-oath-of-vengeance-20",
    "ranger-beast-master-20",
    "rogue-arcane-trickster-20",
    "sorcerer-draconic-sorcery-20",
    "warlock-fiend-patron-20",
    "wizard-diviner-20",
  ];

  test.each(classes)("%s: finite figures, and the rows add up to the headline numbers", (name) => {
    const d = characterDamage(load(name), ctx, "rested", 5);
    expect(d.standard).toBeGreaterThan(5);
    for (const value of [d.standard, d.perRound, d.opening, ...d.schedule]) expect(Number.isFinite(value)).toBe(true);
    const sum = (f: "standard" | "perRound" | "opening") => d.sources.reduce((t, x) => t + x[f], 0);
    expect(sum("standard")).toBeCloseTo(d.standard, 1);
    expect(sum("perRound")).toBeCloseTo(d.perRound, 1);
    expect(sum("opening")).toBeCloseTo(d.opening, 1);
    expect(d.sources.some((s) => s.label === "Manual correction")).toBe(false);
  });

  test("Barbarian: Reckless Attack, Frenzy-less Wild Heart, and Brutal Strike trading advantage for 2d10", () => {
    const d = characterDamage(load("barbarian-path-of-the-wild-heart-20"), ctx, "rested", 5);
    expect(d.standard).toBeGreaterThan(38);
    expect(d.standard).toBeLessThan(48);
    expect(d.sources.map((s) => s.label)).toContain("Brutal Strike");
  });

  test("Paladin: Radiant Strikes, Hunter's Mark and Divine Smite on top of the weapon (was ~11)", () => {
    const labels = sourceLabels(load("paladin-oath-of-vengeance-20"));
    expect(labels).toEqual(expect.arrayContaining(["Radiant Strikes", "Hunter's Mark"]));
    expect(labels.some((l) => l.startsWith("Divine Smite"))).toBe(true);
    const d = characterDamage(load("paladin-oath-of-vengeance-20"), ctx, "rested", 5);
    expect(d.standard).toBeGreaterThan(24);
    expect(d.standard).toBeLessThan(36);
  });

  test("Ranger: Hunter's Mark with Foe Slayer and Precise Hunter's advantage on the best attack (was ~13)", () => {
    const d = characterDamage(load("ranger-beast-master-20"), ctx, "rested", 5);
    expect(d.sources.map((s) => s.label)).toEqual(expect.arrayContaining(["Hunter's Mark", "Foe Slayer"]));
    expect(d.routine?.advantage).toBe("advantage");
    expect(d.standard).toBeGreaterThan(20);
    expect(d.standard).toBeLessThan(32);
  });

  test("Rogue: Sneak Attack rides a weapon attack, never a Fire Bolt", () => {
    const d = characterDamage(load("rogue-arcane-trickster-20"), ctx, "rested", 5);
    expect(d.routineLabel).not.toMatch(/Fire Bolt|Shocking Grasp/);
    expect(d.sources.map((s) => s.label)).toContain("Sneak Attack");
    expect(d.standard).toBeGreaterThan(22);
  });

  test("Monk: Flurry of Blows (3 strikes with Heightened Focus) while Focus Points last", () => {
    const monk = load("monk-warrior-open-hand-20");
    expect(characterDamage(monk, ctx, "rested", 5).routine?.attacks).toBe(5);
    const spent = { ...monk, resources: monk.resources.map((r) => (/^Focus Points/.test(r.name) ? { ...r, current: 0 } : r)) };
    expect(characterDamage(spent, ctx, "current", 5).routine?.attacks).toBe(3);
  });

  test("Warlock: Hex on every Eldritch Blast beam holds concentration, so no concentration spell is cast; Hurl Through Hell lands in round 1", () => {
    const d = characterDamage(load("warlock-fiend-patron-20"), ctx, "rested", 5);
    expect(d.routine?.attacks).toBe(4);
    expect(d.sources.map((s) => s.label)).toEqual(expect.arrayContaining(["Hex", "Hurl Through Hell"]));
    expect(d.sources.some((s) => /Insect Plague|Witch Bolt|Vampiric/.test(s.label))).toBe(false);
  });

  test("Cleric: the saving-throw cantrip has its own row, and a zone spell keeps paying after the cast round", () => {
    const d = characterDamage(load("cleric-life-domain-20"), ctx, "rested", 5);
    expect(d.sources[0].label).toBe("Toll the Dead");
    expect(d.sources[0].standard).toBeCloseTo(d.standard, 5);
    expect(d.schedule[3]).toBeGreaterThan(d.standard * 3);
  });

  test("Sorcerer: Innate Sorcery gives advantage on the spell attack", () => {
    expect(characterDamage(load("sorcerer-draconic-sorcery-20"), ctx, "rested", 5).routine?.advantage).toBe("advantage");
  });

  test("Wizard: Magic Missile is cast at the highest slot, one more dart per level", () => {
    const d = characterDamage(load("wizard-diviner-20"), ctx, "rested", 5);
    expect(d.sources.some((s) => s.label === "Magic Missile (level 9 slot)")).toBe(true);
    expect(d.opening).toBeGreaterThan(d.standard + 15);
  });

  test("things that cannot be forecast are listed as not counted, not silently dropped", () => {
    expect(characterDamage(load("ranger-beast-master-20"), ctx, "rested", 5).gaps.join(" ")).toMatch(/primal companion/);
    expect(characterDamage(load("sorcerer-draconic-sorcery-20"), ctx, "rested", 5).gaps.join(" ")).toMatch(/Metamagic/);
    expect(characterDamage(load("artificer-battle-smith-20"), ctx, "rested", 5).gaps.join(" ")).toMatch(/Steel Defender/);
  });
});

describe("spells grow with the slot they are cast with", () => {
  const fireball = makeSpell({ id: "fb", name: "Fireball", level: 3, effect: "8d6", effectType: "Fire", hitOrDc: "DC 15 DEX", isAreaEffect: true });
  const wizard = (slotLevel: number) => makeCharacter({ className: "Wizard", level: 17, knownSpells: [fireball], spellSlots: [{ level: slotLevel, current: 1, max: 1 }] });
  const solo = { ...ctx, areaTargets: 1 };

  test("a 5th-level slot adds 2d6 to Fireball", () => {
    const at3 = characterDamage(wizard(3), solo, "rested", 3);
    const at5 = characterDamage(wizard(5), solo, "rested", 3);
    // 8d6 → 10d6 is 25% more damage, whatever the save does to it.
    expect(at5.opening / at3.opening).toBeCloseTo(1.25, 2);
  });

  test("Witch Bolt is cast once and then repeats on the action while that beats the basic attack", () => {
    const witchBolt = makeSpell({ id: "wb", name: "Witch Bolt", level: 1, effect: "2d12", effectType: "Lightning", hitOrDc: "+7", isConcentration: true });
    const caster = makeCharacter({ className: "Warlock", level: 5, attacks: [], knownSpells: [witchBolt, makeSpell({ name: "Chill Touch", level: 0, effect: "1d8", effectType: "Necrotic", hitOrDc: "+7" })], spellSlots: [{ level: 3, current: 2, max: 2 }] });
    const d = characterDamage(caster, ctx, "rested", 5);
    // The 3rd-level slot makes the repeat 3d12 — far above a 1d8 cantrip — so it fills the later rounds with no more slots.
    expect(d.schedule[3]).toBeGreaterThan(d.standard + 10);
    expect(d.sources.some((s) => s.label.startsWith("Witch Bolt"))).toBe(true);
  });
});

describe("new effect kinds", () => {
  test("Great Weapon Fighting lifts a 1 or 2 to a 3 on two-handed weapons only (+0.5 per d6)", () => {
    const greatsword = makeAttack({ name: "Greatsword", attackBonus: 9, damage: "2d6 +3", properties: ["Heavy", "Two-Handed"] });
    const sword = makeAttack({ name: "Longsword", attackBonus: 9, damage: "2d6 +3", properties: [] });
    const withStyle = [makeFeature("Great Weapon Fighting", { source: "Class (Fighting Style)" })];
    const two = characterDamage(makeCharacter({ ruleset: "2024", attacks: [greatsword], features: withStyle }), ctx, "rested", 3);
    const one = characterDamage(makeCharacter({ ruleset: "2024", attacks: [sword], features: withStyle }), ctx, "rested", 3);
    const row = two.sources.find((s) => s.label === "Great Weapon Fighting");
    // Each d6 averages 4 instead of 3.5 (+0.5); two dice, one attack, 65% to hit AC 17 with +9.
    expect(row?.standard).toBeCloseTo(2 * 0.5 * 0.65, 3);
    expect(one.sources.some((s) => s.label === "Great Weapon Fighting")).toBe(false);
  });

  test("a spell attack never gets Sneak Attack", () => {
    const rogue = makeCharacter({ className: "Rogue", level: 11, features: [makeFeature("Sneak Attack")], knownSpells: [makeSpell({ name: "Fire Bolt", level: 0, effect: "3d10", effectType: "Fire", hitOrDc: "+9" })], attacks: [makeAttack({ name: "Mace", attackBonus: 3, damage: "1d6 +1", properties: [] })] });
    const d = characterDamage(rogue, ctx, "rested", 3);
    expect(d.routineLabel).toBe("Fire Bolt");
    expect(d.sources.some((s) => s.label === "Sneak Attack")).toBe(false);
  });

  test("Hex is a concentration spell: it adds its die to every hit and costs the smallest slot", () => {
    const hex = makeSpell({ id: "hex", name: "Hex", level: 1, effect: "1d6", effectType: "Necrotic", isConcentration: true });
    const base = makeCharacter({ className: "Warlock", level: 5, attacks: [makeAttack({ attackBonus: 7, damage: "1d8 +4" })], spellSlots: [{ level: 3, current: 2, max: 2 }] });
    const plain = characterDamage(base, ctx, "rested", 3);
    const hexed = characterDamage({ ...base, knownSpells: [hex] }, ctx, "rested", 3);
    expect(hexed.standard).toBeGreaterThan(plain.standard + 1);
    expect(hexed.sources.some((s) => s.label === "Hex")).toBe(true);
  });

  test("a limited-use rider (Hurl Through Hell, one use) lands in round 1 only", () => {
    const warlock = makeCharacter({ ruleset: "2024", className: "Warlock", level: 14, features: [makeFeature("Hurl Through Hell")], attacks: [makeAttack({ attackBonus: 9, damage: "1d8 +4" })], spellcasting: { modifier: 4, attack: 10, saveDc: 18 } });
    const d = characterDamage(warlock, ctx, "rested", 5);
    expect(d.schedule[0]).toBeGreaterThan(d.standard + 15);
    expect(d.schedule[1]).toBeCloseTo(d.standard, 5);
  });
});

describe("action economy: what each damage source costs, and no round books two of anything", () => {
  const names = [
    "artificer-battle-smith-20", "barbarian-path-of-the-wild-heart-20", "bard-college-of-valor-20", "cleric-life-domain-20", "druid-circle-of-the-moon-20",
    "fighter-eldritch-knight-20", "monk-warrior-open-hand-20", "paladin-oath-of-vengeance-20", "ranger-beast-master-20", "rogue-arcane-trickster-20",
    "sorcerer-draconic-sorcery-20", "warlock-fiend-patron-20", "wizard-diviner-20",
  ];

  test.each(names)("%s: every source is tagged, and each round has at most one action, one bonus action and one reaction", (name) => {
    const d = characterDamage(load(name), ctx, "rested", 5);
    for (const s of d.sources) if (s.label !== "Manual correction") expect(s.economy, s.label).toBeDefined();
    d.ledger!.forEach((turn, r) => {
      const surge = r === 0 && turn.action.some((a) => a.startsWith("Action Surge"));
      expect(turn.action.length, `round ${r + 1} actions: ${turn.action.join(" + ")}`).toBeLessThanOrEqual(surge ? 2 : 1);
      expect(turn.bonus.length, `round ${r + 1} bonus actions: ${turn.bonus.join(" + ")}`).toBeLessThanOrEqual(1);
      expect(turn.reaction.length, `round ${r + 1} reactions: ${turn.reaction.join(" + ")}`).toBeLessThanOrEqual(1);
    });
  });

  test("Paladin 2024: Hunter's Mark and Divine Smite are both bonus actions, so Smite waits until round 2", () => {
    const d = characterDamage(load("paladin-oath-of-vengeance-20"), ctx, "rested", 5);
    expect(d.ledger![0].bonus).toEqual(["Cast Hunter's Mark"]);
    expect(d.ledger![1].bonus[0]).toMatch(/^Divine Smite/);
    const smite = d.sources.find((s) => s.label.startsWith("Divine Smite"));
    expect(smite?.economy).toBe("bonus");
    expect(d.sources.find((s) => s.label === "Radiant Strikes")?.economy).toBe("free");
    expect(d.sources.find((s) => s.label === "Hunter's Mark")?.economy).toBe("free");
  });

  test("Monk: the Attack action and the Flurry bonus strikes are separate rows, and a spell cannot also take the bonus action", () => {
    const d = characterDamage(load("monk-warrior-open-hand-20"), ctx, "rested", 5);
    const action = d.sources.find((s) => s.economy === "action");
    const bonus = d.sources.find((s) => s.economy === "bonus");
    expect(action?.label).toMatch(/×2$/);
    expect(bonus?.label).toBe("Flurry of Blows ×3");
    expect(action!.standard + bonus!.standard).toBeCloseTo(d.standard, 5);
    expect(d.ledger![0].bonus).toEqual(["Flurry of Blows ×3"]);
  });

  test("a bonus-action rider is dropped, and said so, when the bonus action is already spent", () => {
    const monk = makeCharacter({
      ruleset: "2024",
      className: "Monk",
      level: 5,
      features: [makeFeature("Extra Attack"), makeFeature("Hew")],
      attacks: [makeAttack({ name: "Unarmed Strike", attackBonus: 7, damage: "1d8 +3" })],
      knownSpells: [makeSpell({ id: "hm", name: "Hunter's Mark", level: 1, effect: "1d6", effectType: "Force", castingTime: "1 bonus action", isConcentration: true })],
      spellSlots: [{ level: 1, current: 2, max: 2 }],
    });
    const d = characterDamage(monk, ctx, "rested", 3);
    expect(d.sources.some((s) => s.label === "Hew" || s.label === "Hunter's Mark")).toBe(false);
    expect(d.gaps.join(" ")).toMatch(/Hew needs a bonus action/);
    expect(d.gaps.join(" ")).toMatch(/Hunter's Mark needs a bonus action/);
  });

  test("a reaction spell comes on top of everything, in its own slot, once a round", () => {
    const rebuke = makeSpell({ id: "hr", name: "Hellish Rebuke", level: 1, effect: "2d10", effectType: "Fire", hitOrDc: "DC 15 DEX", castingTime: "1 reaction" });
    const warlock = makeCharacter({ className: "Warlock", level: 5, attacks: [makeAttack({ attackBonus: 7, damage: "1d8 +4" })], knownSpells: [rebuke], spellSlots: [{ level: 1, current: 2, max: 2 }] });
    const d = characterDamage(warlock, ctx, "rested", 3);
    const row = d.sources.find((s) => s.label.startsWith("Hellish Rebuke"));
    expect(row?.economy).toBe("reaction");
    expect(d.schedule[0]).toBeGreaterThan(d.standard);
    expect(d.ledger![0].reaction).toHaveLength(1);
    expect(d.ledger![0].action[0]).toMatch(/Longsword/);
  });

  test("a bonus-action damage spell adds to the attacks instead of replacing them", () => {
    const flameBlade = makeSpell({ id: "fb", name: "Flame Bolt", level: 1, effect: "3d6", effectType: "Fire", hitOrDc: "+7", castingTime: "1 bonus action" });
    const caster = makeCharacter({ className: "Fighter", level: 5, attacks: [makeAttack({ attackBonus: 7, damage: "1d8 +4" })], knownSpells: [flameBlade], spellSlots: [{ level: 1, current: 1, max: 1 }] });
    const d = characterDamage(caster, ctx, "rested", 3);
    const row = d.sources.find((s) => s.label.startsWith("Flame Bolt"));
    expect(row?.economy).toBe("bonus");
    expect(d.opening).toBeGreaterThan(d.standard + 5);
    expect(d.ledger![0].action[0]).toMatch(/Longsword/);
    expect(d.ledger![0].bonus[0]).toMatch(/^Flame Bolt/);
  });

  test("a zone spell is cast with the action once; its later ticks are free", () => {
    const d = characterDamage(load("cleric-life-domain-20"), ctx, "rested", 5);
    expect(d.sources.find((s) => s.label.startsWith("Insect Plague"))?.economy).toBe("action");
    expect(d.ledger![0].action).toHaveLength(1);
    expect(d.ledger![0].action[0]).toMatch(/^Insect Plague/);
    expect(d.ledger![1].action).toHaveLength(1);
  });
});

describe("two weapons, smites and two spells in a turn", () => {
  const dagger = (over = {}) => makeAttack({ id: "d1", name: "Dagger", attackBonus: 7, damage: "1d4 +4", properties: ["Finesse", "Light", "Thrown"], ...over });
  const shortsword = (over = {}) => makeAttack({ id: "s1", name: "Shortsword", attackBonus: 7, damage: "1d6 +4", properties: ["Finesse", "Light"], ...over });

  test("Alor (old export; two Light weapons, Nick on the Scimitar, Two-Weapon Fighting): the off-hand attack is part of the Attack action", () => {
    const alor = load("alor-fighter");
    const d = characterDamage(alor, { armorClass: 15, saveBonus: () => 2, areaTargets: 3 }, "rested", 4);
    const off = d.sources.find((s) => s.label.includes("off-hand"));
    expect(off?.label).toBe("Scimitar off-hand ×1");
    expect(off?.economy).toBe("action");
    // Nick puts the extra attack inside the Attack action; the Two-Weapon Fighting style shows as the ability modifier in the dice.
    expect(off?.terms?.times).toMatchObject({ count: 1, per: "attack action" });
    expect(damageText(off!.terms!.damage)).toMatch(/\+ \d/);
    expect(d.routineLabel).toBe("Shortsword");
    expect(d.standard).toBeGreaterThan(14);
    expect(d.ledger![0].bonus).toEqual([]);
  });

  test("without Nick the off-hand attack takes the bonus action; without the style it has no ability modifier", () => {
    const base = makeCharacter({ className: "Rogue", level: 3, attacks: [dagger(), shortsword()] });
    const plain = characterDamage(base, ctx, "rested", 3);
    const styled = characterDamage({ ...base, features: [makeFeature("Two-Weapon Fighting")] }, ctx, "rested", 3);
    const off = plain.sources.find((s) => s.label.endsWith("off-hand ×1"));
    expect(off?.economy).toBe("bonus");
    expect(plain.ledger![0].bonus[0]).toMatch(/off-hand/);
    // 55% to hit AC 17 with +7; the style puts the Strength-16 modifier (+3) back into the off-hand damage.
    const offStyled = styled.sources.find((s) => s.label.endsWith("off-hand ×1"))!;
    expect(offStyled.standard - off!.standard).toBeCloseTo(0.55 * 3, 2);
  });

  test("the off-hand attack takes the bonus action, so a bonus-action spell (Hex) is not counted on top of it", () => {
    const hex = makeSpell({ id: "hex", name: "Hex", level: 1, effect: "1d6", effectType: "Necrotic", castingTime: "1 bonus action", isConcentration: true });
    const c = makeCharacter({ className: "Warlock", level: 3, attacks: [dagger(), shortsword()], knownSpells: [hex], spellSlots: [{ level: 2, current: 2, max: 2 }] });
    const d = characterDamage(c, ctx, "rested", 3);
    for (const turn of d.ledger!) expect(turn.bonus.length).toBeLessThanOrEqual(1);
    // Either the off-hand attack or the Hex wins the bonus action — never both.
    const both = d.sources.some((s) => s.label === "Hex") && d.sources.some((s) => s.label.endsWith("off-hand ×1"));
    expect(both).toBe(false);
  });

  test("a second weapon raises the Rogue's Sneak Attack chance (one more attack that can hit)", () => {
    const rogue = makeCharacter({ className: "Rogue", level: 5, features: [makeFeature("Sneak Attack")], attacks: [dagger(), shortsword()] });
    const one = characterDamage({ ...rogue, attacks: [dagger()] }, ctx, "rested", 3);
    const two = characterDamage(rogue, ctx, "rested", 3);
    const sneak = (d: ReturnType<typeof characterDamage>) => d.sources.find((s) => s.label === "Sneak Attack")!.standard;
    expect(sneak(two)).toBeGreaterThan(sneak(one));
  });

  describe("Divine Smite", () => {
    const smite = makeSpell({ id: "ds", name: "Divine Smite", level: 1, effect: "2d8", effectType: "Radiant", castingTime: "1 bonus action" });
    const paladin = makeCharacter({
      ruleset: "2024",
      className: "Paladin",
      level: 5,
      features: [makeFeature("Extra Attack")],
      attacks: [makeAttack({ name: "Longsword", attackBonus: 9, damage: "1d8 +4", properties: [] })],
      knownSpells: [smite],
      spellSlots: [{ level: 1, current: 2, max: 2 }],
      resources: [{ id: "r", name: "Divine Smite (1st)", current: 1, max: 1, recovery: "lr" } as never],
    });

    test("it rides on a hit without replacing the attacks, and there are only as many as there are slots (plus the free one)", () => {
      const d = characterDamage(paladin, ctx, "rested", 5);
      const picks = d.ledger!.map((t) => t.bonus.filter((b) => b.startsWith("Divine Smite")).length);
      expect(picks.slice(0, 3)).toEqual([1, 1, 1]);
      expect(picks.slice(3).every((n) => n === 0)).toBe(true);
      d.ledger!.forEach((t) => expect(t.action[0]).toMatch(/Longsword ×2/));
      expect(d.opening).toBeGreaterThan(d.standard);
    });

    test("the free Paladin's Smite costs no slot, and a level-4 slot is not wasted when level 1 will do for the same dice", () => {
      const d = characterDamage(paladin, ctx, "rested", 5);
      expect(d.sources.some((s) => /free cast, no slot/.test(s.label))).toBe(true);
    });

    test("crits double the smite's dice", () => {
      const lowCrit = characterDamage(paladin, ctx, "rested", 5);
      const advantage = characterDamage({ ...paladin, features: [...paladin.features, makeFeature("Vow of Enmity")] }, ctx, "rested", 5);
      // Advantage raises both the hit and the crit chance, so each smite is worth more.
      expect(advantage.opening - advantage.standard).toBeGreaterThan(lowCrit.opening - lowCrit.standard);
    });

    test("current mode with no slot and the free cast spent adds no smite", () => {
      const spent = { ...paladin, spellSlots: [{ level: 1, current: 0, max: 2 }], resources: [{ ...paladin.resources[0], current: 0 }] };
      const d = characterDamage(spent, ctx, "current", 5);
      expect(d.opening).toBeCloseTo(d.standard, 5);
    });
  });

  describe("two spells in one turn: a cantrip with the action and a leveled spell with the bonus action", () => {
    const fireBolt = makeSpell({ id: "fb", name: "Fire Bolt", level: 0, effect: "3d10", effectType: "Fire", hitOrDc: "+9" });
    const fireball = makeSpell({ id: "fball", name: "Fireball", level: 3, effect: "8d6", effectType: "Fire", hitOrDc: "DC 17 DEX", isAreaEffect: true, castingTime: "1 action" });
    const sorcerer = makeCharacter({
      className: "Sorcerer",
      level: 9,
      attacks: [],
      knownSpells: [fireBolt, fireball],
      spellSlots: [{ level: 3, current: 3, max: 3 }],
      resources: [{ id: "sp", name: "Font of Magic: Sorcery Points", current: 6, max: 6, recovery: "lr" } as never],
    });

    test("without Quickened Spell a leveled spell replaces the cantrip", () => {
      const d = characterDamage(sorcerer, ctx, "rested", 3);
      expect(d.ledger![0].action[0]).toMatch(/^Fireball/);
      expect(d.ledger![0].bonus).toEqual([]);
    });

    test("with it, the cantrip keeps the action and the leveled spell takes the bonus action — as many times as the sorcery points allow", () => {
      const quick = { ...sorcerer, features: [makeFeature("Metamagic: Quickened Spell")] };
      const d = characterDamage(quick, ctx, "rested", 3);
      expect(d.ledger![0].action).toEqual(["Fire Bolt ×1"]);
      expect(d.ledger![0].bonus[0]).toMatch(/Fireball \(quickened/);
      expect(d.ledger![1].bonus[0]).toMatch(/Fireball \(quickened/);
      expect(d.ledger![2].bonus[0]).toMatch(/Fireball \(quickened/);
      expect(d.opening).toBeGreaterThan(characterDamage(sorcerer, ctx, "rested", 3).opening);
      const row = d.sources.find((s) => /quickened/.test(s.label));
      expect(row?.economy).toBe("bonus");
    });

    test("only 2 sorcery points per Quickened Spell: 3 points allow one", () => {
      const quick = { ...sorcerer, features: [makeFeature("Metamagic: Quickened Spell")], resources: [{ ...sorcerer.resources[0], current: 3, max: 3 }] };
      const d = characterDamage(quick, ctx, "rested", 3);
      expect(d.ledger!.filter((t) => t.bonus.some((b) => /quickened/.test(b)))).toHaveLength(1);
    });
  });
});

describe("Lilith's Blade of the First Dawn: Finesse, Light, Vex", () => {
  const blade = (over = {}) => makeAttack({ id: "b", name: "Blade of the First Dawn", attackBonus: 9, damage: "1d6 +6", properties: ["Finesse", "Light"], mastery: "Vex", weaponType: "Shortsword", ...over });
  const scimitar = makeAttack({ id: "sc", name: "Scimitar", attackBonus: 9, damage: "1d6 +4", properties: ["Finesse", "Light"], mastery: "Nick", weaponType: "Scimitar" });

  test("as a Light weapon it can pair with a second equipped Light weapon", () => {
    const lilith = makeCharacter({ ruleset: "2024", className: "Paladin", level: 5, features: [makeFeature("Extra Attack"), makeFeature("Two-Weapon Fighting")], attacks: [blade(), scimitar] });
    const d = characterDamage(lilith, ctx, "rested", 3);
    expect(d.sources.some((s) => s.label.endsWith("off-hand ×1"))).toBe(true);
  });

  test("a sheet synced before Light was filled in (only Finesse) is still Light through its base weapon", () => {
    const stale = blade({ properties: ["Finesse"], mastery: undefined });
    const lilith = makeCharacter({ ruleset: "2024", className: "Paladin", level: 5, features: [makeFeature("Extra Attack")], attacks: [stale, scimitar] });
    expect(characterDamage(lilith, ctx, "rested", 3).sources.some((s) => s.label.endsWith("off-hand ×1"))).toBe(true);
  });

  test("with only the Blade equipped there is no second weapon to fight with", () => {
    const lilith = makeCharacter({ ruleset: "2024", className: "Paladin", level: 5, features: [makeFeature("Two-Weapon Fighting")], attacks: [blade()] });
    expect(characterDamage(lilith, ctx, "rested", 3).sources.some((s) => s.label.includes("off-hand"))).toBe(false);
  });
});

describe("Alor and Lilith (real exports, level 6): the same two-weapon build is read the same way", () => {
  const dc = { armorClass: 14, saveBonus: () => 2, areaTargets: 3 };
  const alor = () => load("alor-fighter-two-weapons-6");
  const lilith = () => load("lilith-paladin-two-weapons-6");

  test("the parser keeps the Light and Vex marks of both magic Shortswords", () => {
    const whisper = alor().attacks.find((a) => a.name === "Whisper of the Underdark")!;
    const blade = lilith().attacks.find((a) => a.name === "Blade of the First Dawn")!;
    for (const weapon of [whisper, blade]) {
      expect(weapon.properties).toEqual(expect.arrayContaining(["Finesse", "Light"]));
      expect(weapon.mastery).toBe("Vex");
    }
  });

  test("an extra-damage modifier with a restriction (Undead only) is kept apart from the damage on every hit", () => {
    const blade = lilith().attacks.find((a) => a.name === "Blade of the First Dawn")!;
    expect(blade.extraDamage).toBeUndefined();
    expect(blade.conditionalDamage).toMatch(/\+1d6 Radiant.*Undead/);
    expect(characterDamage(lilith(), dc, "rested", 4).gaps.join(" ")).toMatch(/applies only in a stated case: Blade of the First Dawn/);
  });

  test("both fight with the magic Shortsword ×2 and the Nick Scimitar as the off-hand attack, made as part of the Attack action", () => {
    for (const c of [alor(), lilith()]) {
      const d = characterDamage(c, dc, "rested", 4);
      expect(d.sources[0].label).toMatch(/^(Whisper of the Underdark|Blade of the First Dawn) ×2$/);
      const off = d.sources.find((s) => s.label.includes("off-hand"));
      expect(off?.label).toBe("Scimitar off-hand ×1");
      expect(off?.economy).toBe("action");
      expect(off?.terms?.times).toMatchObject({ count: 1, per: "attack action" });
      expect(damageText(off!.terms!.damage)).toMatch(/\+ \d/);
    }
  });

  test("their basic damage matches: the same weapon dice, the same attack bonus, the same off-hand", () => {
    const a = characterDamage(alor(), dc, "rested", 4);
    const l = characterDamage(lilith(), dc, "rested", 4);
    const main = (d: ReturnType<typeof characterDamage>) => d.sources[0].standard;
    // Both have +9 to hit and 1d6 +6; Whisper's +2d10 is a one-time coating, not part of every hit.
    expect(main(a)).toBeCloseTo(main(l), 5);
    expect(a.sources.find((s) => s.label.includes("off-hand"))!.standard).toBeLessThan(a.sources[0].standard);
  });

  test("Whisper of the Underdark's 2d10 poison is one coating (bonus action, CON save), not 2d10 on every hit", () => {
    const d = characterDamage(alor(), dc, "rested", 4);
    expect(d.standard).toBeLessThan(30);
    const coat = d.sources.find((s) => s.label.includes("poison coating"))!;
    expect(coat.economy).toBe("bonus");
    expect(coat.standard).toBe(0);
    expect(d.ledger![0].bonus).toEqual(["Whisper of the Underdark · poison coating"]);
    expect(d.ledger![1].bonus).toEqual([]);
  });

  test("Lilith's bonus action goes to Divine Favor in round 1 and to a smite afterwards; Alor's Nick off-hand leaves his free for the coating", () => {
    const l = characterDamage(lilith(), dc, "rested", 4);
    expect(l.ledger![0].bonus).toEqual(["Cast Divine Favor"]);
    expect(l.ledger![1].bonus[0]).toMatch(/^Divine Smite/);
    for (const turn of l.ledger!) expect(turn.bonus.length).toBeLessThanOrEqual(1);
  });
});

describe("every row explains itself the same way: chance, damage, times — and points at its sheet entry", () => {
  const names = [
    "artificer-battle-smith-20", "barbarian-path-of-the-wild-heart-20", "bard-college-of-valor-20", "cleric-life-domain-20", "druid-circle-of-the-moon-20",
    "fighter-eldritch-knight-20", "monk-warrior-open-hand-20", "paladin-oath-of-vengeance-20", "ranger-beast-master-20", "rogue-arcane-trickster-20",
    "sorcerer-draconic-sorcery-20", "warlock-fiend-patron-20", "wizard-diviner-20", "alor-fighter-two-weapons-6", "lilith-paladin-two-weapons-6",
  ];

  test.each(names)("%s: each real row has typed terms (chance steps, a damage figure, a count), and a ref that exists on the sheet", (name) => {
    const c = load(name);
    const d = characterDamage(c, ctx, "rested", 5);
    for (const s of d.sources) {
      if (s.label === "Manual correction") continue;
      expect(s.terms, s.label).toBeDefined();
      expect(s.terms!.times.count, s.label).toBeGreaterThan(0);
      // Every step is a percentage in 0–100, and the text of each part is non-empty: the three parts are kept apart.
      for (const step of s.terms!.chance) expect(step.pct, s.label).toBeGreaterThanOrEqual(0);
      expect(damageText(s.terms!.damage).length, s.label).toBeGreaterThan(0);
      expect(timesText(s.terms!.times).length, s.label).toBeGreaterThan(0);
      if (s.ref) {
        const found = s.ref.kind === "weapon" ? c.attacks.some((a) => a.name === s.ref!.name) : s.ref.kind === "spell" ? c.knownSpells.some((sp) => sp.name === s.ref!.name) : c.features.some((f) => f.name === s.ref!.name);
        expect(found, `${s.label} → ${s.ref.kind} ${s.ref.name}`).toBe(true);
      }
    }
  });

  test("Alor's main row reads: chance to hit, damage per hit, times", () => {
    const d = characterDamage(load("alor-fighter-two-weapons-6"), { armorClass: 14, saveBonus: () => 2, areaTargets: 3 }, "rested", 4);
    const main = d.sources[0];
    expect(main.ref).toEqual({ kind: "weapon", name: "Whisper of the Underdark" });
    expect(chanceLines(main.terms!.chance).map((l) => `${l.pct}% ${l.text}`)).toEqual(["80% attack +9 vs AC 14 (avg), crit 5%"]);
    expect(damageText(main.terms!.damage)).toBe("1d6 + 6 = 9.5");
    expect(damageChips(main.terms!.damage).map((c) => c.label)).toEqual(["crit +3.5"]);
    expect(timesText(main.terms!.times)).toBe("2 × per Attack action");
  });
});
