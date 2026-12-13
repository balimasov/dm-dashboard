export const TH = "px-2 pb-1.5 text-right text-[10px] font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap";
/** The header of a text column: `TH` is right-aligned for numbers, and a second `text-left` class would lose to its `text-right`, so the left variant is its own string. */
export const TH_LEFT = TH.replace("text-right", "text-left");
export const TD = "px-2 py-1.5 text-right tabular-nums";
/** A number column header that may wrap onto a second line — for a table in a narrow pane, where "DMG · AVG ROUND" would otherwise push the last column out of view. */
export const TH_WRAP = TH.replace(" whitespace-nowrap", "");
