/**
 * How often a limited action is available: a recharging one (Recharge 5–6) is available in round 1 and then with a chance each round; an
 * "N per day" (or per rest) one can be used N times in the fight, in its first N rounds. An unlimited action has `chance: 1`.
 */
export interface Availability {
  chance: number;
  /** Uses in the whole fight, for an "N/day" action. */
  uses?: number;
}

/** What a limited action adds in round `round` (0-based), if using it adds `gain`. */
export function limitedValue(availability: Availability, gain: number, round: number): number {
  if (availability.uses !== undefined) return round < availability.uses ? gain : 0;
  return round === 0 ? gain : availability.chance * gain;
}

/**
 * Lair actions (5e, a creature fighting in its lair): one is taken each round on initiative count 20, and the same one cannot be taken
 * two rounds in a row. With one option it can only be used every other round; with two or more the best two alternate. Returns what is
 * taken in round `r` (0-based), as an index into `values` or `null` for a round with none.
 */
export function lairPick(values: number[], round: number): number | null {
  if (values.length === 0) return null;
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => b.value - a.value);
  if (order.length === 1) return round % 2 === 0 ? order[0].index : null;
  return order[round % 2].index;
}

/** The damage of the lair action taken in round `r`. */
export function lairValue(values: number[], round: number): number {
  const pick = lairPick(values, round);
  return pick === null ? 0 : values[pick];
}
