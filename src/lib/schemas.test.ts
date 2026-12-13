import { describe, expect, it } from "vitest";
import { demoCharacters } from "./mockData";
import {
  aiOptionSchema,
  aiReplySchema,
  aiTacticalResponseSchema,
  assistantSuggestSchema,
  campaignUpdateSchema,
  characterUpdateSchema,
  creatureUpdateSchema,
  encounterCreateSchema,
  encounterUpdateSchema,
  journalEntryCreateSchema,
  journalEntryUpdateSchema,
  journalSessionCreateSchema,
  journalSessionUpdateSchema,
} from "./schemas";
import { Campaign, Creature } from "./types";

/** `id` is intentionally not part of the PATCH schema — routes always force `id: existing.id` themselves, so a body carrying one is expected to have it stripped. */
function keysExceptId(obj: object): string[] {
  return Object.keys(obj)
    .filter((k) => k !== "id")
    .sort();
}

/** Same `id`-stripping exception as `keysExceptId`, but for a full deep-equality comparison instead of just a key list. */
function withoutId<T extends { id?: unknown }>(obj: T): Omit<T, "id"> {
  const rest = { ...obj };
  delete rest.id;
  return rest;
}

describe("characterUpdateSchema", () => {
  it("accepts every field on the real demo characters without dropping any", () => {
    for (const character of demoCharacters) {
      const result = characterUpdateSchema.safeParse(character);
      expect(result.success).toBe(true);
      if (result.success) {
        // Deep equality, not just top-level keys — a nested schema (e.g.
        // `knownSpellSchema`) silently strips any field on the spell/feature/
        // resource object it doesn't know about, and a top-level key
        // comparison alone can't see that (confirmed: this test still
        // passed with `tags`/`isAreaEffect`/`isReaction` missing from
        // `knownSpellSchema` for weeks after `KnownSpell` itself gained
        // them, since the demo characters never carried those fields to
        // begin with — see the dedicated regression test below).
        expect(result.data).toEqual(withoutId(character));
      }
    }
  });

  it("rejects a body with the wrong type for a known field", () => {
    const result = characterUpdateSchema.safeParse({ level: "five" });
    expect(result.success).toBe(false);
  });

  it("doesn't silently strip a spell's D&D Beyond tags/isAreaEffect/isReaction — a real sync PATCH carries these", () => {
    const character = {
      ...demoCharacters[0],
      knownSpells: [
        { id: "s1", name: "Fireball", level: 3, source: "Class", tags: ["Damage"], isAreaEffect: true, isReaction: false },
      ],
    };
    const result = characterUpdateSchema.safeParse(character);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.knownSpells).toEqual(character.knownSpells);
    }
  });
});

