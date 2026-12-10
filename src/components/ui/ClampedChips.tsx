"use client";

import { Fragment, ReactNode, useRef } from "react";
import { useFitCount } from "@/hooks/useFitCount";
import { countRows } from "@/lib/cardClamp";
import { Pill } from "./Pill";

export interface ClampedChip {
  key: string;
  /** What shows in the row — normally a `Pill` with its own hover hint. */
  chip: ReactNode;
  /** The same chip without its hint, for the "+N more" popover — a hint nested inside another hint isn't useful there. */
  plain: ReactNode;
}

/**
 * A wrapping row of chips capped at `maxRows` rows: whatever doesn't fit
 * folds into a trailing "+N more" chip whose hint lists the rest. Built for
 * the dashboard card's Skills block — equal-height cards make every card
 * take the tallest row any of them needs, so a character with a dozen
 * skills would stretch the whole row without this ceiling. The "+N more"
 * chip is a plain `Pill` (its hint opens on tap on touch screens, same as
 * every other hint in the card) and takes part in the fit, so it never
 * pushes the row past `maxRows` itself.
 */
export function ClampedChips({ items, maxRows }: { items: ClampedChip[]; maxRows: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const count = useFitCount(
    ref,
    items.length,
    items.map((i) => i.key).join("|"),
    (el) => countRows(Array.from(el.children, (child) => (child as HTMLElement).offsetTop)) > maxRows
  );
  const hidden = items.slice(count);
  return (
    <div ref={ref} className="flex flex-wrap gap-1.5">
      {items.slice(0, count).map((item) => (
        <Fragment key={item.key}>{item.chip}</Fragment>
      ))}
      {hidden.length > 0 && (
        <Pill
          color="box"
          panel={
            <div className="flex flex-wrap gap-1.5">
              {hidden.map((item) => (
                <Fragment key={item.key}>{item.plain}</Fragment>
              ))}
            </div>
          }
        >
          +{hidden.length} more
        </Pill>
      )}
    </div>
  );
}
