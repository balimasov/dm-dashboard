import fs from "fs";
import os from "os";
import path from "path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * `db.ts` reads `DATA_DIR` at module-evaluation time (its top-level
 * `DB_DIR` constant), so it must be set before the module is first
 * imported, not just before the first function call — hence the dynamic
 * `import()` here instead of a static one. Vitest isolates each test file
 * into its own module registry, so this only needs to happen once per file,
 * not per test.
 */
let db: typeof import("./db");

beforeAll(async () => {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "dm-dashboard-db-test-"));
  db = await import("./db");
});

/** Every session/entry id is `<prefix>-${Date.now()}` — two created in the same millisecond collide (`UNIQUE` constraint). A `beforeEach` tick guarantees every test starts in a fresh millisecond relative to whatever the previous test did (this actually happened on faster CI hardware — tests here run fast enough that consecutive `it` blocks landed in the same millisecond); a test that also creates more than one session/entry back-to-back needs its own extra tick between them. */
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 2));
}

beforeEach(tick);

describe("resolveOrCreateSessionForDate", () => {
  it("creates a session when none exists yet", () => {
    const session = db.resolveOrCreateSessionForDate("campaign-resolve-1", "2026-01-01");
    expect(session.campaignId).toBe("campaign-resolve-1");
    expect(session.archived).toBeFalsy();
  });

  it("reuses the same session across repeated calls for the same day", () => {
    const first = db.resolveOrCreateSessionForDate("campaign-resolve-2", "2026-01-01");
    const second = db.resolveOrCreateSessionForDate("campaign-resolve-2", "2026-01-01");
    expect(second.id).toBe(first.id);
  });

  it("starts a new session for a different calendar day instead of reusing today's — one session per day", async () => {
    const campaignId = "campaign-resolve-3";
    const day1 = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    await tick();
    const day2 = db.resolveOrCreateSessionForDate(campaignId, "2026-01-02");
    expect(day2.id).not.toBe(day1.id);
    expect(day2.dateKey).toBe("2026-01-02");
  });

  it("ignores an archived session for today even if it's the only one — creates a fresh one instead of writing into it", async () => {
    const campaignId = "campaign-resolve-4";
    const today = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    db.updateJournalSession(today.id, { archived: true });
    await tick();

    const resolved = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    expect(resolved.id).not.toBe(today.id);
    expect(resolved.archived).toBeFalsy();
  });

  it("writes into today's non-archived session even with an unrelated archived session from another day present", async () => {
    const campaignId = "campaign-resolve-5";
    const yesterday = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    db.updateJournalSession(yesterday.id, { archived: true });
    await tick();
    const today = db.resolveOrCreateSessionForDate(campaignId, "2026-01-02");

    const resolvedAgain = db.resolveOrCreateSessionForDate(campaignId, "2026-01-02");
    expect(resolvedAgain.id).toBe(today.id);
  });

  it("two calls with the same dateKey land in the same session regardless of what timezone computed it — the actual cross-device guarantee lives in always passing one canonical dateKey, not in this function", () => {
    // Simulates two devices in different real timezones whose *caller*
    // (entries/route.ts) both resolve "today" to the same canonical UTC
    // day before calling this — from this function's own point of view
    // that's just "the same dateKey twice".
    const campaignId = "campaign-resolve-6";
    const fromDeviceA = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    const fromDeviceB = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    expect(fromDeviceB.id).toBe(fromDeviceA.id);
  });
});

describe("createJournalSession", () => {
  it("always inserts a fresh session, unlike resolveOrCreateSessionForDate, even with an active session present", async () => {
    const campaignId = "campaign-manual-1";
    const active = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    await tick();
    const manual = db.createJournalSession(campaignId, "2026-01-01");
    expect(manual.id).not.toBe(active.id);
  });
});

describe("updateJournalSession", () => {
  it("persists a rename", () => {
    const campaignId = "campaign-update-1";
    const session = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    const updated = db.updateJournalSession(session.id, { title: "Session Zero" });
    expect(updated?.title).toBe("Session Zero");
    expect(db.getJournalSession(session.id)?.title).toBe("Session Zero");
  });

  it("persists archive and unarchive", () => {
    const campaignId = "campaign-update-2";
    const session = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    db.updateJournalSession(session.id, { archived: true });
    expect(db.getJournalSession(session.id)?.archived).toBe(true);
    db.updateJournalSession(session.id, { archived: false });
    expect(db.getJournalSession(session.id)?.archived).toBe(false);
  });

  it("returns null for an id that doesn't exist", () => {
    expect(db.updateJournalSession("no-such-session", { title: "x" })).toBeNull();
  });
});