describe("creatureUpdateSchema", () => {
  const sampleCreature: Creature = {
    id: "creature-1",
    campaignId: "campaign-1",
    category: "companion",
    templateName: "Otherworldly Steed",
    name: "Thunder",
    creatureType: "Celestial",
    size: "Large",
    ac: 13,
    armorDesc: "natural armor",
    proficiencyBonus: 3,
    hp: 20,
    maxHp: 25,
    hitDice: "3d10",
    tempHp: 0,
    speed: 60,
    speedDetail: "60 ft., fly 60 ft.",
    initiativeBonus: 1,
    stats: { str: 18, dex: 12, con: 14, int: 6, wis: 12, cha: 8 },
    savingThrows: { str: 4, dex: 1 },
    senses: "Passive Perception 11",
    languages: "Telepathy 1 mile",
    challengeRating: "None",
    skills: "Perception +1",
    traits: [
      { name: "Life Bond", description: "Regains HP with you.", group: "trait" },
      {
        name: "Hooves",
        description: "Melee Weapon Attack.",
        group: "action",
        recharge: "Recharge 5-6",
        attack: {
          attackType: "melee",
          attackKind: "spell",
          attackBonus: 7,
          range: "5",
          damage: [
            { dice: "2d6 +4", damageType: "bludgeoning" },
            { dice: "1d4", damageType: "radiant" },
          ],
        },
        save: { ability: "wis", dc: 15 },
        effects: [{ kind: "heal", amount: "2d6", label: "the rider only" }],
        spell: "Fireball",
        aoe: { shape: "sphere", size: 5 },
      },
    ],
    spellcasting: {
      ability: "cha",
      saveDc: 15,
      attackBonus: 7,
      spellGroups: [{ label: "At will", spells: ["Mage Hand"] }],
    },
    conditions: [],
    exhaustion: 0,
    concentrating: false,
    deathSaves: { successes: 0, failures: 0 },
    ownerCharacterId: "demo-lilith",
    source: "Find Steed",
    referenceUrl: "https://www.dndbeyond.com/monsters/otherworldly-steed",
    notes: "Summoned mount.",
    quickNotes: [{ id: "qn-1", text: "Watch its HP", createdAt: "2026-07-05T10:00:00.000Z" }],
    flaggedTraits: ["Life Bond"],
    hidden: false,
  };

  it("accepts every field on a realistic full creature", () => {
    const result = creatureUpdateSchema.safeParse(sampleCreature);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(keysExceptId(result.data)).toEqual(keysExceptId(sampleCreature));
    }
  });

  it("accepts a small partial update like a card would send", () => {
    const result = creatureUpdateSchema.safeParse({ hp: 15, deathSaves: { successes: 0, failures: 0 } });
    expect(result.success).toBe(true);
  });

  it("rejects an invalid category", () => {
    const result = creatureUpdateSchema.safeParse({ category: "villain" });
    expect(result.success).toBe(false);
  });

  it("accepts an explicit null on every clearable optional field — the 'clear this field' signal formValueToCreatureUpdates sends", () => {
    const result = creatureUpdateSchema.safeParse({
      avatarUrl: null,
      creatureType: null,
      size: null,
      alignment: null,
      armorDesc: null,
      proficiencyBonus: null,
      hitDice: null,
      speedDetail: null,
      initiativeBonus: null,
      savingThrows: null,
      senses: null,
      languages: null,
      challengeRating: null,
      experiencePoints: null,
      skills: null,
      damageVulnerabilities: null,
      damageResistances: null,
      damageImmunities: null,
      conditionImmunities: null,
      spellcasting: null,
      ownerCharacterId: null,
      source: null,
      referenceUrl: null,
      notes: null,
    });
    expect(result.success).toBe(true);
  });
});

describe("campaignUpdateSchema", () => {
  const sampleCampaign: Campaign = {
    id: "campaign-1",
    name: "Curse of the Ember Crown",
    notes: "A homebrew campaign about a cursed royal line.",
    createdAt: "2026-01-01T00:00:00.000Z",
    logoUrl: "data:image/png;base64,abc",
    quickLinks: [{ id: "link-1", label: "House rules", url: "https://example.com/rules" }],
  };

  it("accepts every field on a realistic full campaign", () => {
    const result = campaignUpdateSchema.safeParse(sampleCampaign);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(keysExceptId(result.data)).toEqual(keysExceptId(sampleCampaign));
    }
  });

  it("rejects a body that isn't an object", () => {
    const result = campaignUpdateSchema.safeParse("not an object");
    expect(result.success).toBe(false);
  });
});

describe("journalEntryCreateSchema", () => {
  it("accepts a minimal valid body with no sessionId", () => {
    const result = journalEntryCreateSchema.safeParse({ campaignId: "campaign-1", text: "<p>Hello</p>" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ campaignId: "campaign-1", text: "<p>Hello</p>" });
    }
  });

  it("accepts a body with an explicit sessionId", () => {
    const result = journalEntryCreateSchema.safeParse({ campaignId: "campaign-1", sessionId: "session-1", text: "<p>Hi</p>" });
    expect(result.success).toBe(true);
  });

  it("rejects an empty text", () => {
    const result = journalEntryCreateSchema.safeParse({ campaignId: "campaign-1", text: "" });
    expect(result.success).toBe(false);
  });

  it("rejects a missing campaignId", () => {
    const result = journalEntryCreateSchema.safeParse({ text: "<p>Hi</p>" });
    expect(result.success).toBe(false);
  });

  it("accepts an explicit audience", () => {
    const result = journalEntryCreateSchema.safeParse({ campaignId: "campaign-1", text: "<p>Hi</p>", audience: "party" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.audience).toBe("party");
    }
  });

  it("still accepts a body with no audience at all — Quick Note's exact request shape", () => {
    const result = journalEntryCreateSchema.safeParse({ campaignId: "campaign-1", text: "<p>Hi</p>" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.audience).toBeUndefined();
    }
  });

  it("rejects an invalid audience", () => {
    const result = journalEntryCreateSchema.safeParse({ campaignId: "campaign-1", text: "<p>Hi</p>", audience: "everyone" });
    expect(result.success).toBe(false);
  });
});

