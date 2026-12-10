/**
 * How much room a dashboard character card gives its two variable-length
 * blocks before the rest folds into a "+N more" chip. Equal-height cards
 * (see `DashboardClient`'s Party row) make every block take the *largest*
 * size any card in the row needs, so one character with a huge list would
 * otherwise stretch every other card — this is the ceiling on that.
 */
export const CARD_MAX_SKILL_ROWS = 3;
export const CARD_MAX_DEFENSE_LINES = 3;

/**
 * How many distinct visual rows a set of wrapped items sits on, from each
 * item's `offsetTop` — items on the same row share a top (all chips are the
 * same height), so the number of distinct tops is the number of rows.
 */
export function countRows(tops: number[]): number {
  return new Set(tops).size;
}

/**
 * Splits the Defenses block's total line budget across its entries
 * (Resist / Immune / Vulnerable), earlier entries first, every entry getting
 * at least one line so none of them disappears entirely: 1 entry gets all 3
 * lines, 2 entries get 2 + 1, 3 entries get 1 + 1 + 1. A fixed split rather
 * than one measured from each entry's natural length, so it never depends on
 * layout — the trade is that a short first entry can leave a spare line the
 * second doesn't use.
 */
export function defenseLineBudget(entryCount: number, maxLines: number = CARD_MAX_DEFENSE_LINES): number[] {
  if (entryCount <= 0) return [];
  const base = Math.max(1, Math.floor(maxLines / entryCount));
  const extra = Math.max(0, maxLines - base * entryCount);
  return Array.from({ length: entryCount }, (_, i) => base + (i < extra ? 1 : 0));
}

/** `"Fire, Cold"` → `["Fire", "Cold"]` — the damage-type lists on a character are stored as one comma-separated string. */
export function splitList(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}
