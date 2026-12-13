import { findRule, rulesetOf } from "./encounter/combatRules";
import "server-only";
import path from "path";
import fs from "fs";
import Database from "better-sqlite3";
import { AssistantChatMessage, AssistantQueryEntityKind, Campaign, CampaignSummary, Character, Creature, CreatureTrait, CustomConditionTemplate, HpHistoryEntry, ItemCategory, ItemRarity, JournalEntry, JournalEntryAudience, JournalSession, JournalSessionSummary, QuickLink, Encounter, CombatRuleObservation, Feature } from "./types";
import type { UserRole } from "./auth";
import { extractDndBeyondCharacterId } from "./dndBeyondUrl";
import { nullsToUndefined } from "./nullsToUndefined";
import { demoCharacters } from "./mockData";
import { formatSessionTitle } from "./journal";
import type { AiReasoningEffort, AiReply, AiTacticalResponse } from "./schemas";

// `DATA_DIR` lets a Railway (or any host's) persistent volume live at
// whatever path it was actually mounted at — without it, the sqlite file
// always lands in `<working dir>/data`, which is fine for local dev but
// silently writes to the container's ephemeral filesystem in production if
// the volume was mounted somewhere else, losing all data on every redeploy.
const DB_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(process.cwd(), "data");
const DB_PATH = path.join(DB_DIR, "dm-dashboard.sqlite");

const DEMO_CAMPAIGN_ID = "demo-campaign";

