import { savingThrowBonus } from "@/lib/characterMath";
import { AbilityScores, Character, Creature, Encounter, EncounterResourceMode } from "@/lib/types";
import { characterDamage, resourcePercent } from "./characterDamage";
import { creatureDamage, creatureSaveBonus } from "./creatureDamage";
import { CombatantDamage, DamageContext, FORECAST_ROUNDS, NEUTRAL_CONTEXT } from "./damageContext";
import { allySetupFor, enemySetupFor } from "./encounterDefaults";
import { OfficialRating, XP_BY_CR, XpBudget, normalizeCr, partyXpBudget, ratingFor } from "./xpBudget";

export type AllyKind = "character" | "npc" | "companion";

interface RowBase extends CombatantDamage {
  id: string;
  name: string;
  avatarUrl?: string;
  included: boolean;
  ac: number;
  /** Any manual correction (attack routine or damage figures) is in effect. */
  overridden: boolean;
}

export interface AllyRow extends RowBase {
  kind: AllyKind;
  /** e.g. "Elf Paladin 5" or the creature type. */
  subtitle: string;
  /** The stat block, for an NPC or companion — so the damage table can show the same hint for each of its actions as its card does. */
  creature?: Creature;
  /** The sheet itself, for a player character — so the damage table can show the app's own hint for each weapon, spell and feature in it. */
  character?: Character;
  level?: number;
  hp: number;
  maxHp: number;
  /** Share of tracked limited resources still available, 0–100. */
  resourcePercent: number;
  /** XP of an NPC/companion (stat block XP, else its CR's table XP); undefined for a player character. */
  xp?: number;
  /** Challenge rating of an NPC/companion (undefined for a player character or when the stat block has none). */
  cr?: string;
}

export interface EnemyRow extends RowBase {
  /** The stat block, so the damage table can show the same hint for each action as its card does. */
  creature: Creature;
  count: number;
  /** Effective challenge rating after the DM's override (undefined when the creature has none). */
  cr?: string;
  crChanged: boolean;
  xpEach: number;
  /** Where `xpEach` came from: the DM's override for this fight, the new CR's table row, the stat block's own XP, or nowhere (no XP and no CR known). */
  xpSource: "override" | "cr" | "statblock" | "none";
  /** The stat block itself carries no XP (enemies are expected to — the figure then falls back to the CR table). */
  xpMissing: boolean;
  /** A change big enough to matter to the creature's real strength (HP ±25%, AC ±2, damage ±25%, or a custom attack). */
  statsModified: boolean;
  /** HP of one creature after the percentage tweak. */
  hpEach: number;
  baseAc: number;
  legendary: boolean;
  /** Any change inside this encounter (HP %, AC, damage ×, CR, attack). */
  modified: boolean;
}

export interface RoundForecast {
  round: number;
  partyDamage: number;
  cumulative: number;
  enemyHpLeft: number;
  /** What the enemies deal this round — their damage scaled by the share of enemy HP still standing at its start. */
  enemyDamage: number;
  /** The counted party's HP pool after this round (the pool follows the Fully rested / Current choice). */
  partyHpLeft: number;
}

export interface SideTiles {
  opening: number;
  focused: number;
  area: { damage: number; name: string } | null;
  strongest: { damage: number; name: string };
}

export interface EncounterCalculation {
  allies: AllyRow[];
  enemies: EnemyRow[];
  official: {
    xp: number;
    budget: XpBudget;
    difficulty: OfficialRating;
    /** What the rating would be counting player characters only (equals `difficulty` unless allies are counted). */
    charactersOnly: OfficialRating;
    /** The budget the rating uses — `characterBudget` plus the allies' share when `Encounter.countAllies` is on. */
    characterBudget: XpBudget;
    /** Counted NPCs/companions with the share of a player character each is worth (empty unless allies are counted). */
    allyShares: Array<{ id: string; name: string; share: number }>;
    /** Levels of the counted player characters the budget was built from. */
    levels: number[];
  };
  party: SideTotals & { hp: number; maxHp: number; pool: number; turns: number; damageTypes: string[]; averageAc: number };
  enemy: SideTotals & { creatures: number; hp: number; turns: number; averageAc: number };
  duration: {
    estimatedRounds: number;
    targetHp: number;
    hpDifference: number;
    percentOfTarget: number;
    /** From round 1 through the round the enemies run out of HP (or a fixed cap when they never do); empty without enemies. */
    forecast: RoundForecast[];
    /** The round the last enemy falls, or null when it does not within the forecast. */
    endRound: number | null;
    /** The party's HP pool when the forecast starts. */
    partyHpStart: number;
  };
  partyTiles: SideTiles;
  enemyTiles: SideTiles;
}

