/**
 * A damage expression reduced to one dice group plus a flat number — the
 * shape every estimate in `encounter/` works with. `Attack.damage` (a
 * character weapon, "1d12 +4"), `KnownSpell.effect` (a spell, "8d6") and
 * `CreatureDamageRoll.dice` (a stat-block attack, "2d6 +4") all store damage
 * as free text in this same convention, so one parser covers all three.
 *
 * Only the *first* dice group becomes `diceCount`/`dieSides`; any further
 * dice groups ("1d8 + 2d6 + 3") are folded into `modifier` as their average.
 * That keeps crit math exact for the common single-group case and only
 * slightly understates it (extra dice are not doubled) for the rare
 * multi-group one.
 */
export interface ParsedDamage {
  diceCount: number;
  dieSides: number;
  modifier: number;
}

export function diceAverage(diceCount: number, dieSides: number): number {
  return (diceCount * (dieSides + 1)) / 2;
}

const TERM_PATTERN = /([+-]?)\s*(\d+)\s*d\s*(\d+)|([+-]?)\s*(\d+)(?!\s*d\s*\d)/gi;

/** `null` when the text holds no number at all (an empty damage field, a bare word). */
export function parseDamage(text: string | undefined | null): ParsedDamage | null {
  if (!text) return null;
  let diceCount = 0;
  let dieSides = 0;
  let modifier = 0;
  let found = false;
  for (const match of text.matchAll(TERM_PATTERN)) {
    found = true;
    if (match[2] !== undefined) {
      const sign = match[1] === "-" ? -1 : 1;
      const count = Number(match[2]);
      const sides = Number(match[3]);
      if (diceCount === 0 && sign === 1) {
        diceCount = count;
        dieSides = sides;
      } else {
        modifier += sign * diceAverage(count, sides);
      }
    } else {
      const sign = match[4] === "-" ? -1 : 1;
      modifier += sign * Number(match[5]);
    }
  }
  return found ? { diceCount, dieSides, modifier } : null;
}

/** Average of a parsed expression, e.g. "1d12 +4" → 10.5. */
export function averageDamage(parsed: ParsedDamage): number {
  return diceAverage(parsed.diceCount, parsed.dieSides) + parsed.modifier;
}

/** Distribution of the sum of `count` dice with `sides` sides: index = total, value = probability. */
function sumDistribution(count: number, sides: number): number[] {
  let dist = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array(dist.length + sides).fill(0);
    dist.forEach((p, total) => {
      if (p === 0) return;
      for (let face = 1; face <= sides; face++) next[total + face] += p / sides;
    });
    dist = next;
  }
  return dist;
}

/**
 * Expected value of the better of two independent rolls of `count`d`sides`
 * (Savage Attacker, "roll the damage dice twice and use either roll"). The
 * gain over a single roll is what the feature is worth.
 */
export function expectedBestOfTwo(count: number, sides: number): number {
  if (count <= 0 || sides <= 0) return 0;
  const dist = sumDistribution(count, sides);
  let cumulative = 0;
  let expected = 0;
  dist.forEach((p, total) => {
    const before = cumulative;
    cumulative += p;
    expected += total * (cumulative ** 2 - before ** 2);
  });
  return expected;
}