describe("updateJournalEntryText — conflict detection", () => {
  it("saves unconditionally when no expectedUpdatedAt is given", () => {
    const campaignId = "campaign-conflict-1";
    const session = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    const entry = db.createJournalEntry({
      campaignId,
      sessionId: session.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>hi</p>",
      audience: "dm",
      authorRole: "dm",
    });

    const result = db.updateJournalEntryText(entry.id, "<p>edited</p>", "dm");
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(result.entry.text).toBe("<p>edited</p>");
  });

  it("saves when expectedUpdatedAt matches the entry's current updatedAt", () => {
    const campaignId = "campaign-conflict-2";
    const session = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    const entry = db.createJournalEntry({
      campaignId,
      sessionId: session.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>hi</p>",
      audience: "dm",
      authorRole: "dm",
    });

    const result = db.updateJournalEntryText(entry.id, "<p>edited</p>", "dm", entry.updatedAt);
    expect(result.status).toBe("ok");
  });

  it("reports a conflict when expectedUpdatedAt is stale, without applying the write", async () => {
    const campaignId = "campaign-conflict-3";
    const session = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    const entry = db.createJournalEntry({
      campaignId,
      sessionId: session.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>original</p>",
      audience: "dm",
      authorRole: "dm",
    });
    const staleExpectedUpdatedAt = entry.updatedAt;
    await tick();
    // Someone else saves first, moving updatedAt on.
    db.updateJournalEntryText(entry.id, "<p>someone else's edit</p>", "player");

    const result = db.updateJournalEntryText(entry.id, "<p>my stale edit</p>", "dm", staleExpectedUpdatedAt);
    expect(result.status).toBe("conflict");
    if (result.status === "conflict") expect(result.entry.text).toBe("<p>someone else's edit</p>");
    // The stale write must not have landed.
    expect(db.getJournalEntry(entry.id)?.text).toBe("<p>someone else's edit</p>");
  });

  it("returns not_found for a missing entry regardless of expectedUpdatedAt", () => {
    const result = db.updateJournalEntryText("no-such-entry", "<p>x</p>", "dm");
    expect(result.status).toBe("not_found");
  });
});

describe("removeJournalSession", () => {
  it("cascades to delete the session's own entries along with it", () => {
    const campaignId = "campaign-remove-1";
    const session = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    const entry = db.createJournalEntry({
      campaignId,
      sessionId: session.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>hi</p>",
      audience: "dm",
      authorRole: "dm",
    });

    db.removeJournalSession(session.id);

    expect(db.getJournalSession(session.id)).toBeNull();
    expect(db.getJournalEntry(entry.id)).toBeNull();
  });

  it("leaves other sessions and their entries untouched", async () => {
    const campaignId = "campaign-remove-2";
    const keep = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    await tick();
    const doomed = db.createJournalSession(campaignId, "2026-01-02");

    db.removeJournalSession(doomed.id);

    expect(db.getJournalSession(keep.id)).not.toBeNull();
  });
});

describe("listJournalSessions", () => {
  it("only counts party entries and hides archived sessions for a non-dm role", async () => {
    const campaignId = "campaign-list-1";
    const session = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    db.createJournalEntry({
      campaignId,
      sessionId: session.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>dm note</p>",
      audience: "dm",
      authorRole: "dm",
    });
    await tick();
    db.createJournalEntry({
      campaignId,
      sessionId: session.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>party note</p>",
      audience: "party",
      authorRole: "player",
    });

    const dmView = db.listJournalSessions(campaignId, "dm");
    expect(dmView).toHaveLength(1);
    expect(dmView[0].entryCount).toBe(2);

    const playerView = db.listJournalSessions(campaignId, "player");
    expect(playerView).toHaveLength(1);
    expect(playerView[0].entryCount).toBe(1);

    db.updateJournalSession(session.id, { archived: true });
    expect(db.listJournalSessions(campaignId, "dm")).toHaveLength(1);
    expect(db.listJournalSessions(campaignId, "player")).toHaveLength(0);
  });
});

