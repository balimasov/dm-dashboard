import { Encounter, EncounterAllySetup, EncounterEnemySetup } from "@/lib/types";

/**
 * A combatant added to the campaign after an encounter was saved has no entry
 * in that encounter yet — these are what it falls back to. Allies (characters,
 * NPCs, companions) are counted by default; enemies are not, because picking
 * who is in the fight is the whole point of building one.
 */
export function defaultAllySetup(): EncounterAllySetup {
  return { included: true };
}

export function defaultEnemySetup(): EncounterEnemySetup {
  return { included: false, count: 1, hpPercent: 100, acDelta: 0, damageMultiplier: 1 };
}

export function allySetupFor(encounter: Encounter, id: string): EncounterAllySetup {
  return { ...defaultAllySetup(), ...encounter.allies[id] };
}

export function enemySetupFor(encounter: Encounter, id: string): EncounterEnemySetup {
  return { ...defaultEnemySetup(), ...encounter.enemies[id] };
}

/** A fresh, empty encounter for a campaign (not yet persisted — see `createEncounter` in `db.ts`). */
export function blankEncounter(campaignId: string, name = "New encounter"): Omit<Encounter, "id" | "createdAt" | "updatedAt"> {
  return { campaignId, name, targetRounds: 4, resourceMode: "current", targetDifficulty: "high", budgetMultiplier: 100, allies: {}, enemies: {} };
}
