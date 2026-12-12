import { ReactNode } from "react";
import { InfoTooltip } from "@/components/InfoTooltip";
import { HintPanel } from "@/components/ui/HintPanel";

/**
 * A label followed by a small "i" whose hover/tap panel carries the longer
 * explanation — the calculator's way of showing the assumptions behind a
 * number without printing them under it. `InfoTooltip` already owns the
 * portal, hover and tap behavior; this only gives it the icon trigger.
 */
export function InfoLabel({ label, title, description }: { label: string; title?: string; description: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {label}
      <InfoTooltip hoverOnly panel={<HintPanel title={title ?? label} description={description} />}>
        <span aria-hidden="true" className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-slate-700 text-[9px] font-semibold text-slate-500">
          i
        </span>
      </InfoTooltip>
    </span>
  );
}