describe("listAllJournalSessions / listAllJournalEntries", () => {
  it("include archived sessions and every audience — unlike the role-scoped listers, for a full-campaign export", async () => {
    const campaignId = "campaign-export-1";
    const session = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    db.createJournalEntry({
      campaignId,
      sessionId: session.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>dm-only note</p>",
      audience: "dm",
      authorRole: "dm",
    });
    await tick();
    db.createJournalEntry({
      campaignId,
      sessionId: session.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>party note</p>",
      audience: "party",
      authorRole: "player",
    });
    db.updateJournalSession(session.id, { archived: true });

    const sessions = db.listAllJournalSessions(campaignId);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].archived).toBe(true);

    const entries = db.listAllJournalEntries(campaignId);
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.audience).sort()).toEqual(["dm", "party"]);
  });

  it("scope strictly to the given campaign", async () => {
    const campaignA = "campaign-export-2a";
    const campaignB = "campaign-export-2b";
    const sessionA = db.resolveOrCreateSessionForDate(campaignA, "2026-01-01");
    db.createJournalEntry({
      campaignId: campaignA,
      sessionId: sessionA.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>only in A</p>",
      audience: "dm",
      authorRole: "dm",
    });
    await tick();
    db.resolveOrCreateSessionForDate(campaignB, "2026-01-01");

    expect(db.listAllJournalSessions(campaignB)).toHaveLength(1);
    expect(db.listAllJournalEntries(campaignB)).toHaveLength(0);
    expect(db.listAllJournalEntries(campaignA)).toHaveLength(1);
  });
});

describe("createJournalEntry", () => {
  it("passes audience/authorRole through instead of hardcoding them", () => {
    const campaignId = "campaign-entry-1";
    const session = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    const entry = db.createJournalEntry({
      campaignId,
      sessionId: session.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>hi</p>",
      audience: "party",
      authorRole: "player",
    });
    expect(entry.audience).toBe("party");
    expect(entry.authorRole).toBe("player");
    expect(entry.updatedByRole).toBe("player");
  });
});

describe("updateJournalEntryText", () => {
  it("stamps the passed updatedByRole instead of always dm", () => {
    const campaignId = "campaign-entry-2";
    const session = db.resolveOrCreateSessionForDate(campaignId, "2026-01-01");
    const entry = db.createJournalEntry({
      campaignId,
      sessionId: session.id,
      dateKeyForAutoSession: "2026-01-01",
      text: "<p>hi</p>",
      audience: "dm",
      authorRole: "dm",
    });
    const result = db.updateJournalEntryText(entry.id, "<p>edited</p>", "player");
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(result.entry.updatedByRole).toBe("player");
  });
});

const BLANK_STATS = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

describe("createCreature / updateCreature — createdAt/updatedAt stamping", () => {
  it("stamps both createdAt and updatedAt to the same value on creation, ignoring any input", () => {
    const creature = db.createCreature({
      campaignId: "campaign-creature-1",
      category: "companion",
      templateName: "Otherworldly Steed",
      name: "Thunder",
      ac: 13,
      hp: 20,
      maxHp: 20,
      tempHp: 0,
      speed: 40,
      stats: BLANK_STATS,
      traits: [],
      conditions: [],
      exhaustion: 0,
    });
    expect(creature.createdAt).toBeTruthy();
    expect(creature.updatedAt).toBe(creature.createdAt);
  });

  it("bumps updatedAt on update but leaves createdAt untouched, even if the caller tries to change it", async () => {
    const created = db.createCreature({
      campaignId: "campaign-creature-2",
      category: "enemy",
      templateName: "Bandit",
      name: "Bandit",
      ac: 12,
      hp: 11,
      maxHp: 11,
      tempHp: 0,
      speed: 30,
      stats: BLANK_STATS,
      traits: [],
      conditions: [],
      exhaustion: 0,
    });
    await tick();
    const updated = db.updateCreature(created.id, { hp: 5, createdAt: "2000-01-01T00:00:00.000Z" });
    expect(updated?.createdAt).toBe(created.createdAt);
    expect(updated?.updatedAt).not.toBe(created.updatedAt);
    expect(updated?.hp).toBe(5);
  });

  it("backfills createdAt on first update for a creature saved before this field existed", async () => {
    const created = db.createCreature({
      campaignId: "campaign-creature-3",
      category: "enemy",
      templateName: "Goblin",
      name: "Goblin",
      ac: 15,
      hp: 7,
      maxHp: 7,
      tempHp: 0,
      speed: 30,
      stats: BLANK_STATS,
      traits: [],
      conditions: [],
      exhaustion: 0,
    });

    // Simulate a row saved before `createdAt`/`updatedAt` existed — directly
    // strip them from the stored JSON, bypassing `updateCreature` (which
    // would otherwise refuse to ever unset them).
    const Database = (await import("better-sqlite3")).default;
    const rawDb = new Database(path.join(process.env.DATA_DIR!, "dm-dashboard.sqlite"));
    const row = rawDb.prepare("SELECT data FROM creatures WHERE id = ?").get(created.id) as { data: string };
    const legacy = JSON.parse(row.data);
    delete legacy.createdAt;
    delete legacy.updatedAt;
    rawDb.prepare("UPDATE creatures SET data = ? WHERE id = ?").run(JSON.stringify(legacy), created.id);
    rawDb.close();

    await tick();
    const firstEdit = db.updateCreature(created.id, { hp: 4 });
    // Neither timestamp existed yet — this first tracked edit anchors both
    // to the same value, so it still reads as "Created", not "Edited".
    expect(firstEdit?.createdAt).toBeTruthy();
    expect(firstEdit?.updatedAt).toBe(firstEdit?.createdAt);

    await tick();
    const secondEdit = db.updateCreature(created.id, { hp: 3 });
    // From here on, createdAt stays anchored and updatedAt keeps advancing —
    // this is the "Edited" case the timestamp badge should now show.
    expect(secondEdit?.createdAt).toBe(firstEdit?.createdAt);
    expect(secondEdit?.updatedAt).not.toBe(firstEdit?.updatedAt);
  });
});