function openDb(): Database.Database {
  if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
  const db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL,
      data TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      position INTEGER NOT NULL,
      data TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS creatures (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      data TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS journal_sessions (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      date_key TEXT NOT NULL,
      data TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS journal_entries (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      data TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS encounters (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      data TEXT NOT NULL
    )
  `);
  // Global (no campaign_id, nothing cascades): what a feature does is a fact about the rules, shared by every
  // campaign — see `CombatRuleObservation`.
  db.exec(`
    CREATE TABLE IF NOT EXISTS combat_rules (
      key TEXT PRIMARY KEY,
      data TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS assistant_messages (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      data TEXT NOT NULL
    )
  `);
  // `assistant_queries` (one row per discrete "ask," newest-first history
  // tab) was replaced by `assistant_messages` above (a chronological chat
  // log the panel now shows directly, no separate tab) in the same round
  // that added the chat UI — same "drop the deprecated table outright"
  // precedent as `bestiary_templates` below, since this shipped so recently
  // that no real conversation data is worth migrating forward.
  db.exec(`DROP TABLE IF EXISTS assistant_queries`);
  // The shared cross-campaign bestiary this project shipped earlier turned
  // out to cause more problems than it solved: an invisible cache with no
  // way to view/edit it directly, silently drifting from a creature's actual
  // stats the moment that creature was edited (only adding one wrote back to
  // it). Dropped in favor of just re-searching Open5e or re-importing a
  // saved YAML file for something reused — both are explicit, DM-controlled
  // actions instead of a hidden synced table.
  db.exec(`DROP TABLE IF EXISTS bestiary_templates`);

  // `characters` predates campaigns — `CREATE TABLE IF NOT EXISTS` above
  // doesn't retrofit a column onto an already-existing table, so an existing
  // DB needs an explicit migration instead.
  const characterColumns = db.prepare("PRAGMA table_info(characters)").all() as Array<{ name: string }>;
  if (!characterColumns.some((c) => c.name === "campaign_id")) {
    db.exec("ALTER TABLE characters ADD COLUMN campaign_id TEXT NOT NULL DEFAULT ''");
  }

  return db;
}

/**
 * One-time upgrade for campaigns/characters/creatures saved before custom
 * conditions became a shared per-campaign library (`Campaign
 * .customConditionLibrary`, `CustomConditionTemplate`) — an old row's
 * `customConditions`/`combat.customConditions` was a self-contained array of
 * `{id, name, description, disabled}` objects with no link to any other
 * entity's copy of the "same" homebrew condition. Runs a raw SQL read/write
 * pass rather than going through `rowToCharacter`/`rowToCreature` (those only
 * normalize a single row on read, never write back, and have no access to
 * the campaign's own library to push new entries into). Skipped per-campaign
 * the moment that campaign already has a `customConditionLibrary` key —
 * whether from a prior run of this migration or because it's a fresh
 * campaign that has only ever used the new model — so this is idempotent and
 * cheap to leave running on every boot rather than needing a one-shot
 * version marker. A `disabled: true` entry keeps its library definition
 * (nothing typed into it is lost) but starts out unattached — the new model
 * has no "attached but off" state; the same effect is now just "not
 * currently attached," reachable again via the pill grid.
 */
function migrateCustomConditionLibrary(db: Database.Database): void {
  const campaignRows = db.prepare("SELECT id, data FROM campaigns").all() as Array<{ id: string; data: string }>;
  for (const campaignRow of campaignRows) {
    const campaign = JSON.parse(campaignRow.data) as Campaign;
    if (campaign.customConditionLibrary) continue;

    const characterRows = db.prepare("SELECT id, data FROM characters WHERE campaign_id = ?").all(campaign.id) as Array<{
      id: string;
      data: string;
    }>;
    const creatureRows = db.prepare("SELECT id, data FROM creatures WHERE campaign_id = ?").all(campaign.id) as Array<{
      id: string;
      data: string;
    }>;

    type LegacyCustomCondition = { name: string; description?: string; disabled?: boolean };
    const hasLegacyData =
      characterRows.some((r) => (JSON.parse(r.data).combat as { customConditions?: unknown } | undefined)?.customConditions) ||
      creatureRows.some((r) => (JSON.parse(r.data) as { customConditions?: unknown }).customConditions);
    if (!hasLegacyData) continue;

    const library: CustomConditionTemplate[] = [];
    function libraryIdFor(name: string, description: string | undefined): string {
      const existing = library.find((l) => l.name === name);
      if (existing) return existing.id;
      const id = `cclib-${Date.now()}-${library.length}-${Math.random().toString(36).slice(2, 7)}`;
      library.push({ id, name, description });
      return id;
    }

    const updateCharacterStmt = db.prepare("UPDATE characters SET data = ? WHERE id = ?");
    for (const row of characterRows) {
      const data = JSON.parse(row.data);
      const legacy = data.combat?.customConditions as LegacyCustomCondition[] | undefined;
      if (!legacy) continue;
      const ids: string[] = [];
      for (const c of legacy) {
        const id = libraryIdFor(c.name, c.description);
        if (!c.disabled) ids.push(id);
      }
      data.combat.customConditionIds = ids;
      delete data.combat.customConditions;
      updateCharacterStmt.run(JSON.stringify(data), row.id);
    }

    const updateCreatureStmt = db.prepare("UPDATE creatures SET data = ? WHERE id = ?");
    for (const row of creatureRows) {
      const data = JSON.parse(row.data);
      const legacy = data.customConditions as LegacyCustomCondition[] | undefined;
      if (!legacy) continue;
      const ids: string[] = [];
      for (const c of legacy) {
        const id = libraryIdFor(c.name, c.description);
        if (!c.disabled) ids.push(id);
      }
      data.customConditionIds = ids;
      delete data.customConditions;
      updateCreatureStmt.run(JSON.stringify(data), row.id);
    }

    campaign.customConditionLibrary = library;
    db.prepare("UPDATE campaigns SET data = ? WHERE id = ?").run(JSON.stringify(campaign), campaign.id);
  }
}

// Reused across hot-reloads in dev so we don't reopen the file on every request.
declare global {
  var __dmDashboardDb: Database.Database | undefined;
}

function getDb(): Database.Database {
  if (!global.__dmDashboardDb) {
    const db = openDb();

    const campaignCount = db.prepare("SELECT COUNT(*) AS count FROM campaigns").get() as { count: number };
    if (campaignCount.count === 0) {
      const campaign: Campaign = {
        id: DEMO_CAMPAIGN_ID,
        name: "The Sundered Vale",
        notes: "",
        createdAt: new Date().toISOString(),
      };
      db.prepare("INSERT INTO campaigns (id, position, data) VALUES (?, ?, ?)").run(
        campaign.id,
        0,
        JSON.stringify(campaign)
      );
    }

    // Backfills any character saved before campaigns existed onto the demo
    // campaign — covers upgrading an existing single-tenant DB, not just a
    // fresh install (which seeds characters already carrying this id below).
    db.prepare("UPDATE characters SET campaign_id = ? WHERE campaign_id = ''").run(DEMO_CAMPAIGN_ID);

    const count = db.prepare("SELECT COUNT(*) AS count FROM characters").get() as { count: number };
    if (count.count === 0) {
      const insert = db.prepare(
        "INSERT INTO characters (id, campaign_id, position, data) VALUES (?, ?, ?, ?)"
      );
      demoCharacters.forEach((character, index) => {
        insert.run(character.id, character.campaignId, index, JSON.stringify(character));
      });
    }

    migrateCustomConditionLibrary(db);

    global.__dmDashboardDb = db;
  }
  return global.__dmDashboardDb;
}

/** Legacy items (saved before ItemCategory existed) get a rarity-based guess instead of a DB migration. */
function legacyItemCategory(rarity: ItemRarity): ItemCategory {
  return rarity !== "Common" && rarity !== "Unknown" ? "Magic Item" : "Gear";
}

/**
 * Rows saved before fields like senses/saving throws/passive skills existed
 * won't have them in their stored JSON — backfill safe defaults on read so
 * older characters don't crash the UI (which assumes these are always
 * arrays/numbers, never undefined) instead of requiring a DB migration.
 */
function rowToCharacter(row: { data: string }): Character {
  const parsed = JSON.parse(row.data) as Character;
  return {
    ...parsed,
    savingThrowProficiencies: parsed.savingThrowProficiencies ?? [],
    skillProficiencies: (parsed.skillProficiencies ?? []).map((s) => ({ ...s, proficient: s.proficient ?? true })),
    resistances: parsed.resistances ?? [],
    immunities: parsed.immunities ?? [],
    vulnerabilities: parsed.vulnerabilities ?? [],
    advantages: parsed.advantages ?? [],
    senses: parsed.senses ?? [],
    languages: parsed.languages ?? [],
    toolProficiencies: parsed.toolProficiencies ?? [],
    armorProficiencies: parsed.armorProficiencies ?? [],
    weaponProficiencies: parsed.weaponProficiencies ?? [],
    inventory: (parsed.inventory ?? []).map((i) => ({ ...i, category: i.category ?? legacyItemCategory(i.rarity) })),
    currency: parsed.currency ?? { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
    knownSpells: parsed.knownSpells ?? [],
    features: (parsed.features ?? []).map((f) => ({ ...f, group: f.group ?? "other", originType: f.originType ?? "class" })),
    attacks: parsed.attacks ?? [],
    quickNotes: parsed.quickNotes ?? [],
    combat: {
      ...parsed.combat,
      passiveInvestigation: parsed.combat?.passiveInvestigation ?? 10,
      passiveInsight: parsed.combat?.passiveInsight ?? 10,
    },
  };
}

/**
 * `COUNT(DISTINCT ...)` on both, not plain `COUNT`, because joining
 * `characters` AND `creatures` in the same query multiplies rows (a
 * campaign with 3 characters and 2 creatures produces 3×2 = 6 joined rows
 * before `GROUP BY` collapses them back to one) — a plain `COUNT(ch.id)`
 * would count each character once per creature instead of once overall.
 */
export function listCampaigns(): CampaignSummary[] {
  const rows = getDb()
    .prepare(
      `SELECT c.data AS data, COUNT(DISTINCT ch.id) AS characterCount, COUNT(DISTINCT cr.id) AS creatureCount
       FROM campaigns c
       LEFT JOIN characters ch ON ch.campaign_id = c.id
       LEFT JOIN creatures cr ON cr.campaign_id = c.id
       GROUP BY c.id
       ORDER BY c.position ASC`
    )
    .all() as Array<{ data: string; characterCount: number; creatureCount: number }>;
  return rows.map((row) => ({
    ...(JSON.parse(row.data) as Campaign),
    characterCount: row.characterCount,
    creatureCount: row.creatureCount,
  }));
}

export function getCampaign(id: string): Campaign | null {
  const row = getDb().prepare("SELECT data FROM campaigns WHERE id = ?").get(id) as { data: string } | undefined;
  return row ? (JSON.parse(row.data) as Campaign) : null;
}

export function createCampaign(input: { name: string; notes?: string; logoUrl?: string }): Campaign {
  const db = getDb();
  const campaign: Campaign = {
    id: `campaign-${Date.now()}`,
    name: input.name,
    notes: input.notes ?? "",
    createdAt: new Date().toISOString(),
    ...(input.logoUrl ? { logoUrl: input.logoUrl } : {}),
  };
  const maxPosition = db.prepare("SELECT MAX(position) AS maxPosition FROM campaigns").get() as {
    maxPosition: number | null;
  };
  const position = (maxPosition.maxPosition ?? -1) + 1;
  db.prepare("INSERT INTO campaigns (id, position, data) VALUES (?, ?, ?)").run(
    campaign.id,
    position,
    JSON.stringify(campaign)
  );
  return campaign;
}

export function updateCampaign(id: string, updates: Partial<Campaign>): Campaign | null {
  const existing = getCampaign(id);
  if (!existing) return null;
  const updated: Campaign = { ...existing, ...updates, id: existing.id };
  getDb().prepare("UPDATE campaigns SET data = ? WHERE id = ?").run(JSON.stringify(updated), id);
  return updated;
}

export function reorderCampaigns(orderedIds: string[]): void {
  const db = getDb();
  const update = db.prepare("UPDATE campaigns SET position = ? WHERE id = ?");
  const transaction = db.transaction((ids: string[]) => {
    ids.forEach((id, index) => update.run(index, id));
  });
  transaction(orderedIds);
}

/** Cascades: a campaign's characters, creatures, journal, and assistant-query history all have nowhere else to belong, so removing it takes all of that with it. */
export function deleteCampaign(id: string): void {
  const db = getDb();
  const transaction = db.transaction(() => {
    db.prepare("DELETE FROM characters WHERE campaign_id = ?").run(id);
    db.prepare("DELETE FROM creatures WHERE campaign_id = ?").run(id);
    db.prepare("DELETE FROM encounters WHERE campaign_id = ?").run(id);
    db.prepare("DELETE FROM journal_entries WHERE campaign_id = ?").run(id);
    db.prepare("DELETE FROM journal_sessions WHERE campaign_id = ?").run(id);
    db.prepare("DELETE FROM assistant_messages WHERE campaign_id = ?").run(id);
    db.prepare("DELETE FROM campaigns WHERE id = ?").run(id);
  });
  transaction();
}

// Every other id in this file is `${prefix}-${Date.now()}` — fine when
// exactly one row is created per request, but `duplicateCampaign`/
// `importCampaign` below insert a whole campaign's worth of rows in a single
// synchronous transaction, where `Date.now()` alone can repeat across
// several of them. The counter suffix guarantees uniqueness within one such
// batch without changing the convention for every other single-row creator.
let batchIdCounter = 0;
function freshId(prefix: string): string {
  batchIdCounter += 1;
  return `${prefix}-${Date.now()}-${batchIdCounter}`;
}

/**
 * Full deep copy for a fresh campaign — new ids throughout (campaign,
 * characters, creatures), never shared references, so editing the copy (or
 * the original) afterward can never bleed into the other the way it would
 * if a character row were simply reassigned to a second `campaignId`.
 * Journal is deliberately NOT carried over: a duplicate is meant as a
 * reusable template/one-shot starting point (same roster, same notes/quick
 * links), and the source campaign's session log wouldn't make sense
 * attached to a campaign that hasn't been played yet — see `importCampaign`
 * below for the restore case, which does carry it over.
 */
export function duplicateCampaign(
  sourceId: string
): { campaign: Campaign; characters: Character[]; creatures: Creature[] } | null {
  const source = getCampaign(sourceId);
  if (!source) return null;
  const db = getDb();

  const run = db.transaction(() => {
    const newCampaignId = freshId("campaign");
    const campaign: Campaign = { ...source, id: newCampaignId, name: `${source.name} (Copy)`, createdAt: new Date().toISOString() };
    const maxCampaignPosition = db.prepare("SELECT MAX(position) AS maxPosition FROM campaigns").get() as {
      maxPosition: number | null;
    };
    db.prepare("INSERT INTO campaigns (id, position, data) VALUES (?, ?, ?)").run(
      campaign.id,
      (maxCampaignPosition.maxPosition ?? -1) + 1,
      JSON.stringify(campaign)
    );

    // Tracked so a companion's `ownerCharacterId` below can follow its owner
    // to the owner's own fresh id, instead of pointing at a character that
    // only exists back in the source campaign.
    const characterIdMap = new Map<string, string>();
    const characters = listCharacters(sourceId).map((character, index) => {
      const copy: Character = { ...character, id: freshId("char"), campaignId: newCampaignId };
      characterIdMap.set(character.id, copy.id);
      db.prepare("INSERT INTO characters (id, campaign_id, position, data) VALUES (?, ?, ?, ?)").run(
        copy.id,
        copy.campaignId,
        index,
        JSON.stringify(copy)
      );
      return copy;
    });

    const now = new Date().toISOString();
    const creatureIdMap = new Map<string, string>();
    const creatures = listCreatures(sourceId).map((creature, index) => {
      const copy: Creature = {
        ...creature,
        id: freshId("creature"),
        campaignId: newCampaignId,
        ownerCharacterId: creature.ownerCharacterId ? characterIdMap.get(creature.ownerCharacterId) : creature.ownerCharacterId,
        createdAt: now,
        updatedAt: now,
      };
      creatureIdMap.set(creature.id, copy.id);
      db.prepare("INSERT INTO creatures (id, campaign_id, position, data) VALUES (?, ?, ?, ?)").run(
        copy.id,
        copy.campaignId,
        index,
        JSON.stringify(copy)
      );
      return copy;
    });

    // Prepared encounters ride along with the roster they were built from: their per-combatant setup is keyed by
    // character/creature id, so each key follows its combatant to the fresh id (a combatant with no counterpart
    // — nothing should be missing, but a dangling key would be dead weight — is dropped).
    listEncounters(sourceId).forEach((encounter, index) => {
      const remap = <T>(setups: Record<string, T>, idMap: Map<string, string>): Record<string, T> =>
        Object.fromEntries(Object.entries(setups).flatMap(([key, value]) => (idMap.has(key) ? [[idMap.get(key) as string, value]] : [])));
      const copy: Encounter = {
        ...encounter,
        id: freshId("encounter"),
        campaignId: newCampaignId,
        allies: { ...remap(encounter.allies, characterIdMap), ...remap(encounter.allies, creatureIdMap) },
        enemies: remap(encounter.enemies, creatureIdMap),
        createdAt: now,
        updatedAt: now,
      };
      db.prepare("INSERT INTO encounters (id, campaign_id, position, data) VALUES (?, ?, ?, ?)").run(
        copy.id,
        copy.campaignId,
        index,
        JSON.stringify(copy)
      );
    });

    return { campaign, characters, creatures };
  });

  return run();
}

/**
 * Restores a campaign from its own `GET /api/campaigns/[id]/export` output
 * (`docs/campaign-export-format.md`) — always as a brand-new campaign with
 * fresh ids throughout, never overwriting an existing one, so importing the
 * same backup file twice just produces two campaigns rather than erroring
 * or clobbering. Journal IS carried over here (unlike `duplicateCampaign`'s
 * deliberate omission above) since a restore is meant to bring back
 * everything the export captured, including session history.
 * `ownerCharacterId` and journal-entry `sessionId` are remapped through the
 * fresh ids the same way `duplicateCampaign` remaps `ownerCharacterId`, so
 * cross-references inside the import survive even though every id in it is
 * being replaced. Fields the schema didn't validate (everything past the
 * envelope — see `campaignImportSchema`'s own doc comment) pass straight
 * through via the object spreads below, same trust boundary as a hand-typed
 * character/creature already saved through the normal edit forms.
 */
export function importCampaign(payload: {
  campaign: { name: string; notes?: string; logoUrl?: string; quickLinks?: QuickLink[]; createdAt?: string };
  characters?: Character[];
  creatures?: Creature[];
  journalSessions?: JournalSession[];
  journalEntries?: JournalEntry[];
}): { campaign: Campaign; characters: Character[]; creatures: Creature[] } {
  const db = getDb();

  const run = db.transaction(() => {
    const newCampaignId = freshId("campaign");
    const campaign: Campaign = {
      id: newCampaignId,
      name: payload.campaign.name,
      notes: payload.campaign.notes ?? "",
      createdAt: payload.campaign.createdAt ?? new Date().toISOString(),
      ...(payload.campaign.logoUrl ? { logoUrl: payload.campaign.logoUrl } : {}),
      ...(payload.campaign.quickLinks ? { quickLinks: payload.campaign.quickLinks } : {}),
    };
    const maxCampaignPosition = db.prepare("SELECT MAX(position) AS maxPosition FROM campaigns").get() as {
      maxPosition: number | null;
    };
    db.prepare("INSERT INTO campaigns (id, position, data) VALUES (?, ?, ?)").run(
      campaign.id,
      (maxCampaignPosition.maxPosition ?? -1) + 1,
      JSON.stringify(campaign)
    );

    const characterIdMap = new Map<string, string>();
    const characters = (payload.characters ?? []).map((character, index) => {
      const copy: Character = { ...character, id: freshId("char"), campaignId: newCampaignId };
      characterIdMap.set(character.id, copy.id);
      db.prepare("INSERT INTO characters (id, campaign_id, position, data) VALUES (?, ?, ?, ?)").run(
        copy.id,
        copy.campaignId,
        index,
        JSON.stringify(copy)
      );
      return copy;
    });

    const now = new Date().toISOString();
    const creatures = (payload.creatures ?? []).map((creature, index) => {
      const copy: Creature = {
        ...creature,
        id: freshId("creature"),
        campaignId: newCampaignId,
        ownerCharacterId: creature.ownerCharacterId ? characterIdMap.get(creature.ownerCharacterId) : creature.ownerCharacterId,
        createdAt: creature.createdAt ?? now,
        updatedAt: now,
      };
      db.prepare("INSERT INTO creatures (id, campaign_id, position, data) VALUES (?, ?, ?, ?)").run(
        copy.id,
        copy.campaignId,
        index,
        JSON.stringify(copy)
      );
      return copy;
    });

    const sessionIdMap = new Map<string, string>();
    (payload.journalSessions ?? []).forEach((session) => {
      const copy: JournalSession = { ...session, id: freshId("journal-session"), campaignId: newCampaignId };
      sessionIdMap.set(session.id, copy.id);
      db.prepare("INSERT INTO journal_sessions (id, campaign_id, date_key, data) VALUES (?, ?, ?, ?)").run(
        copy.id,
        copy.campaignId,
        copy.dateKey,
        JSON.stringify(copy)
      );
    });

    // A journal entry whose session didn't make it into this import (a
    // malformed or hand-edited export) has nowhere valid to attach — skipped
    // rather than inserted with a dangling `sessionId`, which would crash
    // the journal UI the first time it tried to resolve that session.
    (payload.journalEntries ?? []).forEach((entry) => {
      const newSessionId = sessionIdMap.get(entry.sessionId);
      if (!newSessionId) return;
      const copy: JournalEntry = { ...entry, id: freshId("journal-entry"), campaignId: newCampaignId, sessionId: newSessionId };
      db.prepare("INSERT INTO journal_entries (id, campaign_id, session_id, data) VALUES (?, ?, ?, ?)").run(
        copy.id,
        copy.campaignId,
        copy.sessionId,
        JSON.stringify(copy)
      );
    });

    return { campaign, characters, creatures };
  });

  return run();
}

export function listCharacters(campaignId: string): Character[] {
  const rows = getDb()
    .prepare("SELECT data FROM characters WHERE campaign_id = ? ORDER BY position ASC")
    .all(campaignId) as Array<{ data: string }>;
  return rows.map(rowToCharacter);
}

export function getCharacter(id: string): Character | null {
  const row = getDb().prepare("SELECT data FROM characters WHERE id = ?").get(id) as
    | { data: string }
    | undefined;
  return row ? rowToCharacter(row) : null;
}

export function createBlankCharacter(url: string, campaignId: string): Character {
  const ddbId = extractDndBeyondCharacterId(url);
  return {
    // `freshId`, not `char-${ddbId}` — that derived id was global (not
    // scoped to this campaign), so adding the *same* D&D Beyond character
    // to a second campaign generated the exact same `id` as the row
    // already sitting in the first one, and `addCharacterFromUrl`'s plain
    // `INSERT` (not `INSERT OR REPLACE`) threw on the primary-key
    // collision. The actual "already added" guard (POST /api/characters)
    // already checks `dndBeyondUrl` within the target campaign specifically
    // — it never needed the id itself to encode the ddbId.
    id: freshId("char"),
    campaignId,
    name: ddbId ? `Character #${ddbId}` : "New Character",
    race: "",
    className: "",
    level: 1,
    role: "",
    heroicInspiration: false,
    initiative: 0,
    combat: {
      hp: 0,
      maxHp: 0,
      tempHp: 0,
      ac: 10,
      speed: 30,
      passivePerception: 10,
      passiveInvestigation: 10,
      passiveInsight: 10,
      conditions: [],
      exhaustion: 0,
    },
    stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    resources: [],
    spellSlots: [],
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
    knownSpells: [],
    features: [],
    attacks: [],
    notes: "",
    quickNotes: [],
    dndBeyondUrl: url,
    synced: false,
  };
}

export function addCharacterFromUrl(url: string, campaignId: string): Character {
  const db = getDb();
  const character = createBlankCharacter(url, campaignId);
  const maxPosition = db
    .prepare("SELECT MAX(position) AS maxPosition FROM characters WHERE campaign_id = ?")
    .get(campaignId) as { maxPosition: number | null };
  const position = (maxPosition.maxPosition ?? -1) + 1;
  db.prepare("INSERT INTO characters (id, campaign_id, position, data) VALUES (?, ?, ?, ?)").run(
    character.id,
    campaignId,
    position,
    JSON.stringify(character)
  );
  return character;
}

export function updateCharacter(id: string, updates: Partial<Character>): Character | null {
  const existing = getCharacter(id);
  if (!existing) return null;
  const updated: Character = { ...existing, ...updates, id: existing.id };
  getDb().prepare("UPDATE characters SET data = ? WHERE id = ?").run(JSON.stringify(updated), id);
  // Features only arrive with a sync or an import, so that is when the combat-rules catalog learns what exists.
  if (updates.features) observeFeatures(updated);
  return updated;
}

/**
 * Records every feature of `character` the catalog has no rule for as an
 * `unreviewed` observation, so the list of "things that might add damage"
 * fills itself as characters are synced. A row is written once per distinct
 * feature (`INSERT OR IGNORE`), so re-syncing is cheap and never duplicates.
 */
export function observeFeatures(character: Pick<Character, "ruleset" | "features">): void {
  const ruleset = rulesetOf(character);
  const insert = getDb().prepare("INSERT OR IGNORE INTO combat_rules (key, data) VALUES (?, ?)");
  const now = new Date().toISOString();
  const write = getDb().transaction((features: Feature[]) => {
    for (const feature of features) {
      if (findRule(feature.name, ruleset)) continue;
      const key = `${ruleset}|${feature.name}|${feature.source}`;
      const observation: CombatRuleObservation = {
        key,
        name: feature.name,
        source: feature.source,
        ruleset,
        group: feature.group,
        sample: feature.description?.slice(0, 300),
        status: "unreviewed",
        firstSeenAt: now,
      };
      insert.run(key, JSON.stringify(observation));
    }
  });
  write(character.features);
}

/** Everything the calculator has seen but not yet described, oldest first. */
export function listCombatRuleObservations(): CombatRuleObservation[] {
  const rows = getDb().prepare("SELECT data FROM combat_rules").all() as Array<{ data: string }>;
  return rows.map((row) => JSON.parse(row.data) as CombatRuleObservation).sort((a, b) => a.firstSeenAt.localeCompare(b.firstSeenAt));
}

export function removeCharacter(id: string): void {
  const db = getDb();
  const transaction = db.transaction(() => {
    db.prepare("DELETE FROM characters WHERE id = ?").run(id);
    db.prepare("DELETE FROM assistant_messages WHERE entity_id = ?").run(id);
  });
  transaction();
}

export function reorderCharacters(orderedIds: string[]): void {
  const db = getDb();
  const update = db.prepare("UPDATE characters SET position = ? WHERE id = ?");
  const transaction = db.transaction((ids: string[]) => {
    ids.forEach((id, index) => update.run(index, id));
  });
  transaction(orderedIds);
}

/**
 * A trait's `attack.damage` used to be one `{ damage: string; damageType?:
 * string }` pair rather than a list of rolls — reading a row saved before
 * that changed would otherwise break every consumer that now expects
 * `damage` to be an array (`.map`, `.length`, ...). `attack.damage` is
 * checked directly rather than trusting the type system here, since a
 * legacy row's actual runtime shape doesn't match `CreatureAttack` even
 * though `JSON.parse` above types it as one.
 */
function normalizeTrait(trait: CreatureTrait): CreatureTrait {
  const attack = trait.attack;
  if (!attack) return trait;
  if (Array.isArray(attack.damage as unknown)) return trait;
  const legacy = attack as unknown as { damage?: string; damageType?: string };
  return {
    ...trait,
    attack: {
      attackType: attack.attackType,
      attackBonus: attack.attackBonus,
      range: attack.range,
      damage: legacy.damage ? [{ dice: legacy.damage, damageType: legacy.damageType }] : [],
    },
  };
}

/**
 * `CreatureSpellcasting` used to carry a flat `spells: string[]` of
 * pre-combined "label: spell, spell" lines rather than structured
 * `spellGroups` — same "old shape doesn't match the current type at
 * runtime" situation as `normalizeTrait` above, parsed with the same
 * label/comma-split convention the old display code used.
 */
function normalizeSpellcasting(spellcasting: Creature["spellcasting"]): Creature["spellcasting"] {
  if (!spellcasting) return spellcasting;
  if (Array.isArray(spellcasting.spellGroups as unknown)) return spellcasting;
  const legacy = spellcasting as unknown as { spells?: string[] };
  const spellGroups = (legacy.spells ?? []).map((line) => {
    const separatorIndex = line.indexOf(":");
    if (separatorIndex === -1) return { label: "", spells: [line.trim()].filter(Boolean) };
    return {
      label: line.slice(0, separatorIndex).trim(),
      spells: line
        .slice(separatorIndex + 1)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    };
  });
  return { ability: spellcasting.ability, saveDc: spellcasting.saveDc, attackBonus: spellcasting.attackBonus, spellGroups };
}

/** Rows saved before `conditions`/`exhaustion`/`tempHp`/`templateName`/`category` existed on Creature won't have them in their stored JSON. */
function rowToCreature(row: { data: string }): Creature {
  const parsed = JSON.parse(row.data) as Creature;
  return {
    ...parsed,
    tempHp: parsed.tempHp ?? 0,
    conditions: parsed.conditions ?? [],
    exhaustion: parsed.exhaustion ?? 0,
    traits: (parsed.traits ?? []).map(normalizeTrait),
    spellcasting: normalizeSpellcasting(parsed.spellcasting),
    templateName: parsed.templateName ?? parsed.name,
    // Historically this whole block was used only for player-controlled
    // summons/companions, so that's the least surprising default for
    // creatures saved before the category split existed.
    category: parsed.category ?? "companion",
  };
}

export function listCreatures(campaignId: string): Creature[] {
  const rows = getDb()
    .prepare("SELECT data FROM creatures WHERE campaign_id = ? ORDER BY position ASC")
    .all(campaignId) as Array<{ data: string }>;
  return rows.map(rowToCreature);
}

export function getCreature(id: string): Creature | null {
  const row = getDb().prepare("SELECT data FROM creatures WHERE id = ?").get(id) as { data: string } | undefined;
  return row ? rowToCreature(row) : null;
}

export function createCreature(input: Omit<Creature, "id" | "createdAt" | "updatedAt">): Creature {
  const db = getDb();
  const now = new Date().toISOString();
  const creature: Creature = { ...input, id: `creature-${Date.now()}`, createdAt: now, updatedAt: now };
  const maxPosition = db
    .prepare("SELECT MAX(position) AS maxPosition FROM creatures WHERE campaign_id = ?")
    .get(creature.campaignId) as { maxPosition: number | null };
  const position = (maxPosition.maxPosition ?? -1) + 1;
  db.prepare("INSERT INTO creatures (id, campaign_id, position, data) VALUES (?, ?, ?, ?)").run(
    creature.id,
    creature.campaignId,
    position,
    JSON.stringify(creature)
  );
  return creature;
}

/** Builds an `HpHistoryEntry` for a pool that actually changed, or `null` if `updates` didn't touch it or left it at the same value. */
function hpHistoryEntry(
  field: HpHistoryEntry["field"],
  previous: number,
  next: number | undefined,
  now: string
): HpHistoryEntry | null {
  if (next === undefined || next === previous) return null;
  return { id: `hp-history-${now}-${field}-${Math.random().toString(36).slice(2, 7)}`, timestamp: now, field, previous, next, delta: next - previous };
}

/**
 * `formValueToCreatureUpdates` (in `creatureForm.ts`) sends an explicit
 * `null` for an optional field the form left blank — a "please clear this"
 * signal that (unlike `undefined`) actually survives `JSON.stringify` over
 * the wire. `creatureUpdateSchema` in `schemas.ts` accepts that `null` on
 * every field it can arrive on, so `updateCreature`'s own parameter type
 * has to admit it too — hence `NullableCreatureUpdates` instead of a plain
 * `Partial<Creature>` here.
 */
type NullableCreatureUpdates = { [K in keyof Creature]?: Creature[K] | null };

export function updateCreature(id: string, updates: NullableCreatureUpdates): Creature | null {
  const existing = getCreature(id);
  if (!existing) return null;
  // `{...existing, ...updates}` below already does the right thing for an
  // `undefined`-valued key (it overwrites, clearing the field) — it just
  // can't receive one straight from the client, hence the normalization.
  const normalizedUpdates = nullsToUndefined(updates) as Partial<Creature>;
  const now = new Date().toISOString();
  // Append-only, and computed here rather than trusted from the client (see
  // `Creature.hpHistory`'s own doc comment) — this is the one place every
  // PATCH that changes `hp`/`tempHp` actually passes through, regardless of
  // whether the DM typed a delta or an absolute number into the HP bar.
  const hpHistory = [
    ...(existing.hpHistory ?? []),
    hpHistoryEntry("hp", existing.hp, normalizedUpdates.hp, now),
    hpHistoryEntry("tempHp", existing.tempHp, normalizedUpdates.tempHp, now),
  ].filter((entry): entry is HpHistoryEntry => entry !== null);
  const updated: Creature = {
    ...existing,
    ...normalizedUpdates,
    id: existing.id,
    hpHistory,
    // A creature saved before this field existed has neither timestamp —
    // `existing.createdAt` alone would stay permanently undefined, losing
    // the distinction between "never edited" and "edited" for good.
    // Backfilling from whatever timestamp we DO have on record — the
    // creature's last known `updatedAt`, or `now` if it has neither —
    // anchors `createdAt` on this update so every edit after this one keeps
    // that distinction correctly; reusing the single `now` for both fields
    // in the "neither exists yet" case keeps them equal, same as a
    // brand-new creature would have.
    createdAt: existing.createdAt ?? existing.updatedAt ?? now,
    updatedAt: now,
  };
  getDb().prepare("UPDATE creatures SET data = ? WHERE id = ?").run(JSON.stringify(updated), id);
  return updated;
}

/**
 * Wipes a creature's `hpHistory` log without touching `hp`/`tempHp`
 * themselves or bumping `updatedAt` — a separate action from `updateCreature`
 * (which only ever appends to the log, never lets a caller clear it via a
 * client-writable field; see `Creature.hpHistory`'s doc comment) so this is
 * the one deliberate, explicit way to reset it.
 */
export function clearCreatureHpHistory(id: string): Creature | null {
  const existing = getCreature(id);
  if (!existing) return null;
  const updated: Creature = { ...existing, hpHistory: [] };
  getDb().prepare("UPDATE creatures SET data = ? WHERE id = ?").run(JSON.stringify(updated), id);
  return updated;
}

export function removeCreature(id: string): void {
  const db = getDb();
  const transaction = db.transaction(() => {
    db.prepare("DELETE FROM creatures WHERE id = ?").run(id);
    db.prepare("DELETE FROM assistant_messages WHERE entity_id = ?").run(id);
  });
  transaction();
}

export function reorderCreatures(orderedIds: string[]): void {
  const db = getDb();
  const update = db.prepare("UPDATE creatures SET position = ? WHERE id = ?");
  const transaction = db.transaction((ids: string[]) => {
    ids.forEach((id, index) => update.run(index, id));
  });
  transaction(orderedIds);
}

// ---------------------------------------------------------------------------
// Encounters — a DM's saved Encounter Builder setups. Only the *setup* is
// stored (see `Encounter`'s own doc comment); every figure is recalculated
// from the live characters/creatures when an encounter is opened.
// ---------------------------------------------------------------------------

function rowToEncounter(row: { data: string }): Encounter {
  const parsed = JSON.parse(row.data) as Encounter;
  return {
    ...parsed,
    targetRounds: parsed.targetRounds ?? 4,
    resourceMode: parsed.resourceMode ?? "current",
    countAllies: parsed.countAllies ?? false,
    allies: parsed.allies ?? {},
    enemies: parsed.enemies ?? {},
  };
}

export function listEncounters(campaignId: string): Encounter[] {
  const rows = getDb()
    .prepare("SELECT data FROM encounters WHERE campaign_id = ? ORDER BY position ASC")
    .all(campaignId) as Array<{ data: string }>;
  return rows.map(rowToEncounter);
}

export function getEncounter(id: string): Encounter | null {
  const row = getDb().prepare("SELECT data FROM encounters WHERE id = ?").get(id) as { data: string } | undefined;
  return row ? rowToEncounter(row) : null;
}

function nextEncounterPosition(campaignId: string): number {
  const max = getDb()
    .prepare("SELECT MAX(position) AS maxPosition FROM encounters WHERE campaign_id = ?")
    .get(campaignId) as { maxPosition: number | null };
  return (max.maxPosition ?? -1) + 1;
}

export function createEncounter(input: Omit<Encounter, "id" | "createdAt" | "updatedAt">): Encounter {
  const now = new Date().toISOString();
  const encounter: Encounter = { ...input, id: freshId("encounter"), createdAt: now, updatedAt: now };
  getDb()
    .prepare("INSERT INTO encounters (id, campaign_id, position, data) VALUES (?, ?, ?, ?)")
    .run(encounter.id, encounter.campaignId, nextEncounterPosition(encounter.campaignId), JSON.stringify(encounter));
  return encounter;
}

/** `id`, `campaignId` and the timestamps are never taken from `updates` — an encounter cannot be moved to another campaign or backdated through a PATCH. */
export function updateEncounter(
  id: string,
  updates: Partial<Omit<Encounter, "id" | "campaignId" | "createdAt" | "updatedAt">>
): Encounter | null {
  const existing = getEncounter(id);
  if (!existing) return null;
  const updated: Encounter = { ...existing, ...updates, id: existing.id, campaignId: existing.campaignId, createdAt: existing.createdAt, updatedAt: new Date().toISOString() };
  getDb().prepare("UPDATE encounters SET data = ? WHERE id = ?").run(JSON.stringify(updated), id);
  return updated;
}

export function removeEncounter(id: string): void {
  getDb().prepare("DELETE FROM encounters WHERE id = ?").run(id);
}

/** A saved copy of an encounter as another variant — same setup, its own id and a "(copy)" name, appended to the end of the list. */
export function duplicateEncounter(id: string): Encounter | null {
  const source = getEncounter(id);
  if (!source) return null;
  return createEncounter({
    campaignId: source.campaignId,
    name: `${source.name.replace(/ \(copy\)$/, "")} (copy)`,
    targetRounds: source.targetRounds,
    resourceMode: source.resourceMode,
    countAllies: source.countAllies,
    allies: structuredClone(source.allies),
    enemies: structuredClone(source.enemies),
  });
}

function rowToJournalSession(row: { data: string }): JournalSession {
  return JSON.parse(row.data) as JournalSession;
}

function rowToJournalEntry(row: { data: string }): JournalEntry {
  return JSON.parse(row.data) as JournalEntry;
}

/**
 * Newest-first, with a per-session entry count. `audience` lives inside
 * `journal_entries.data` (JSON), not a real column, so it can't be filtered
 * in the SQL `COUNT` itself — one JOIN pulls every (session, entry) pair
 * and the counting happens in JS, same "load then reduce" approach already
 * used elsewhere in this file (`resolveOrCreateSessionForDate`,
 * `listJournalEntries`). `role` controls both what counts get included (a
 * player's count only ever reflects `"party"` entries — a `"dm"` entry
 * count would leak that DM-private notes exist) and which sessions are
 * returned at all (an archived session is dropped entirely for a
 * non-`"dm"` caller, not just marked — same "invisible, not just
 * restricted" rule the archived-session guard on the entries routes uses).
 */
export function listJournalSessions(campaignId: string, role: UserRole): JournalSessionSummary[] {
  const rows = getDb()
    .prepare(
      `SELECT s.data AS sessionData, e.data AS entryData
       FROM journal_sessions s
       LEFT JOIN journal_entries e ON e.session_id = s.id
       WHERE s.campaign_id = ?`
    )
    .all(campaignId) as Array<{ sessionData: string; entryData: string | null }>;

  const bySession = new Map<string, { session: JournalSession; entryCount: number }>();
  for (const row of rows) {
    const session = JSON.parse(row.sessionData) as JournalSession;
    if (!bySession.has(session.id)) bySession.set(session.id, { session, entryCount: 0 });
    if (row.entryData) {
      const entry = JSON.parse(row.entryData) as JournalEntry;
      if (role === "dm" || entry.audience === "party") bySession.get(session.id)!.entryCount += 1;
    }
  }

  return [...bySession.values()]
    .filter(({ session }) => role === "dm" || !session.archived)
    .map(({ session, entryCount }) => ({ ...session, entryCount }))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function getJournalSession(id: string): JournalSession | null {
  const row = getDb().prepare("SELECT data FROM journal_sessions WHERE id = ?").get(id) as { data: string } | undefined;
  return row ? rowToJournalSession(row) : null;
}

function insertJournalSession(campaignId: string, dateKey: string): JournalSession {
  const session: JournalSession = {
    id: `journal-session-${Date.now()}`,
    campaignId,
    dateKey,
    title: formatSessionTitle(dateKey),
    startedAt: new Date().toISOString(),
  };
  getDb()
    .prepare("INSERT INTO journal_sessions (id, campaign_id, date_key, data) VALUES (?, ?, ?, ?)")
    .run(session.id, session.campaignId, session.dateKey, JSON.stringify(session));
  return session;
}

/**
 * Auto-resolution's entire logic: one session per calendar day. Reuses the
 * most-recently-created NON-archived session whose `dateKey` matches the
 * one given, creating a new one when none matches — including when today's
 * own session exists but is archived (an archived session is closed; it
 * never receives new auto-resolved entries regardless of how many entries
 * it already has). This function itself is timezone-agnostic — it just
 * compares `dateKey` strings — the cross-device guarantee lives entirely in
 * the caller always passing the *same* canonical value (see
 * `entries/route.ts`, which fixes it to a single UTC day rather than
 * trusting each request's own reported IANA zone) rather than in any logic
 * here. This is the *implicit* way a new session starts (nothing existed
 * for today, or today's own session was archived); `createJournalSession`
 * below is the *explicit* one (a DM manually starting a new one even though
 * an active session for today already exists).
 */
export function resolveOrCreateSessionForDate(campaignId: string, dateKey: string): JournalSession {
  const rows = getDb().prepare("SELECT data FROM journal_sessions WHERE campaign_id = ?").all(campaignId) as Array<{
    data: string;
  }>;
  const activeToday = rows.map(rowToJournalSession).filter((s) => !s.archived && s.dateKey === dateKey);
  if (activeToday.length > 0) {
    return activeToday.sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  }
  return insertJournalSession(campaignId, dateKey);
}

/** DM-only manual "start a new session" (enforced by the route, not here) — always inserts a fresh row, unlike `resolveOrCreateSessionForDate`, which never reuses anything even if an active session already exists. This is what lets a DM split a session within the same day on purpose. */
export function createJournalSession(campaignId: string, dateKey: string): JournalSession {
  return insertJournalSession(campaignId, dateKey);
}

/** DM-only rename/archive/unarchive (enforced by the route, not here) — same spread-update convention as `updateCampaign`/`updateCreature`. */
export function updateJournalSession(
  id: string,
  updates: Partial<Pick<JournalSession, "title" | "archived">>
): JournalSession | null {
  const existing = getJournalSession(id);
  if (!existing) return null;
  const updated: JournalSession = { ...existing, ...updates };
  getDb().prepare("UPDATE journal_sessions SET data = ? WHERE id = ?").run(JSON.stringify(updated), id);
  return updated;
}

/** DM-only cascade delete (enforced by the route, not here) — mirrors `deleteCampaign`'s cascade: a session's entries have nowhere else to belong once the session itself is gone. */
export function removeJournalSession(id: string): void {
  const db = getDb();
  const transaction = db.transaction(() => {
    db.prepare("DELETE FROM journal_entries WHERE session_id = ?").run(id);
    db.prepare("DELETE FROM journal_sessions WHERE id = ?").run(id);
  });
  transaction();
}

/** Chronological (oldest first, like a log) — sorted in JS since `createdAt` lives in the JSON blob, not a real column, same "load then sort" approach used elsewhere in this file for anything not covered by a real column. */
export function listJournalEntries(sessionId: string): JournalEntry[] {
  const rows = getDb().prepare("SELECT data FROM journal_entries WHERE session_id = ?").all(sessionId) as Array<{
    data: string;
  }>;
  return rows.map(rowToJournalEntry).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Every session for a campaign, unfiltered — unlike `listJournalSessions`, includes archived sessions and isn't role-scoped. Used only by the full-campaign export: a DM backup needs everything, not the UI's "hide archived / audience-filtered" view. */
export function listAllJournalSessions(campaignId: string): JournalSession[] {
  const rows = getDb().prepare("SELECT data FROM journal_sessions WHERE campaign_id = ?").all(campaignId) as Array<{
    data: string;
  }>;
  return rows.map(rowToJournalSession).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** Every entry across every session of a campaign, unfiltered by audience — same "DM backup needs everything" rationale as `listAllJournalSessions`. */
export function listAllJournalEntries(campaignId: string): JournalEntry[] {
  const rows = getDb().prepare("SELECT data FROM journal_entries WHERE campaign_id = ?").all(campaignId) as Array<{
    data: string;
  }>;
  return rows.map(rowToJournalEntry).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function getJournalEntry(id: string): JournalEntry | null {
  const row = getDb().prepare("SELECT data FROM journal_entries WHERE id = ?").get(id) as { data: string } | undefined;
  return row ? rowToJournalEntry(row) : null;
}

/**
 * `sessionId` omitted → auto-resolves the campaign's current session via
 * `resolveOrCreateSessionForDate` (Quick Note's path). `sessionId` given →
 * attaches to that exact session instead (the full Journal modal's "add to
 * the session I'm currently viewing" path). Both paths go through this one
 * function so there's a single place that stamps `createdAt`/`updatedAt` —
 * `audience`/`authorRole` are the caller's responsibility (the API route
 * derives them from the request's own session role, never trusting a
 * client-sent value for a player — see `entries/route.ts`).
 */
export function createJournalEntry(input: {
  campaignId: string;
  sessionId?: string;
  dateKeyForAutoSession: string;
  text: string;
  audience: JournalEntryAudience;
  authorRole: UserRole;
}): JournalEntry {
  const db = getDb();
  const session = input.sessionId
    ? getJournalSession(input.sessionId)
    : resolveOrCreateSessionForDate(input.campaignId, input.dateKeyForAutoSession);
  if (!session) throw new Error(`Journal session not found: ${input.sessionId}`);

  const now = new Date().toISOString();
  const entry: JournalEntry = {
    id: `journal-entry-${Date.now()}`,
    campaignId: input.campaignId,
    sessionId: session.id,
    text: input.text,
    audience: input.audience,
    authorRole: input.authorRole,
    createdAt: now,
    updatedAt: now,
    updatedByRole: input.authorRole,
  };
  db.prepare("INSERT INTO journal_entries (id, campaign_id, session_id, data) VALUES (?, ?, ?, ?)").run(
    entry.id,
    entry.campaignId,
    entry.sessionId,
    JSON.stringify(entry)
  );
  return entry;
}

export type UpdateJournalEntryResult =
  | { status: "not_found" }
  | { status: "conflict"; entry: JournalEntry }
  | { status: "ok"; entry: JournalEntry };

/**
 * Only `text`/`expectedUpdatedAt` are ever accepted from a client (see
 * `journalEntryUpdateSchema`) — `updatedAt` is stamped by this function
 * itself, `updatedByRole` comes from the caller's own verified session role,
 * never trusted from the request body in any other sense.
 *
 * `expectedUpdatedAt` omitted → unconditional overwrite, same behavior as
 * before conflict detection existed. Given → compare-and-swap: if the
 * entry's current `updatedAt` no longer matches, someone else saved in
 * between and this write is rejected with `"conflict"` (carrying the fresh
 * entry, so the caller doesn't need a second round-trip to see what
 * changed) instead of silently clobbering it. better-sqlite3 is
 * synchronous, so the read-then-write below is already atomic within this
 * single call — no transaction needed.
 */
export function updateJournalEntryText(
  id: string,
  text: string,
  updatedByRole: UserRole,
  expectedUpdatedAt?: string
): UpdateJournalEntryResult {
  const existing = getJournalEntry(id);
  if (!existing) return { status: "not_found" };
  if (expectedUpdatedAt !== undefined && existing.updatedAt !== expectedUpdatedAt) {
    return { status: "conflict", entry: existing };
  }
  const updated: JournalEntry = { ...existing, text, updatedAt: new Date().toISOString(), updatedByRole };
  getDb().prepare("UPDATE journal_entries SET data = ? WHERE id = ?").run(JSON.stringify(updated), id);
  return { status: "ok", entry: updated };
}

export function removeJournalEntry(id: string): void {
  getDb().prepare("DELETE FROM journal_entries WHERE id = ?").run(id);
}

/** Nothing kept this list bounded before this feature existed for anyone to configure — a fixed cap on a per-entity conversation that nobody asked to keep forever, same spirit as the response cache's own size cap. Doubled from the original 20 once the assistant grew into a general-purpose "ask anything D&D" tool (state/rules questions, not just turn plans) — a wider range of question types means a DM is more likely to want to scroll back further before it gets pruned. */
const ASSISTANT_MESSAGE_HISTORY_LIMIT = 40;

function rowToAssistantMessage(row: { data: string }): AssistantChatMessage {
  return JSON.parse(row.data) as AssistantChatMessage;
}

/** Chronological, oldest first — this *is* the chat feed's own display order (the panel just appends each new turn to what this returns), not a browsable "history list" anymore. */
export function listAssistantMessages(entityId: string): AssistantChatMessage[] {
  const rows = getDb().prepare("SELECT data FROM assistant_messages WHERE entity_id = ?").all(entityId) as Array<{
    data: string;
  }>;
  return rows.map(rowToAssistantMessage).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Records one turn of the conversation (either kind — see
 * `AssistantChatMessage`), then prunes the oldest entries for that same
 * entity past `ASSISTANT_MESSAGE_HISTORY_LIMIT` — same "load then sort in
 * JS" approach `listJournalEntries` already uses, since `createdAt` lives
 * inside the JSON blob, not a real column to `ORDER BY`. Always stamps a
 * fresh `id`/`createdAt`, even when the caller's content came from the
 * response cache rather than a fresh model call — the conversation record
 * is a separate concern from the (cached) cost of computing it, so asking
 * the same question twice must still show up as two turns in the chat.
 */
export function createAssistantMessage(
  input:
    | {
        campaignId: string;
        entityId: string;
        entityKind: AssistantQueryEntityKind;
        entityName: string;
        query: string;
        kind: "plan";
        responseMode: "overview" | "focused";
        plan: AiTacticalResponse;
        durationMs?: number;
        reasoningEffort?: AiReasoningEffort;
      }
    | {
        campaignId: string;
        entityId: string;
        entityKind: AssistantQueryEntityKind;
        entityName: string;
        query: string;
        kind: "reply";
        reply: AiReply["reply"];
        durationMs?: number;
      }
): AssistantChatMessage {
  const db = getDb();
  const entry = {
    id: `assistant-message-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    ...input,
  } as AssistantChatMessage;
  const transaction = db.transaction(() => {
    db.prepare("INSERT INTO assistant_messages (id, campaign_id, entity_id, data) VALUES (?, ?, ?, ?)").run(
      entry.id,
      entry.campaignId,
      entry.entityId,
      JSON.stringify(entry)
    );
    const rows = db.prepare("SELECT id, data FROM assistant_messages WHERE entity_id = ?").all(entry.entityId) as Array<{
      id: string;
      data: string;
    }>;
    const sorted = rows
      .map((r) => ({ id: r.id, createdAt: rowToAssistantMessage(r).createdAt }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const excess = sorted.length - ASSISTANT_MESSAGE_HISTORY_LIMIT;
    if (excess > 0) {
      const del = db.prepare("DELETE FROM assistant_messages WHERE id = ?");
      for (const stale of sorted.slice(0, excess)) del.run(stale.id);
    }
  });
  transaction();
  return entry;
}

/** Clears an entity's entire conversation — the AI assistant panel's "clear history" action. Irreversible; the frontend gates it behind a confirm(). */
export function deleteAssistantMessages(entityId: string): void {
  getDb().prepare("DELETE FROM assistant_messages WHERE entity_id = ?").run(entityId);
}