interface SideTotals {
  standard: number;
  perRound: number;
  opening: number;
  openingFull: number;
  /** Damage per round of the whole side with the current resources. */
  schedule: number[];
}

export interface CalculateInput {
  encounter: Encounter;
  characters: Character[];
  creatures: Creature[];
}

function average(values: number[], weights?: number[]): number {
  const total = weights ? weights.reduce((a, b) => a + b, 0) : values.length;
  if (total === 0) return 0;
  return values.reduce((sum, v, i) => sum + v * (weights ? weights[i] : 1), 0) / total;
}

function contextFor(armorClasses: number[], weights: number[], saves: Array<(a: keyof AbilityScores) => number>): DamageContext {
  const size = weights.reduce((a, b) => a + b, 0);
  if (size === 0) return NEUTRAL_CONTEXT;
  return {
    armorClass: average(armorClasses, weights),
    saveBonus: (ability) => average(saves.map((s) => s(ability)), weights),
    areaTargets: Math.min(3, size),
  };
}

function sumSchedules(schedules: number[][]): number[] {
  return Array.from({ length: FORECAST_ROUNDS }, (_, r) => schedules.reduce((total, s) => total + (s[r] ?? 0), 0));
}

function topSum(values: number[], n: number): number {
  return [...values].sort((a, b) => b - a).slice(0, n).reduce((a, b) => a + b, 0);
}

function clampRounds(rounds: number): number {
  return Math.min(FORECAST_ROUNDS, Math.max(1, Math.round(rounds)));
}

/** Rounds until `hp` is gone, fractional, following the per-round schedule and then repeating its last value. */
export function estimateRounds(hp: number, schedule: number[]): number {
  if (hp <= 0) return 0;
  let cumulative = 0;
  for (let r = 0; r < schedule.length; r++) {
    const damage = schedule[r];
    if (cumulative + damage >= hp) return r + (damage > 0 ? (hp - cumulative) / damage : 0);
    cumulative += damage;
  }
  const steady = Math.max(1, schedule[schedule.length - 1] ?? 1);
  return schedule.length + (hp - cumulative) / steady;
}

/** XP of an NPC or companion: its stat block's XP, else its CR's table XP, else 0. */
function allyXp(creature: Creature): number {
  if (typeof creature.experiencePoints === "number") return creature.experiencePoints;
  const cr = normalizeCr(creature.challengeRating);
  return cr ? XP_BY_CR[cr] : 0;
}

/**
 * XP of one creature: the DM's per-fight XP wins; a re-rated CR uses that
 * CR's table XP (not the original stat block's); otherwise the stat block's
 * own XP is used when it states one — an explicit 0 stays 0 — and only then
 * the table row of its CR (CR 0 → 10).
 */
function enemyXp(creature: Creature, crOverride: string | undefined, xpOverride: number | undefined): { cr?: string; xp: number; source: EnemyRow["xpSource"] } {
  const baseCr = normalizeCr(creature.challengeRating);
  const cr = crOverride ?? baseCr;
  if (xpOverride !== undefined) return { cr, xp: xpOverride, source: "override" };
  if (crOverride !== undefined && crOverride !== baseCr && crOverride in XP_BY_CR) return { cr, xp: XP_BY_CR[crOverride], source: "cr" };
  if (typeof creature.experiencePoints === "number") return { cr, xp: creature.experiencePoints, source: "statblock" };
  if (cr && cr in XP_BY_CR) return { cr, xp: XP_BY_CR[cr], source: "cr" };
  return { cr, xp: 0, source: "none" };
}