describe("journalEntryUpdateSchema", () => {
  it("accepts a valid text-only body", () => {
    const result = journalEntryUpdateSchema.safeParse({ text: "<p>Updated</p>" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ text: "<p>Updated</p>" });
    }
  });

  it("rejects an empty text", () => {
    const result = journalEntryUpdateSchema.safeParse({ text: "" });
    expect(result.success).toBe(false);
  });

  it("strips fields that must never be client-editable", () => {
    const result = journalEntryUpdateSchema.safeParse({
      text: "<p>Hi</p>",
      sessionId: "session-2",
      campaignId: "campaign-2",
      authorRole: "player",
      audience: "party",
      createdAt: "2020-01-01T00:00:00.000Z",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ text: "<p>Hi</p>" });
    }
  });

  it("accepts an optional expectedUpdatedAt for conflict detection", () => {
    const result = journalEntryUpdateSchema.safeParse({ text: "<p>Hi</p>", expectedUpdatedAt: "2026-01-01T00:00:00.000Z" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.expectedUpdatedAt).toBe("2026-01-01T00:00:00.000Z");
    }
  });

  it("still accepts a body with no expectedUpdatedAt at all", () => {
    const result = journalEntryUpdateSchema.safeParse({ text: "<p>Hi</p>" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.expectedUpdatedAt).toBeUndefined();
    }
  });
});

describe("journalSessionCreateSchema", () => {
  it("accepts a minimal valid body", () => {
    const result = journalSessionCreateSchema.safeParse({ campaignId: "campaign-1" });
    expect(result.success).toBe(true);
  });

  it("accepts an explicit timeZone", () => {
    const result = journalSessionCreateSchema.safeParse({ campaignId: "campaign-1", timeZone: "America/New_York" });
    expect(result.success).toBe(true);
  });

  it("rejects a missing campaignId", () => {
    const result = journalSessionCreateSchema.safeParse({ timeZone: "UTC" });
    expect(result.success).toBe(false);
  });
});

