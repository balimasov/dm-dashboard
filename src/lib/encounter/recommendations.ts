import { Creature, Encounter } from "@/lib/types";
import { CalculateInput, EncounterCalculation, calculateEncounter } from "./calculate";
import { enemySetupFor } from "./encounterDefaults";

export type RecommendationKind = "hp" | "focus" | "economy" | "immunity";

export interface Recommendation {
  id: RecommendationKind;
  title: string;
  why: string;
  /** Present for a recommendation that can change the encounter; absent for informational ones. */
  apply?: (encounter: Encounter) => Encounter;
  /** The calculation as it would be after applying — the "what changes" preview. */
  preview?: EncounterCalculation;
}

function withEnemies(encounter: Encounter, change: (id: string, setup: ReturnType<typeof enemySetupFor>) => ReturnType<typeof enemySetupFor> | null): Encounter {
  const enemies = { ...encounter.enemies };
  for (const id of Object.keys(enemies)) {
    const next = change(id, enemySetupFor(encounter, id));
    if (next) enemies[id] = next;
  }
  return { ...encounter, enemies };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function percent(factor: number): number {
  return Math.abs(Math.round((factor - 1) * 100));
}

/**
 * Practical balancing suggestions for the current setup. Nothing here is
 * applied automatically: each recommendation carries an `apply` function that
 * returns a changed copy of the encounter and a `preview` of the figures after
 * that change, so the DM sees what moves before choosing.
 */
export function recommend(input: CalculateInput, calc: EncounterCalculation): Recommendation[] {
  const { encounter, creatures } = input;
  const out: Recommendation[] = [];
  const withPreview = (rec: Omit<Recommendation, "preview">): Recommendation =>
    rec.apply ? { ...rec, preview: calculateEncounter({ ...input, encounter: rec.apply(encounter) }) } : rec;

  const rounds = Math.min(10, Math.max(1, Math.round(encounter.targetRounds)));
  const { duration, enemy } = calc;

  // 1. The fight would not last as long as the DM wants.
  if (enemy.hp > 0 && Math.abs(duration.estimatedRounds - rounds) > 0.5) {
    const factor = clamp(duration.targetHp / enemy.hp, 0.5, 1.8);
    out.push(
      withPreview({
        id: "hp",
        title: `${factor < 1 ? "Reduce" : "Increase"} enemy HP by ${percent(factor)}%`,
        why: `The fight lasts about ${duration.estimatedRounds.toFixed(1)} rounds, you want ${rounds}. Enemies would need about ${Math.round(duration.targetHp)} HP.`,
        apply: (e) => withEnemies(e, (id, setup) => (setup.included ? { ...setup, hpPercent: Math.round(setup.hpPercent * factor) } : null)),
      })
    );
  }

  // 2. Focus fire can drop someone in a round.
  if (calc.alliesAtRisk.length > 0) {
    const top = [...calc.enemies].filter((e) => e.included).sort((a, b) => b.perRound - a.perRound)[0];
    if (top) {
      out.push(
        withPreview({
          id: "focus",
          title: `Lower ${top.name} damage by 20%`,
          why: `Three attackers can deal about ${Math.round(calc.enemyTiles.focused)} to one target: ${calc.alliesAtRisk.map((a) => `${a.name} (${a.hp} HP)`).join(", ")} can drop in one round.`,
          apply: (e) => withEnemies(e, (id, setup) => (id === top.id ? { ...setup, damageMultiplier: Math.round(setup.damageMultiplier * 80) / 100 } : null)),
        })
      );
    }
  }

  // 3. The enemies get fewer turns than the party.
  if (enemy.creatures > 0 && enemy.turns < calc.party.turns) {
    const filler = calc.enemies.filter((e) => !e.included && e.xpEach > 0).sort((a, b) => a.xpEach - b.xpEach)[0];
    if (filler) {
      const count = 3;
      out.push(
        withPreview({
          id: "economy",
          title: `Add ${count} ${filler.name}`,
          why: `The enemies get ${enemy.turns} turn${enemy.turns === 1 ? "" : "s"} per round against the party's ${calc.party.turns}. Cheap extra bodies even that out.`,
          apply: (e) => {
            const setup = enemySetupFor(e, filler.id);
            return { ...e, enemies: { ...e.enemies, [filler.id]: { ...setup, included: true, count: setup.included ? setup.count + count : count } } };
          },
        })
      );
    }
  }

  // 4. A resistance the party will run into (informational — the figures are not adjusted for it).
  const partyTypes = new Set(calc.party.damageTypes);
  const byId = new Map<string, Creature>(creatures.map((c) => [c.id, c]));
  for (const row of calc.enemies.filter((e) => e.included)) {
    const immunities = byId.get(row.id)?.damageImmunities?.toLowerCase() ?? "";
    const hit = [...partyTypes].filter((type) => immunities.includes(type));
    if (hit.length > 0) {
      out.push({
        id: "immunity",
        title: `${row.name} is immune to ${hit.join(", ")}`,
        why: `The party deals ${hit.join(", ")} damage, so its real damage against this enemy is lower than shown. The figures are not adjusted for immunities.`,
      });
      break;
    }
  }

  return out;
}
