/**
 * XP budget per character, by character level — [Low, Moderate, High], the
 * 2024 DMG's encounter-building table. The sum over the party is compared
 * against the total XP of the enemies. Checked row by row against the
 * reference table the DM supplied (and pinned by `xpBudget.test.ts`).
 */
export const XP_BUDGET_PER_CHARACTER: Record<number, [low: number, moderate: number, high: number]> = {
  1: [50, 75, 100],
  2: [100, 150, 200],
  3: [150, 225, 400],
  4: [250, 375, 500],
  5: [500, 750, 1100],
  6: [600, 1000, 1400],
  7: [750, 1300, 1700],
  8: [1000, 1700, 2100],
  9: [1300, 2000, 2600],
  10: [1600, 2300, 3100],
  11: [1900, 2900, 4100],
  12: [2200, 3700, 4700],
  13: [2600, 4200, 5400],
  14: [2900, 4900, 6200],
  15: [3300, 5400, 7800],
  16: [3800, 6100, 9800],
  17: [4500, 7200, 11700],
  18: [5000, 8700, 14200],
  19: [5500, 10700, 17200],
  20: [6400, 13200, 22000],
};

/**
 * XP by Challenge Rating. CR "0" is 10 XP here — the fallback for a CR 0
 * creature whose stat block gives no XP; a stat block that explicitly says 0
 * keeps its 0 (see `enemyXp` in `calculate.ts`).
 */
export const XP_BY_CR: Record<string, number> = {
  "0": 10,
  "1/8": 25,
  "1/4": 50,
  "1/2": 100,
  "1": 200,
  "2": 450,
  "3": 700,
  "4": 1100,
  "5": 1800,
  "6": 2300,
  "7": 2900,
  "8": 3900,
  "9": 5000,
  "10": 5900,
  "11": 7200,
  "12": 8400,
  "13": 10000,
  "14": 11500,
  "15": 13000,
  "16": 15000,
  "17": 18000,
  "18": 20000,
  "19": 22000,
  "20": 25000,
  "21": 33000,
  "22": 41000,
  "23": 50000,
  "24": 62000,
  "25": 75000,
  "26": 90000,
  "27": 105000,
  "28": 120000,
  "29": 135000,
  "30": 155000,
};

/** The CRs a DM can pick from, in ascending order. */
export const CR_OPTIONS: string[] = Object.keys(XP_BY_CR);

const DECIMAL_CR: Record<string, string> = { "0.125": "1/8", "0.25": "1/4", "0.5": "1/2" };

/**
 * Normalizes `Creature.challengeRating` (free text: "1/4", "2", "5 (1,800 XP)",
 * "None") to a key of `XP_BY_CR`, or `undefined` when it isn't a known CR.
 */
export function normalizeCr(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const match = raw.trim().match(/^(\d+\/\d+|\d+(?:\.\d+)?)/);
  if (!match) return undefined;
  const token = DECIMAL_CR[match[1]] ?? match[1];
  return token in XP_BY_CR ? token : undefined;
}

export type EncounterDifficulty = "Low" | "Moderate" | "High" | "Above High";

/** The rating shown to the DM: a difficulty, or why there is none yet. */
export type OfficialRating = EncounterDifficulty | "No Party" | "No Encounter";

export interface XpBudget {
  low: number;
  moderate: number;
  high: number;
}

/** Sum of the per-character budgets for `levels` (levels outside 1–20 are ignored). */
export function partyXpBudget(levels: number[]): XpBudget {
  const total: XpBudget = { low: 0, moderate: 0, high: 0 };
  for (const level of levels) {
    const row = XP_BUDGET_PER_CHARACTER[Math.round(level)];
    if (!row) continue;
    total.low += row[0];
    total.moderate += row[1];
    total.high += row[2];
  }
  return total;
}

/**
 * The 2024 DMG compares total enemy XP with the three budgets: at or under
 * Low is Low, at or under Moderate is Moderate, at or under High is High.
 * "Above High" is this app's label for going past the High budget — not an
 * official category.
 */
export function difficultyFor(xp: number, budget: XpBudget): EncounterDifficulty {
  if (xp <= budget.low) return "Low";
  if (xp <= budget.moderate) return "Moderate";
  if (xp <= budget.high) return "High";
  return "Above High";
}

/**
 * The rating of a prepared encounter. No counted player characters means no
 * budget to compare against ("No Party"); no counted enemy at all is "No
 * Encounter" — but enemies whose XP happens to total 0 are still an
 * encounter, so this looks at how many enemies there are, not at the XP.
 */
export function ratingFor(xp: number, budget: XpBudget, partySize: number, enemyCount: number): OfficialRating {
  if (partySize === 0) return "No Party";
  if (enemyCount === 0) return "No Encounter";
  return difficultyFor(xp, budget);
}

export interface TargetBudget {
  /** Selected difficulty's budget × the DM's multiplier. */
  value: number;
  /** Encounter XP as a percent of `value` (0 when there is no budget). */
  utilization: number;
  remaining: number;
  exceeded: number;
}

/**
 * The DM's own goal on top of the official scale: pick Low/Moderate/High and
 * optionally stretch it ("120% of High"). Only this target moves — the
 * official rating above never does.
 */
export function targetBudget(xp: number, budget: XpBudget, difficulty: "low" | "moderate" | "high", multiplierPercent: number): TargetBudget {
  const value = Math.round((budget[difficulty] * multiplierPercent) / 100);
  return {
    value,
    utilization: value > 0 ? (xp / value) * 100 : 0,
    remaining: Math.max(0, value - xp),
    exceeded: Math.max(0, xp - value),
  };
}

/** A CR key ("1/4", "7") as a number, for comparing with levels. */
export function crValue(cr: string | undefined): number | undefined {
  if (!cr) return undefined;
  if (cr.includes("/")) {
    const [a, b] = cr.split("/").map(Number);
    return b ? a / b : undefined;
  }
  const n = Number(cr);
  return Number.isFinite(n) ? n : undefined;
}