describe("journalSessionUpdateSchema", () => {
  it("accepts a title-only update", () => {
    const result = journalSessionUpdateSchema.safeParse({ title: "Session Zero" });
    expect(result.success).toBe(true);
  });

  it("accepts an archived-only update", () => {
    const result = journalSessionUpdateSchema.safeParse({ archived: true });
    expect(result.success).toBe(true);
  });

  it("accepts an empty body — both fields are optional", () => {
    const result = journalSessionUpdateSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("rejects an empty title", () => {
    const result = journalSessionUpdateSchema.safeParse({ title: "" });
    expect(result.success).toBe(false);
  });
});

describe("assistantSuggestSchema", () => {
  it("accepts a body with just characterId", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1" });
    expect(result.success).toBe(true);
  });

  it("accepts a body with just creatureId", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", creatureId: "creature-1" });
    expect(result.success).toBe(true);
  });

  it("rejects a body with neither characterId nor creatureId", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1" });
    expect(result.success).toBe(false);
  });

  it("rejects a body with both characterId and creatureId", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1", creatureId: "creature-1" });
    expect(result.success).toBe(false);
  });

  it("rejects a missing campaignId", () => {
    const result = assistantSuggestSchema.safeParse({ characterId: "char-1" });
    expect(result.success).toBe(false);
  });

  it("accepts an optional situation string", () => {
    const result = assistantSuggestSchema.safeParse({
      campaignId: "campaign-1",
      characterId: "char-1",
      situation: "Surrounded by 5 goblins and a warlock on a cliff edge.",
    });
    expect(result.success).toBe(true);
  });

  it("accepts a situation string well past the textarea's own 500-char typing limit, since a quick-question chip's app-authored query also goes through this field", () => {
    const result = assistantSuggestSchema.safeParse({
      campaignId: "campaign-1",
      characterId: "char-1",
      situation: "x".repeat(1000),
    });
    expect(result.success).toBe(true);
  });

  it("rejects a situation string over 2000 characters", () => {
    const result = assistantSuggestSchema.safeParse({
      campaignId: "campaign-1",
      characterId: "char-1",
      situation: "x".repeat(2001),
    });
    expect(result.success).toBe(false);
  });

  it("defaults response_mode to \"overview\" when omitted", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.response_mode).toBe("overview");
  });

  it("accepts an explicit response_mode of \"focused\"", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1", response_mode: "focused" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.response_mode).toBe("focused");
  });

  it("rejects an unknown response_mode", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1", response_mode: "detailed" });
    expect(result.success).toBe(false);
  });

  it("defaults intent to \"plan\" when omitted", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.intent).toBe("plan");
  });

  it("accepts intent \"plan\" with no situation at all (a plain \"Підказати хід\")", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1", intent: "plan" });
    expect(result.success).toBe(true);
  });

  it("accepts intent \"ask\" when situation is a non-empty question", () => {
    const result = assistantSuggestSchema.safeParse({
      campaignId: "campaign-1",
      characterId: "char-1",
      intent: "ask",
      situation: "Why is Web better than Fireball here?",
    });
    expect(result.success).toBe(true);
  });

  it("rejects intent \"ask\" with no situation — there's nothing to ask about", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1", intent: "ask" });
    expect(result.success).toBe(false);
  });

  it("rejects intent \"ask\" with a blank/whitespace-only situation", () => {
    const result = assistantSuggestSchema.safeParse({
      campaignId: "campaign-1",
      characterId: "char-1",
      intent: "ask",
      situation: "   ",
    });
    expect(result.success).toBe(false);
  });

  it("rejects an unknown intent", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1", intent: "chat" });
    expect(result.success).toBe(false);
  });

  it("accepts a JPEG data URL as image", () => {
    const result = assistantSuggestSchema.safeParse({
      campaignId: "campaign-1",
      characterId: "char-1",
      image: `data:image/jpeg;base64,${"A".repeat(100)}`,
    });
    expect(result.success).toBe(true);
  });

  it("rejects an image that isn't a JPEG data URL — the frontend always re-encodes through canvas before sending, so anything else is unexpected", () => {
    const result = assistantSuggestSchema.safeParse({
      campaignId: "campaign-1",
      characterId: "char-1",
      image: `data:image/png;base64,${"A".repeat(100)}`,
    });
    expect(result.success).toBe(false);
  });

  it("rejects an oversized image payload", () => {
    const result = assistantSuggestSchema.safeParse({
      campaignId: "campaign-1",
      characterId: "char-1",
      image: `data:image/jpeg;base64,${"A".repeat(4_000_001)}`,
    });
    expect(result.success).toBe(false);
  });

  it("accepts intent \"ask\" with an attached image and no typed situation — the photo alone is enough to ask about", () => {
    const result = assistantSuggestSchema.safeParse({
      campaignId: "campaign-1",
      characterId: "char-1",
      intent: "ask",
      image: `data:image/jpeg;base64,${"A".repeat(100)}`,
    });
    expect(result.success).toBe(true);
  });

  it("accepts every reasoning_effort level the picker exposes, and omitting it entirely", () => {
    for (const level of ["none", "low", "medium", "high"]) {
      const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1", reasoning_effort: level });
      expect(result.success).toBe(true);
    }
    expect(assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1" }).success).toBe(true);
  });

  it("rejects a reasoning_effort level beyond what the picker exposes", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1", reasoning_effort: "xhigh" });
    expect(result.success).toBe(false);
  });

  it("rejects an unknown reasoning_effort", () => {
    const result = assistantSuggestSchema.safeParse({ campaignId: "campaign-1", characterId: "char-1", reasoning_effort: "extreme" });
    expect(result.success).toBe(false);
  });
});

describe("aiOptionSchema / aiTacticalResponseSchema", () => {
  const validOption = {
    category: "action",
    source_id: "spell_fireball",
    name: "Fireball",
    kind: "sheet",
    priority: "best",
    status: "available",
    description: "Strongest option for hitting several grouped enemies at once.",
    conditions: [],
  };

  it("accepts a valid option", () => {
    expect(aiOptionSchema.safeParse(validOption).success).toBe(true);
  });

  it("accepts a null source_id for a universal/improvised option", () => {
    const result = aiOptionSchema.safeParse({ ...validOption, source_id: null, kind: "universal", name: "Dash" });
    expect(result.success).toBe(true);
  });

  it("rejects an unknown category", () => {
    const result = aiOptionSchema.safeParse({ ...validOption, category: "free_action" });
    expect(result.success).toBe(false);
  });

  it("rejects an unknown kind/priority/status", () => {
    expect(aiOptionSchema.safeParse({ ...validOption, kind: "homebrew" }).success).toBe(false);
    expect(aiOptionSchema.safeParse({ ...validOption, priority: "critical" }).success).toBe(false);
    expect(aiOptionSchema.safeParse({ ...validOption, status: "used" }).success).toBe(false);
  });

  it("rejects a missing description", () => {
    const withoutDescription: Record<string, unknown> = { ...validOption };
    delete withoutDescription.description;
    expect(aiOptionSchema.safeParse(withoutDescription).success).toBe(false);
  });

  it("accepts a full tactical response with conditions", () => {
    const result = aiTacticalResponseSchema.safeParse({
      game_plan: { summary: "Open with Bless, then attack." },
      options: [{ ...validOption, conditions: ["Two or more enemies must be adjacent."] }],
    });
    expect(result.success).toBe(true);
  });

  it("rejects an empty game_plan.summary", () => {
    const result = aiTacticalResponseSchema.safeParse({
      game_plan: { summary: "" },
      options: [],
    });
    expect(result.success).toBe(false);
  });
});