describe("rowToCreature — legacy trait/spellcasting shape migration", () => {
  it("converts a pre-1.30 trait.attack (bare damage/damageType strings) into the current damage-list shape on read", async () => {
    const created = db.createCreature({
      campaignId: "campaign-legacy-attack",
      category: "enemy",
      templateName: "Legacy Wolf",
      name: "Legacy Wolf",
      ac: 13,
      hp: 11,
      maxHp: 11,
      tempHp: 0,
      speed: 40,
      stats: BLANK_STATS,
      traits: [
        {
          name: "Bite",
          group: "action",
          attack: { attackType: "melee", attackBonus: 4, range: "5 ft.", damage: "2d4 +2", damageType: "piercing" } as never,
        },
      ],
      conditions: [],
      exhaustion: 0,
    });

    const Database = (await import("better-sqlite3")).default;
    const rawDb = new Database(path.join(process.env.DATA_DIR!, "dm-dashboard.sqlite"));
    const row = rawDb.prepare("SELECT data FROM creatures WHERE id = ?").get(created.id) as { data: string };
    // `db.createCreature` above already stores whatever shape it's given —
    // the point of this test is what `getCreature` (via `rowToCreature`)
    // does when *reading* a row saved in the old shape, so no further raw
    // mutation is needed; the JSON on disk already has the legacy fields.
    expect(JSON.parse(row.data).traits[0].attack.damage).toBe("2d4 +2");
    rawDb.close();

    const fetched = db.getCreature(created.id);
    expect(fetched?.traits[0].attack).toEqual({
      attackType: "melee",
      attackBonus: 4,
      range: "5 ft.",
      damage: [{ dice: "2d4 +2", damageType: "piercing" }],
    });
  });

  it("converts a pre-1.30 spellcasting.spells flat-line list into spellGroups on read", async () => {
    const created = db.createCreature({
      campaignId: "campaign-legacy-spells",
      category: "enemy",
      templateName: "Legacy Sorcerer",
      name: "Legacy Sorcerer",
      ac: 12,
      hp: 20,
      maxHp: 20,
      tempHp: 0,
      speed: 30,
      stats: BLANK_STATS,
      traits: [],
      spellcasting: {
        ability: "cha",
        saveDc: 14,
        attackBonus: 6,
        spells: ["At will: fire bolt, mage hand", "3/day each: invisibility"],
      } as never,
      conditions: [],
      exhaustion: 0,
    });

    const fetched = db.getCreature(created.id);
    expect(fetched?.spellcasting).toEqual({
      ability: "cha",
      saveDc: 14,
      attackBonus: 6,
      spellGroups: [
        { label: "At will", spells: ["fire bolt", "mage hand"] },
        { label: "3/day each", spells: ["invisibility"] },
      ],
    });
  });
});

