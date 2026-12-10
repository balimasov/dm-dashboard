"use client";

import { useRef } from "react";
import { InfoTooltip } from "@/components/InfoTooltip";
import { useFitCount } from "@/hooks/useFitCount";
import { defenseLineBudget, splitList } from "@/lib/cardClamp";
import { ImmuneIcon, LanguageIcon, ResistIcon, ToolIcon, VulnerableIcon } from "./icons";

export interface IconInfoEntry {
  label: string;
  value?: string;
  panel: React.ReactNode;
}

/**
 * Same "small muted icon before the label" convention `IconStat`/
 * `SenseEntries` use — keyed by the exact label string every caller already
 * passes. "Condition Immunities" (creature-only) shares `ImmuneIcon` with
 * plain "Immune" — both are "nothing gets through" at the same generic
 * circle-slash mark; that reuse only became sensible once `ImmuneIcon`
 * stopped being a shield with a checkmark (which specifically read as a
 * *damage* outcome) and became a plain "blocked" glyph with no damage-only
 * connotation of its own.
 */
const ICON_BY_LABEL: Record<string, (props: { className?: string }) => React.ReactElement> = {
  Resist: ResistIcon,
  Immune: ImmuneIcon,
  Vulnerable: VulnerableIcon,
  "Condition Immunities": ImmuneIcon,
  Languages: LanguageIcon,
  Tools: ToolIcon,
};

/**
 * A row of "icon + label + hover-hint + wrapping value" lines — originally
 * just the Resist/Immune/Vulnerable (and, for a creature, Condition
 * Immunities) list, now also Languages/Tools in the character details
 * modal: same exact shape (a short label, a comma-separated list that can
 * run long, a hint anchored to the label alone), no domain-specific layer
 * on top for either use, so one neutrally-named component covers both
 * rather than a second one duplicating this file's own layout. Entries with
 * no value are skipped; the hint anchors to the label only, same convention
 * as every other hint in these cards.
 */
export function IconInfoList({
  entries,
  className = "",
  maxLines,
  emptyText,
}: {
  entries: IconInfoEntry[];
  /** Appends extra utilities (e.g. a grid-row slot) to the list's own wrapper. */
  className?: string;
  /** Total line budget across all entries — see `ClampedEntry`. Omit to show every value in full (the details modal, the creature card). */
  maxLines?: number;
  /** Shown (muted, one line) when no entry has a value, instead of rendering nothing. Omit to render nothing. */
  emptyText?: string;
}) {
  const visible = entries.filter((e) => e.value);
  if (visible.length === 0) {
    return emptyText ? <div className={`text-sm text-slate-600 ${className}`.trim()}>{emptyText}</div> : null;
  }
  const budget = maxLines ? defenseLineBudget(visible.length, maxLines) : null;
  return (
    <div className={`space-y-1 text-sm text-slate-300 ${className}`.trim()}>
      {visible.map((e, i) => {
        const Icon = ICON_BY_LABEL[e.label];
        return (
          // A previous pass here nested `label`+`value` inside their own
          // `flex items-baseline` box to fix the icon's vertical position —
          // that fixed single-line rows but broke long, wrapping values
          // (confirmed against a real screenshot): a flex child has no
          // hanging indent, so a long `value` either wrapped flush against
          // the row's left edge instead of under its own first line, or (for
          // "Condition Immunities") the *label* itself split mid-phrase once
          // shrunk for space. Back to plain inline text flow for label+value
          // — the shape that already wrapped correctly before that pass —
          // wrapped in a `<span>`, not a `<p>` (the tooltip's own hint text
          // is a `<p>`, and a `<p>` wrapper here would nest one inside the
          // other and trip a hydration mismatch, confirmed). The icon's
          // vertical position is fixed separately: `items-start` on the
          // outer row plus a small `mt-0.5` nudge on the icon centers it
          // against the label's first line specifically (same recipe the
          // Advantages list already uses for its ▲/▼ glyph, `mt-px` there
          // since a bold text glyph and a 16px stroke icon don't sit at
          // quite the same offset) instead of centering against the whole
          // (possibly multi-line) block, which would push it too low again
          // the moment a value wraps.
          <div key={e.label} className="flex items-start gap-1">
            {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />}
            {budget ? (
              <ClampedEntry entry={e} lines={budget[i]} />
            ) : (
              <span>
                <InfoTooltip inline panel={e.panel}>
                  <span className="whitespace-nowrap text-slate-500">{e.label}:</span>
                </InfoTooltip>{" "}
                {e.value}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * One entry held to `lines` lines: the label and as many of the value's
 * items as fit, then a small "+N more" chip whose hint lists the rest. The
 * clamp is a plain `max-height` in the element's own `lh` units (so it
 * tracks the real line height, not a pixel guess) — `useFitCount` keeps
 * dropping the last item until nothing is cut off, and the chip is part of
 * what has to fit. Used by the dashboard card's Defenses block; equal-height
 * cards size every card to the tallest one, so an unbounded resistance list
 * would stretch the whole row.
 */
function ClampedEntry({ entry, lines }: { entry: IconInfoEntry; lines: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const items = splitList(entry.value ?? "");
  const count = useFitCount(ref, items.length, entry.value ?? "", (el) => el.scrollHeight > el.clientHeight + 1);
  const hidden = items.slice(count);
  return (
    <span ref={ref} className="block min-w-0 flex-1 overflow-hidden" style={{ maxHeight: `${lines}lh` }}>
      <InfoTooltip inline panel={entry.panel}>
        <span className="whitespace-nowrap text-slate-500">{entry.label}:</span>
      </InfoTooltip>{" "}
      {items.slice(0, count).join(", ")}
      {hidden.length > 0 && (
        <>
          {count > 0 && " "}
          <InfoTooltip
            hoverOnly
            panel={
              <p>
                <span className="text-slate-500">{entry.label}:</span> {hidden.join(", ")}
              </p>
            }
          >
            <span className="inline-block h-[18px] rounded border border-slate-800 bg-slate-800/40 px-1.5 text-[11px] font-medium leading-[18px] text-slate-200">
              +{hidden.length} more
            </span>
          </InfoTooltip>
        </>
      )}
    </span>
  );
}