/**
 * The whole calculator, as one pure function: given a saved encounter's setup
 * and the campaign's live characters and creatures, returns every figure the
 * panel shows. Hidden characters/creatures are never offered, NPCs and
 * companions count on the party side, enemies on the other.
 */
export function calculateEncounter({ encounter, characters, creatures }: CalculateInput): EncounterCalculation {
  const mode: EncounterResourceMode = encounter.resourceMode;
  const rounds = clampRounds(encounter.targetRounds);

  const visibleCharacters = characters.filter((c) => !c.hidden);
  const visibleCreatures = creatures.filter((c) => !c.hidden);
  const allyCreatures = visibleCreatures.filter((c) => c.category === "npc" || c.category === "companion");
  const enemyCreatures = visibleCreatures.filter((c) => c.category === "enemy");

  // Contexts: each side swings at the average of the *counted* other side.
  const countedEnemies = enemyCreatures
    .map((creature) => ({ creature, setup: enemySetupFor(encounter, creature.id) }))
    .filter((e) => e.setup.included);
  const countedCharacters = visibleCharacters.filter((c) => allySetupFor(encounter, c.id).included);
  const countedAllyCreatures = allyCreatures.filter((c) => allySetupFor(encounter, c.id).included);

  const enemyContext = contextFor(
    countedEnemies.map((e) => e.creature.ac + e.setup.acDelta),
    countedEnemies.map((e) => e.setup.count),
    countedEnemies.map((e) => (ability) => creatureSaveBonus(e.creature, ability))
  );
  const allyContext = contextFor(
    [...countedCharacters.map((c) => c.combat.ac), ...countedAllyCreatures.map((c) => c.ac)],
    [...countedCharacters.map(() => 1), ...countedAllyCreatures.map(() => 1)],
    [...countedCharacters.map((c) => (ability: keyof AbilityScores) => savingThrowBonus(c, ability)), ...countedAllyCreatures.map((c) => (ability: keyof AbilityScores) => creatureSaveBonus(c, ability))]
  );

  const allies: AllyRow[] = [
    ...visibleCharacters.map((c): AllyRow => {
      const setup = allySetupFor(encounter, c.id);
      const damage = characterDamage(c, enemyContext, mode, rounds, setup);
      return {
        ...damage,
        id: c.id,
        kind: "character",
        character: c,
        name: c.name,
        subtitle: `${c.race} ${c.className} ${c.level}`.trim(),
        avatarUrl: c.avatarUrl,
        level: c.level,
        included: setup.included,
        hp: c.combat.hp,
        maxHp: c.combat.maxHp,
        ac: c.combat.ac,
        resourcePercent: resourcePercent(c),
        overridden: Boolean(setup.attack || setup.sustainedDamage !== undefined || setup.openingDamage !== undefined),
      };
    }),
    ...allyCreatures.map((c): AllyRow => {
      const setup = allySetupFor(encounter, c.id);
      const damage = creatureDamage(c, enemyContext, { attack: setup.attack, sustainedDamage: setup.sustainedDamage, openingDamage: setup.openingDamage });
      return {
        ...damage,
        id: c.id,
        kind: c.category === "npc" ? "npc" : "companion",
        creature: c,
        name: c.name,
        subtitle: [c.size, c.creatureType].filter(Boolean).join(" ") || c.templateName,
        avatarUrl: c.avatarUrl,
        included: setup.included,
        hp: c.hp,
        maxHp: c.maxHp,
        ac: c.ac,
        resourcePercent: 100,
        xp: allyXp(c),
        cr: normalizeCr(c.challengeRating),
        overridden: Boolean(setup.attack || setup.sustainedDamage !== undefined || setup.openingDamage !== undefined),
      };
    }),
  ];

  const enemies: EnemyRow[] = enemyCreatures.map((creature): EnemyRow => {
    const setup = enemySetupFor(encounter, creature.id);
    const damage = creatureDamage(creature, allyContext, { attack: setup.attack, damageMultiplier: setup.damageMultiplier });
    const { cr, xp, source } = enemyXp(creature, setup.crOverride, setup.xpOverride);
    const baseCr = normalizeCr(creature.challengeRating);
    return {
      ...damage,
      id: creature.id,
      creature,
      name: creature.name,
      avatarUrl: creature.avatarUrl,
      included: setup.included,
      count: setup.count,
      cr,
      crChanged: setup.crOverride !== undefined && setup.crOverride !== baseCr,
      xpEach: xp,
      xpSource: source,
      xpMissing: typeof creature.experiencePoints !== "number",
      statsModified: Math.abs(setup.hpPercent - 100) >= 25 || Math.abs(setup.acDelta) >= 2 || Math.abs(setup.damageMultiplier - 1) >= 0.25 || Boolean(setup.attack),
      hpEach: Math.max(1, Math.round((creature.maxHp * setup.hpPercent) / 100)),
      ac: creature.ac + setup.acDelta,
      baseAc: creature.ac,
      legendary: creature.traits.some((t) => t.group === "legendary"),
      overridden: Boolean(setup.attack),
      modified: setup.hpPercent !== 100 || setup.acDelta !== 0 || setup.damageMultiplier !== 1 || setup.crOverride !== undefined || setup.xpOverride !== undefined || Boolean(setup.attack),
    };
  });

  const inAllies = allies.filter((a) => a.included);
  const inEnemies = enemies.filter((e) => e.included);

  // ---- Official difficulty
  const levels = inAllies.filter((a) => a.kind === "character" && a.level !== undefined).map((a) => a.level as number);
  const characterBudget = partyXpBudget(levels);
  const xp = inEnemies.reduce((total, e) => total + e.xpEach * e.count, 0);
  const enemyBodies = inEnemies.reduce((t, e) => t + e.count, 0);

  // House rule (off by default): an NPC/companion adds a fraction of a player character to the budget — its XP over
  // the XP of a monster whose CR equals the party's average level, at most one whole character.
  const averageLevel = levels.length > 0 ? Math.round(levels.reduce((a, b) => a + b, 0) / levels.length) : 0;
  const onLevelXp = XP_BY_CR[String(Math.min(20, Math.max(1, averageLevel)))] ?? 0;
  const allyShares = encounter.countAllies && levels.length > 0
    ? inAllies.filter((a) => a.kind !== "character").map((a) => ({ id: a.id, name: a.name, share: onLevelXp > 0 ? Math.min(1, (a.xp ?? 0) / onLevelXp) : 0 }))
    : [];
  const shareTotal = allyShares.reduce((t, a) => t + a.share, 0);
  const perCharacter = levels.length > 0 ? 1 / levels.length : 0;
  const scale = 1 + shareTotal * perCharacter;
  const budget: XpBudget = shareTotal > 0
    ? { low: Math.round(characterBudget.low * scale), moderate: Math.round(characterBudget.moderate * scale), high: Math.round(characterBudget.high * scale) }
    : characterBudget;

  // ---- Side totals
  const partySchedule = sumSchedules(inAllies.map((a) => a.schedule));
  const enemySchedule = sumSchedules(inEnemies.map((e) => e.schedule.map((d) => d * e.count)));
  const sideOf = (rows: CombatantDamage[], weights: number[], schedule: number[]): SideTotals => ({
    standard: rows.reduce((t, r, i) => t + r.standard * weights[i], 0),
    perRound: rows.reduce((t, r, i) => t + r.perRound * weights[i], 0),
    opening: schedule[0] ?? 0,
    openingFull: rows.reduce((t, r, i) => t + r.openingFull * weights[i], 0),
    schedule,
  });
  const partyTotals = sideOf(inAllies, inAllies.map(() => 1), partySchedule);
  const enemyTotals = sideOf(inEnemies, inEnemies.map((e) => e.count), enemySchedule);

  const hp = inAllies.reduce((t, a) => t + a.hp, 0);
  const maxHp = inAllies.reduce((t, a) => t + a.maxHp, 0);
  const enemyHp = inEnemies.reduce((t, e) => t + e.hpEach * e.count, 0);
  const enemyCount = inEnemies.reduce((t, e) => t + e.count, 0);

  // ---- Duration
  const targetHp = partySchedule.slice(0, rounds).reduce((a, b) => a + b, 0);
  const estimatedRounds = estimateRounds(enemyHp, partySchedule);
  // Race: the party grinds down the enemy HP pool while the enemies — weaker as their HP falls — grind down the party's.
  const partyHpStart = inAllies.reduce((t, a) => t + (mode === "rested" ? a.maxHp : a.hp), 0);
  const forecast: RoundForecast[] = [];
  let cumulative = 0;
  let partyHpLeft = partyHpStart;
  for (let r = 0; r < FORECAST_ROUNDS && enemyHp > 0; r++) {
    const partyDamage = partySchedule[r] ?? partySchedule[partySchedule.length - 1] ?? 0;
    const enemyHpBefore = Math.max(0, enemyHp - cumulative);
    cumulative += partyDamage;
    const enemyDamage = (enemySchedule[r] ?? enemySchedule[enemySchedule.length - 1] ?? 0) * (enemyHpBefore / enemyHp);
    partyHpLeft = Math.max(0, partyHpLeft - enemyDamage);
    const enemyHpLeft = Math.max(0, enemyHp - cumulative);
    forecast.push({ round: r + 1, partyDamage, cumulative, enemyHpLeft, enemyDamage, partyHpLeft });
    if (enemyHpLeft === 0) break;
  }
  const endRound = forecast.length > 0 && forecast[forecast.length - 1].enemyHpLeft === 0 ? forecast.length : null;

  // ---- Focus fire and tiles
  const enemyInstances = inEnemies.flatMap((e) => Array.from({ length: e.count }, () => e.perRound));
  const enemyFocus = topSum(enemyInstances, 3);
  const partyFocus = topSum(inAllies.map((a) => a.perRound), 3);
  const poolOf = (a: AllyRow) => (mode === "rested" ? a.maxHp : a.hp);

  const bestArea = (rows: CombatantDamage[]) => rows.map((r) => r.area).filter((x): x is { damage: number; name: string } => x !== null).sort((a, b) => b.damage - a.damage)[0] ?? null;
  const bestHit = (rows: CombatantDamage[], names: string[]) => {
    const best = rows.map((r, i) => ({ damage: r.maxHit, name: names[i] })).sort((a, b) => b.damage - a.damage)[0];
    return best ?? { damage: 0, name: "—" };
  };

  const legendaryTurns = inEnemies.filter((e) => e.legendary).reduce((t, e) => t + 3 * e.count, 0);

  return {
    allies,
    enemies,
    official: { xp, budget, difficulty: ratingFor(xp, budget, levels.length, enemyBodies), charactersOnly: ratingFor(xp, characterBudget, levels.length, enemyBodies), characterBudget, allyShares, levels },
    party: { ...partyTotals, hp, maxHp, pool: inAllies.reduce((t, a) => t + poolOf(a), 0), turns: inAllies.length, damageTypes: [...new Set(inAllies.flatMap((a) => a.damageTypes))], averageAc: allyContext.armorClass },
    enemy: { ...enemyTotals, creatures: enemyCount, hp: enemyHp, turns: enemyCount + legendaryTurns, averageAc: enemyContext.armorClass },
    duration: {
      estimatedRounds,
      targetHp,
      hpDifference: enemyHp - targetHp,
      percentOfTarget: targetHp > 0 ? Math.round((enemyHp / targetHp) * 100) : 0,
      forecast,
      endRound,
      partyHpStart,
    },
    partyTiles: {
      opening: partyTotals.opening,
      focused: partyFocus,
      area: bestArea(inAllies),
      strongest: bestHit(inAllies, inAllies.map((a) => a.name)),
    },
    enemyTiles: {
      opening: enemyTotals.opening,
      focused: enemyFocus,
      area: bestArea(inEnemies),
      strongest: bestHit(inEnemies, inEnemies.map((e) => e.name)),
    },
  };
}