describe("updateCreature — hpHistory", () => {
  function createBasicCreature(campaignId: string) {
    return db.createCreature({
      campaignId,
      category: "enemy",
      templateName: "Goblin",
      name: "Goblin",
      ac: 15,
      hp: 7,
      maxHp: 7,
      tempHp: 0,
      speed: 30,
      stats: BLANK_STATS,
      traits: [],
      conditions: [],
      exhaustion: 0,
    });
  }

  it("appends an hp entry when a PATCH changes hp, whether the caller sent a delta-resolved or absolute number", () => {
    const created = createBasicCreature("campaign-hp-history-1");
    const updated = db.updateCreature(created.id, { hp: 4 });
    expect(updated?.hpHistory).toEqual([
      expect.objectContaining({ field: "hp", previous: 7, next: 4, delta: -3 }),
    ]);
  });

  it("does not append an entry when hp is sent but unchanged, or not sent at all", () => {
    const created = createBasicCreature("campaign-hp-history-2");
    const sameValue = db.updateCreature(created.id, { hp: 7 });
    expect(sameValue?.hpHistory).toEqual([]);
    const unrelatedField = db.updateCreature(created.id, { concentrating: true });
    expect(unrelatedField?.hpHistory).toEqual([]);
  });

  it("appends both an hp and a tempHp entry when a single PATCH changes both at once", () => {
    const created = createBasicCreature("campaign-hp-history-3");
    const updated = db.updateCreature(created.id, { hp: 2, tempHp: 5 });
    expect(updated?.hpHistory).toEqual([
      expect.objectContaining({ field: "hp", previous: 7, next: 2, delta: -5 }),
      expect.objectContaining({ field: "tempHp", previous: 0, next: 5, delta: 5 }),
    ]);
    // Distinct ids even though both entries were stamped in the same call.
    expect(updated!.hpHistory![0].id).not.toBe(updated!.hpHistory![1].id);
  });

  it("keeps accumulating across repeated updates instead of overwriting the log", () => {
    const created = createBasicCreature("campaign-hp-history-4");
    db.updateCreature(created.id, { hp: 5 });
    db.updateCreature(created.id, { hp: 2 });
    const third = db.updateCreature(created.id, { hp: 6 });
    expect(third?.hpHistory).toHaveLength(3);
    expect(third?.hpHistory?.map((e) => [e.previous, e.next])).toEqual([
      [7, 5],
      [5, 2],
      [2, 6],
    ]);
  });

  it("a healing (positive) change and a damage (negative) change both record the correct sign of delta", () => {
    const created = createBasicCreature("campaign-hp-history-5");
    const damaged = db.updateCreature(created.id, { hp: 1 });
    expect(damaged?.hpHistory?.at(-1)?.delta).toBe(-6);
    const healed = db.updateCreature(created.id, { hp: 7 });
    expect(healed?.hpHistory?.at(-1)?.delta).toBe(6);
  });
});

describe("updateCreature — clearing an optional field with null", () => {
  it("clears ownerCharacterId when the update sends null (the 'can't unassign an owner' bug)", () => {
    const created = db.createCreature({
      campaignId: "campaign-clear-owner",
      category: "companion",
      templateName: "Owl",
      name: "Owl",
      ac: 11,
      hp: 1,
      maxHp: 1,
      tempHp: 0,
      speed: 5,
      stats: BLANK_STATS,
      traits: [],
      conditions: [],
      exhaustion: 0,
      ownerCharacterId: "demo-lilith",
    });
    expect(created.ownerCharacterId).toBe("demo-lilith");

    const updated = db.updateCreature(created.id, { ownerCharacterId: null });
    expect(updated?.ownerCharacterId).toBeUndefined();

    // The clear must actually persist, not just come back on the in-memory
    // return value — re-fetching from storage is the real regression check.
    const refetched = db.getCreature(created.id);
    expect(refetched?.ownerCharacterId).toBeUndefined();
  });

  it("clears an arbitrary string field (source) with null while leaving other fields untouched", () => {
    const created = db.createCreature({
      campaignId: "campaign-clear-source",
      category: "enemy",
      templateName: "Bandit",
      name: "Bandit",
      ac: 12,
      hp: 11,
      maxHp: 11,
      tempHp: 0,
      speed: 30,
      stats: BLANK_STATS,
      traits: [],
      conditions: [],
      exhaustion: 0,
      source: "Monster Manual",
      notes: "Keep an eye on this one.",
    });

    const updated = db.updateCreature(created.id, { source: null });
    expect(updated?.source).toBeUndefined();
    expect(updated?.notes).toBe("Keep an eye on this one.");
  });
});

