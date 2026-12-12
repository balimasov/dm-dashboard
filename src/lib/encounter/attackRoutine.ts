import { AttackRoutineOverride, EncounterAdvantage } from "@/lib/types";
import { diceAverage } from "./dice";

/**
 * "`attacks` attacks per turn, each rolling `attackBonus` to hit for
 * `diceCount`d`dieSides` + `modifier`" — the one shape both a character's
 * weapon/cantrip and a creature's Multiattack are reduced to, so the
 * breakdown widget and every damage estimate speak the same language.
 */
export interface AttackRoutine {
  attacks: number;
  attackBonus: number;
  diceCount: number;
  dieSides: number;
  modifier: number;
  advantage: EncounterAdvantage;
}

export interface HitBreakdown {
  /** Chance that one attack hits (a natural 20 always hits, a natural 1 always misses). */
  hitChance: number;
  /** Chance that one attack is a critical hit. */
  critChance: number;
  /** Damage if every attack hit, crits ignored. */
  damageIfAllHit: number;
  /** Expected damage per round from this routine, hits and crits included. */
  expectedDamage: number;
}

/** Hit chance and expected damage of `routine` against `armorClass`. */
export function routineBreakdown(routine: AttackRoutine, armorClass: number): HitBreakdown {
  const base = Math.min(0.95, Math.max(0.05, (21 + routine.attackBonus - armorClass) / 20));
  let hitChance = base;
  let critChance = 0.05;
  if (routine.advantage === "advantage") {
    hitChance = 1 - (1 - base) ** 2;
    critChance = 1 - 0.95 ** 2;
  } else if (routine.advantage === "disadvantage") {
    hitChance = base ** 2;
    critChance = 0.05 ** 2;
  }
  const dice = diceAverage(routine.diceCount, routine.dieSides);
  const perHit = dice + routine.modifier;
  return {
    hitChance,
    critChance,
    damageIfAllHit: routine.attacks * perHit,
    // A crit repeats the dice (not the flat modifier) once; crits are already part of `hitChance`.
    expectedDamage: routine.attacks * (hitChance * perHit + critChance * dice),
  };
}

export function routineDamage(routine: AttackRoutine, armorClass: number): number {
  return routineBreakdown(routine, armorClass).expectedDamage;
}

/** Average damage of one hit of `routine`. */
export function damagePerHit(routine: AttackRoutine): number {
  return diceAverage(routine.diceCount, routine.dieSides) + routine.modifier;
}

/** Lays a DM's manual correction over the derived routine — absent override fields keep the derived value. */
export function applyRoutineOverride(routine: AttackRoutine, override: AttackRoutineOverride | undefined): AttackRoutine {
  if (!override) return routine;
  return {
    attacks: override.attacks ?? routine.attacks,
    attackBonus: override.attackBonus ?? routine.attackBonus,
    diceCount: override.diceCount ?? routine.diceCount,
    dieSides: override.dieSides ?? routine.dieSides,
    modifier: override.modifier ?? routine.modifier,
    advantage: override.advantage ?? routine.advantage,
  };
}
