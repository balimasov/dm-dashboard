import { TurnLedger } from "../damageContext";

/**
 * How many of each thing a combatant can spend in one round — the rules of the action economy as data, so one planner serves a
 * player character and a dragon, and a ledger can be checked against it.
 *
 * Character, NPC, companion (5e 2014 and 2024): one action (a second one in the round of Action Surge — in 2024 not the Magic action,
 * so no spell), one bonus action (a spell cast with it limits the action to a cantrip), one reaction (it comes back at the start of the
 * creature's own turn), one concentration spell; free things (a rider on a hit, an object interaction) cost nothing.
 *
 * Creature with a stat block: one action — a Multiattack is one action made of several attacks — a bonus action if it has bonus-action
 * traits, one reaction, and legendary actions: a pool of N per round, spent between other creatures' turns, each option with its own
 * cost, refilled at the start of its own turn. Recharge (5–6) and "N per day" decide whether an action is available in a round. Lair
 * actions (initiative count 20) are not modeled.
 */
export interface EconomyProfile {
  kind: "character" | "creature";
  action: number;
  bonus: number;
  reaction: number;
  /** Legendary actions per round (0 for a character). */
  legendary: number;
  /** Lair actions per round: one, on initiative count 20, when the creature fights in its lair. */
  lair: number;
}

export const CHARACTER_ECONOMY: EconomyProfile = { kind: "character", action: 1, bonus: 1, reaction: 1, legendary: 0, lair: 0 };

export function creatureEconomy(legendaryBudget: number, inLair = false): EconomyProfile {
  return { kind: "creature", action: 1, bonus: 1, reaction: 1, legendary: legendaryBudget, lair: inLair ? 1 : 0 };
}

export function emptyTurn(): TurnLedger {
  return { action: [], bonus: [], reaction: [], legendary: [], legendarySpent: 0, lair: [] };
}

/**
 * What a ledger books beyond what the profile allows, in words — empty when every round is legal. A round of Action Surge may hold a
 * second action; nothing else may hold more than one.
 */
export function ledgerViolations(ledger: TurnLedger[], profile: EconomyProfile): string[] {
  const out: string[] = [];
  ledger.forEach((turn, r) => {
    const surge = turn.action.some((a) => /^Action Surge/.test(a));
    if (turn.action.length > profile.action + (surge ? 1 : 0)) out.push(`Round ${r + 1}: ${turn.action.length} actions (${turn.action.join(" + ")})`);
    if (turn.bonus.length > profile.bonus) out.push(`Round ${r + 1}: ${turn.bonus.length} bonus actions (${turn.bonus.join(" + ")})`);
    if (turn.reaction.length > profile.reaction) out.push(`Round ${r + 1}: ${turn.reaction.length} reactions (${turn.reaction.join(" + ")})`);
    if (turn.lair.length > profile.lair) out.push(`Round ${r + 1}: ${turn.lair.length} lair actions (${turn.lair.join(" + ")})`);
    if (turn.legendarySpent > profile.legendary) out.push(`Round ${r + 1}: ${turn.legendarySpent} legendary actions spent of ${profile.legendary}`);
  });
  return out;
}