describe("clearCreatureHpHistory", () => {
  function createBasicCreature(campaignId: string) {
    return db.createCreature({
      campaignId,
      category: "enemy",
      templateName: "Goblin",
      name: "Goblin",
      ac: 15,
      hp: 7,
      maxHp: 7,
      tempHp: 0,
      speed: 30,
      stats: BLANK_STATS,
      traits: [],
      conditions: [],
      exhaustion: 0,
    });
  }

  it("wipes an accumulated log back to empty", () => {
    const created = createBasicCreature("campaign-hp-clear-1");
    db.updateCreature(created.id, { hp: 4 });
    db.updateCreature(created.id, { hp: 2 });
    const cleared = db.clearCreatureHpHistory(created.id);
    expect(cleared?.hpHistory).toEqual([]);
  });

  it("leaves hp/tempHp and updatedAt untouched", () => {
    const created = createBasicCreature("campaign-hp-clear-2");
    const edited = db.updateCreature(created.id, { hp: 4 })!;
    const cleared = db.clearCreatureHpHistory(created.id);
    expect(cleared?.hp).toBe(4);
    expect(cleared?.updatedAt).toBe(edited.updatedAt);
  });

  it("returns null for a creature that doesn't exist", () => {
    expect(db.clearCreatureHpHistory("no-such-creature")).toBeNull();
  });
});

const BLANK_PLAN = { game_plan: { summary: "Attack with your longsword." }, options: [] };

type AssistantMessageInput = Parameters<typeof db.createAssistantMessage>[0];
type PlanMessageInput = Extract<AssistantMessageInput, { kind: "plan" }>;
type ReplyMessageInput = Extract<AssistantMessageInput, { kind: "reply" }>;

function makePlanInput(overrides: Partial<PlanMessageInput> = {}): PlanMessageInput {
  return {
    campaignId: "campaign-am-1",
    entityId: "char-am-1",
    entityKind: "character",
    entityName: "Ragnar",
    query: "",
    kind: "plan",
    responseMode: "overview",
    plan: BLANK_PLAN,
    ...overrides,
  };
}

function makeReplyInput(overrides: Partial<ReplyMessageInput> = {}): ReplyMessageInput {
  return {
    campaignId: "campaign-am-1",
    entityId: "char-am-1",
    entityKind: "character",
    entityName: "Ragnar",
    query: "why not Fireball?",
    kind: "reply",
    reply: "Because it would catch your ally too.",
    ...overrides,
  };
}

describe("createAssistantMessage / listAssistantMessages", () => {
  it("persists a \"plan\" message and stamps id/createdAt", () => {
    const entry = db.createAssistantMessage(makePlanInput({ query: "flank the archer" }));
    expect(entry.id).toBeTruthy();
    expect(entry.createdAt).toBeTruthy();
    expect(entry.query).toBe("flank the archer");
    expect(entry.kind).toBe("plan");
    if (entry.kind === "plan") expect(entry.plan).toEqual(BLANK_PLAN);
  });

  it("persists a \"reply\" message", () => {
    const entry = db.createAssistantMessage(makeReplyInput());
    expect(entry.kind).toBe("reply");
    if (entry.kind === "reply") expect(entry.reply).toBe("Because it would catch your ally too.");
  });

  it("lists chronologically, oldest first — the chat feed's own order", async () => {
    const entityId = "char-am-order";
    const first = db.createAssistantMessage(makePlanInput({ entityId, query: "first" }));
    await tick();
    const second = db.createAssistantMessage(makeReplyInput({ entityId, query: "second" }));

    const history = db.listAssistantMessages(entityId);
    expect(history.map((h) => h.id)).toEqual([first.id, second.id]);
  });

  it("scopes to the given entity, never leaking another character/creature's conversation", () => {
    db.createAssistantMessage(makePlanInput({ entityId: "char-am-scope-a", query: "a" }));
    db.createAssistantMessage(makePlanInput({ entityId: "char-am-scope-b", query: "b" }));

    const history = db.listAssistantMessages("char-am-scope-a");
    expect(history).toHaveLength(1);
    expect(history[0].query).toBe("a");
  });

  it("prunes the oldest entries once a single entity passes the history cap, keeping the newest ones", async () => {
    const entityId = "char-am-prune";
    for (let i = 0; i < 41; i++) {
      db.createAssistantMessage(makePlanInput({ entityId, query: `q${i}` }));
      await tick();
    }

    const history = db.listAssistantMessages(entityId);
    expect(history).toHaveLength(40);
    // Oldest first — q0 (the very first one created) should be the one pruned, q40 (newest) present.
    expect(history[history.length - 1].query).toBe("q40");
    expect(history.some((h) => h.query === "q0")).toBe(false);
  });
});

