import { Character, Creature, CreatureTrait, Encounter } from "@/lib/types";

/** A minimal, valid `Character` for tests — override only what a case cares about. */
export function makeCharacter(over: Partial<Character> = {}): Character {
  return {
    id: "char-1",
    campaignId: "camp-1",
    name: "Tester",
    race: "Human",
    className: "Fighter",
    level: 5,
    role: "",
    heroicInspiration: false,
    initiative: 0,
    combat: {
      hp: 40,
      maxHp: 40,
      tempHp: 0,
      ac: 16,
      speed: 30,
      passivePerception: 10,
      passiveInvestigation: 10,
      passiveInsight: 10,
      conditions: [],
      exhaustion: 0,
    },
    stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
    resources: [],
    spellSlots: [],
    knownSpells: [],
    features: [],
    attacks: [],
    savingThrowProficiencies: [],
    skillProficiencies: [],
    resistances: [],
    immunities: [],
    vulnerabilities: [],
    advantages: [],
    senses: [],
    languages: [],
    toolProficiencies: [],
    armorProficiencies: [],
    weaponProficiencies: [],
    inventory: [],
    currency: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
    notes: "",
    quickNotes: [],
    ...over,
  };
}

export function makeFeature(name: string, over: Partial<Character["features"][number]> = {}): Character["features"][number] {
  return { id: `feat-${name}`, name, source: "Class", group: "other", originType: "class", ...over };
}

export function makeAttack(over: Partial<Character["attacks"][number]> = {}): Character["attacks"][number] {
  return { id: "atk-1", name: "Longsword", attackType: "melee", attackBonus: 7, damage: "1d8 +4", properties: [], proficient: true, ...over };
}

export function makeSpell(over: Partial<Character["knownSpells"][number]> = {}): Character["knownSpells"][number] {
  return { id: "spell-1", name: "Fire Bolt", level: 0, source: "Class", ...over };
}

export function makeCreature(over: Partial<Creature> = {}): Creature {
  return {
    id: "cr-1",
    campaignId: "camp-1",
    category: "enemy",
    templateName: "Ogre",
    name: "Ogre",
    ac: 11,
    hp: 59,
    maxHp: 59,
    tempHp: 0,
    speed: 40,
    stats: { str: 19, dex: 8, con: 16, int: 5, wis: 7, cha: 7 },
    challengeRating: "2",
    traits: [],
    conditions: [],
    exhaustion: 0,
    ...over,
  };
}

export function makeTrait(over: Partial<CreatureTrait> & { name: string }): CreatureTrait {
  return { group: "action", ...over };
}

export function makeEncounter(over: Partial<Encounter> = {}): Encounter {
  return {
    id: "enc-1",
    campaignId: "camp-1",
    name: "Test encounter",
    targetRounds: 4,
    resourceMode: "current",
    targetDifficulty: "high",
    budgetMultiplier: 100,
    allies: {},
    enemies: {},
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}