describe("aiReplySchema", () => {
  it("accepts a non-empty reply", () => {
    const result = aiReplySchema.safeParse({ reply: "Because Fireball's blast would almost certainly catch Durgin too." });
    expect(result.success).toBe(true);
  });

  it("rejects an empty reply", () => {
    expect(aiReplySchema.safeParse({ reply: "" }).success).toBe(false);
  });

  it("rejects a reply over 4000 characters", () => {
    expect(aiReplySchema.safeParse({ reply: "x".repeat(4001) }).success).toBe(false);
  });

  it("rejects a missing reply field", () => {
    expect(aiReplySchema.safeParse({}).success).toBe(false);
  });
});

describe("encounterCreateSchema", () => {
  it("needs a campaign id and takes an optional trimmed name", () => {
    expect(encounterCreateSchema.safeParse({ campaignId: "c1" }).success).toBe(true);
    expect(encounterCreateSchema.parse({ campaignId: "c1", name: "  Ford  " }).name).toBe("Ford");
    expect(encounterCreateSchema.safeParse({}).success).toBe(false);
    expect(encounterCreateSchema.safeParse({ campaignId: "c1", name: "   " }).success).toBe(false);
  });
});

describe("characterUpdateSchema — ruleset", () => {
  it("keeps a synced ruleset instead of stripping it", () => {
    expect(characterUpdateSchema.parse({ ruleset: "2024" })).toEqual({ ruleset: "2024" });
    expect(characterUpdateSchema.safeParse({ ruleset: "5e" }).success).toBe(false);
  });
});

describe("encounterUpdateSchema", () => {
  const enemy = { included: true, count: 2, hpPercent: 80, acDelta: 1, damageMultiplier: 1.5, crOverride: "3" };

  it("accepts an XP override and rejects a negative one", () => {
    expect(encounterUpdateSchema.safeParse({ enemies: { a: { ...enemy, xpOverride: 3000 } } }).success).toBe(true);
    expect(encounterUpdateSchema.safeParse({ enemies: { a: { ...enemy, xpOverride: -1 } } }).success).toBe(false);
  });

  it("accepts a partial update with both setup maps", () => {
    const result = encounterUpdateSchema.safeParse({
      name: "Ford",
      targetRounds: 4,
      resourceMode: "rested",
      allies: { "char-1": { included: false, attack: { attackBonus: 9, advantage: "advantage" }, sustainedDamage: 20 } },
      enemies: { "cr-1": enemy },
    });
    expect(result.success).toBe(true);
    expect(encounterUpdateSchema.safeParse({}).success).toBe(true);
  });

  it("rejects out-of-range or mistyped values", () => {
    expect(encounterUpdateSchema.safeParse({ targetRounds: 0 }).success).toBe(false);
    expect(encounterUpdateSchema.safeParse({ targetRounds: 99 }).success).toBe(false);
    expect(encounterUpdateSchema.safeParse({ resourceMode: "custom" }).success).toBe(false);
    expect(encounterUpdateSchema.safeParse({ enemies: { x: { ...enemy, count: 0 } } }).success).toBe(false);
    expect(encounterUpdateSchema.safeParse({ enemies: { x: { ...enemy, hpPercent: -5 } } }).success).toBe(false);
    expect(encounterUpdateSchema.safeParse({ allies: { x: { included: "yes" } } }).success).toBe(false);
  });

  it("does not let a body carry server-owned fields through", () => {
    const parsed = encounterUpdateSchema.parse({ name: "Ford", id: "other", campaignId: "other", createdAt: "x" });
    expect(Object.keys(parsed)).toEqual(["name"]);
  });
});