describe("deleteAssistantMessages", () => {
  it("clears every message for the given entity", () => {
    const entityId = "char-am-delete";
    db.createAssistantMessage(makePlanInput({ entityId, query: "a" }));
    db.createAssistantMessage(makeReplyInput({ entityId, query: "b" }));
    expect(db.listAssistantMessages(entityId)).toHaveLength(2);

    db.deleteAssistantMessages(entityId);

    expect(db.listAssistantMessages(entityId)).toEqual([]);
  });

  it("leaves another entity's conversation untouched", () => {
    db.createAssistantMessage(makePlanInput({ entityId: "char-am-delete-a", query: "a" }));
    db.createAssistantMessage(makePlanInput({ entityId: "char-am-delete-b", query: "b" }));

    db.deleteAssistantMessages("char-am-delete-a");

    expect(db.listAssistantMessages("char-am-delete-a")).toEqual([]);
    expect(db.listAssistantMessages("char-am-delete-b")).toHaveLength(1);
  });
});

describe("encounters", () => {
  const setup = {
    allies: { "char-1": { included: false } },
    enemies: { "cr-1": { included: true, count: 2, hpPercent: 80, acDelta: 0, damageMultiplier: 1 } },
  };

  function blank(campaignId: string, name = "Ford") {
    return db.createEncounter({ campaignId, name, targetRounds: 4, resourceMode: "current", countAllies: false, allies: {}, enemies: {} });
  }

  it("creates and lists encounters per campaign in creation order", async () => {
    const campaignId = "campaign-enc-list";
    const first = blank(campaignId, "First");
    await tick();
    const second = blank(campaignId, "Second");
    blank("campaign-enc-other", "Elsewhere");

    expect(db.listEncounters(campaignId).map((e) => e.id)).toEqual([first.id, second.id]);
    expect(db.getEncounter(first.id)?.name).toBe("First");
  });

  it("an update changes only what it carries and never the id, campaign or creation time", () => {
    const encounter = blank("campaign-enc-update");
    const updated = db.updateEncounter(encounter.id, { name: "Renamed", targetRounds: 6, ...setup })!;

    expect(updated.name).toBe("Renamed");
    expect(updated.targetRounds).toBe(6);
    expect(updated.enemies["cr-1"].count).toBe(2);
    expect(updated.resourceMode).toBe("current");
    expect(updated.campaignId).toBe("campaign-enc-update");
    expect(updated.createdAt).toBe(encounter.createdAt);
    expect(db.getEncounter(encounter.id)).toEqual(updated);
  });

  it("returns null when updating a missing encounter", () => {
    expect(db.updateEncounter("encounter-missing", { name: "x" })).toBeNull();
  });

  it("duplicates the setup under its own id with a single '(copy)' suffix", () => {
    const encounter = blank("campaign-enc-dup");
    db.updateEncounter(encounter.id, setup);
    const copy = db.duplicateEncounter(encounter.id)!;
    const again = db.duplicateEncounter(copy.id)!;

    expect(copy.id).not.toBe(encounter.id);
    expect(copy.name).toBe("Ford (copy)");
    expect(again.name).toBe("Ford (copy)");
    expect(copy.enemies).toEqual(setup.enemies);
    copy.enemies["cr-1"].count = 9;
    expect(db.getEncounter(encounter.id)?.enemies["cr-1"].count).toBe(2);
    expect(db.duplicateEncounter("encounter-missing")).toBeNull();
  });

  it("removes one encounter without touching its siblings", async () => {
    const campaignId = "campaign-enc-remove";
    const a = blank(campaignId, "A");
    await tick();
    const b = blank(campaignId, "B");
    db.removeEncounter(a.id);
    expect(db.listEncounters(campaignId).map((e) => e.id)).toEqual([b.id]);
  });

  it("fills defaults for an old row that lacks newer fields", async () => {
    const { default: Database } = await import("better-sqlite3");
    const raw = new Database(path.join(process.env.DATA_DIR as string, "dm-dashboard.sqlite"));
    raw
      .prepare("INSERT INTO encounters (id, campaign_id, position, data) VALUES (?, ?, ?, ?)")
      .run("encounter-legacy", "campaign-enc-legacy", 0, JSON.stringify({ id: "encounter-legacy", campaignId: "campaign-enc-legacy", name: "Old", createdAt: "2026-01-01", updatedAt: "2026-01-01" }));
    raw.close();

    expect(db.getEncounter("encounter-legacy")).toMatchObject({ name: "Old", targetRounds: 4, resourceMode: "current", countAllies: false, allies: {}, enemies: {} });
  });

  it("keeps countAllies through update and duplicate", () => {
    const created = blank("campaign-enc-allies");
    expect(db.updateEncounter(created.id, { countAllies: true })).toMatchObject({ countAllies: true });
    expect(db.duplicateEncounter(created.id)).toMatchObject({ countAllies: true });
  });

  it("is deleted together with its campaign", () => {
    const campaign = db.createCampaign({ name: "Cascade test" });
    blank(campaign.id);
    expect(db.listEncounters(campaign.id)).toHaveLength(1);
    db.deleteCampaign(campaign.id);
    expect(db.listEncounters(campaign.id)).toEqual([]);
  });

  it("follows the roster when a campaign is duplicated: setup keys move to the copied ids", () => {
    const campaign = db.createCampaign({ name: "Duplicate test" });
    const creature = db.createCreature({
      campaignId: campaign.id,
      templateName: "Ogre",
      name: "Ogre",
      category: "enemy",
      ac: 11,
      hp: 59,
      maxHp: 59,
      tempHp: 0,
      speed: 40,
      stats: { str: 19, dex: 8, con: 16, int: 5, wis: 7, cha: 7 },
      traits: [],
      conditions: [],
      exhaustion: 0,
    });
    const encounter = blank(campaign.id, "Prepared");
    db.updateEncounter(encounter.id, { enemies: { [creature.id]: setup.enemies["cr-1"], "gone-creature": setup.enemies["cr-1"] } });

    const result = db.duplicateCampaign(campaign.id)!;
    const copied = db.listEncounters(result.campaign.id);

    expect(copied).toHaveLength(1);
    expect(copied[0].name).toBe("Prepared");
    expect(Object.keys(copied[0].enemies)).toEqual([result.creatures[0].id]);
    expect(db.listEncounters(campaign.id)).toHaveLength(1);
  });
});

describe("combat rules catalog — observations fill in at sync", () => {
  const feature = (name: string, source = "Feat") => ({ id: `f-${name}`, name, source, group: "other" as const, originType: "feat" as const, description: `${name} text` });

  it("records features the catalog has no rule for, once, when a character's features are saved", () => {
    const character = db.addCharacterFromUrl("https://www.dndbeyond.com/characters/111", "campaign-rules");
    db.updateCharacter(character.id, { ruleset: "2024", features: [feature("Frenzy"), feature("Brand New Feat"), feature("Another Feat")] });
    db.updateCharacter(character.id, { features: [feature("Brand New Feat"), feature("Another Feat")] });

    const names = db.listCombatRuleObservations().map((o) => o.name);
    // Frenzy has a rule, so it is not an observation; the unknown ones are recorded exactly once each.
    expect(names).not.toContain("Frenzy");
    expect(names.filter((n) => n === "Brand New Feat")).toHaveLength(1);
    expect(names).toContain("Another Feat");
    expect(db.listCombatRuleObservations().find((o) => o.name === "Brand New Feat")).toMatchObject({ ruleset: "2024", status: "unreviewed", group: "other", source: "Feat" });
  });

  it("does nothing on updates that do not carry features", () => {
    const before = db.listCombatRuleObservations().length;
    const character = db.addCharacterFromUrl("https://www.dndbeyond.com/characters/222", "campaign-rules");
    db.updateCharacter(character.id, { name: "Renamed" });
    expect(db.listCombatRuleObservations()).toHaveLength(before);
  });

  it("is global: deleting a campaign leaves what was observed", () => {
    const campaign = db.createCampaign({ name: "Rules cascade" });
    const character = db.addCharacterFromUrl("https://www.dndbeyond.com/characters/333", campaign.id);
    db.updateCharacter(character.id, { features: [feature("Survives Campaign Delete")] });
    db.deleteCampaign(campaign.id);
    expect(db.listCombatRuleObservations().map((o) => o.name)).toContain("Survives Campaign Delete");
  });
});
