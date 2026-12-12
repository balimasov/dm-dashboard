import { EncounterCalculation } from "@/lib/encounter/calculate";
import { OfficialRating } from "@/lib/encounter/xpBudget";
import { EncounterTargetDifficulty } from "@/lib/types";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { InfoTooltip } from "@/components/InfoTooltip";
import { HintPanel } from "@/components/ui/HintPanel";
import { ToolkitCard } from "@/components/ui/ToolkitCard";
import { InfoLabel } from "./InfoLabel";
import { num } from "./format";

export const RATING_TEXT_CLS: Record<OfficialRating, string> = {
  Low: "text-emerald-400",
  Moderate: "text-amber-400",
  High: "text-orange-400",
  "Above High": "text-red-400",
  "No Party": "text-slate-500",
  "No Encounter": "text-slate-500",
};

const RATING_FILL_CLS: Record<OfficialRating, string> = {
  Low: "bg-emerald-500",
  Moderate: "bg-amber-500",
  High: "bg-orange-500",
  "Above High": "bg-red-500",
  "No Party": "bg-slate-600",
  "No Encounter": "bg-slate-600",
};

const TARGET_OPTIONS: Array<{ value: EncounterTargetDifficulty; label: string }> = [
  { value: "low", label: "Low" },
  { value: "moderate", label: "Moderate" },
  { value: "high", label: "High" },
];

const NO_RATING_HINT: Partial<Record<OfficialRating, string>> = {
  "No Party": "Count at least one player character in Encounter setup to get a budget.",
  "No Encounter": "Count at least one enemy in Encounter setup to rate the fight.",
};

/**
 * Official difficulty — the DMG 2024 rating from the XP budget, nothing
 * adjusted for the party's real strength. The bar is split into the four
 * rating zones so where the encounter sits (and how far past a threshold) is
 * visible without reading the numbers.
 */
export function OfficialDifficultyBlock({
  calc,
  targetDifficulty,
  budgetMultiplier,
  onTarget,
  open,
  onToggle,
}: {
  calc: EncounterCalculation;
  targetDifficulty: EncounterTargetDifficulty;
  budgetMultiplier: number;
  onTarget: (changes: { targetDifficulty?: EncounterTargetDifficulty; budgetMultiplier?: number }) => void;
  open: boolean;
  onToggle: () => void;
}) {
  const { official } = calc;
  const { target, warnings } = official;
  const rated = official.difficulty !== "No Party" && official.difficulty !== "No Encounter";
  const { budget } = official;
  const max = Math.max(budget.high * 1.25, official.xp * 1.08, 1);
  const pct = (value: number) => Math.min(100, (value / max) * 100);
  const [low, moderate, high] = [pct(budget.low), pct(budget.moderate), pct(budget.high)];
  const zones = `linear-gradient(90deg, rgba(16,185,129,.3) 0 ${low}%, rgba(245,158,11,.3) ${low}% ${moderate}%, rgba(249,115,22,.3) ${moderate}% ${high}%, rgba(220,38,38,.3) ${high}% 100%)`;
  const extra = calc.allies.filter((a) => a.included && a.kind !== "character").length;
  const why = `The budget is counted from ${official.levels.length} player character${official.levels.length === 1 ? "" : "s"} (level ${official.levels.join("/") || "—"}). ${
    extra > 0
      ? `The ${extra} NPC/companion${extra === 1 ? "" : "s"} you count below strengthen the party but do not change this rating; their effect shows in the metrics.`
      : "NPCs and companions would not change it either; they only affect the metrics."
  }`;

  return (
    <ToolkitCard
      title={<InfoLabel label="Official difficulty" description={why} />}
      collapsible={{ open, onToggle }}
      actions={!open ? <span className="text-xs text-slate-500">{official.difficulty} · {num(official.xp)} / {num(budget.high)} XP</span> : undefined}
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <span className={`text-3xl font-bold ${RATING_TEXT_CLS[official.difficulty]}`}>{official.difficulty}</span>
          {!rated && <p className="mt-1 max-w-xs text-sm text-slate-500">{NO_RATING_HINT[official.difficulty]}</p>}
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="text-xl font-bold tabular-nums text-slate-50">
            {num(official.xp)} <span className="font-semibold text-slate-400">/ {num(budget.high)} XP</span>
          </span>
          <span className={`rounded-md px-2.5 py-0.5 text-xs font-bold text-white ${RATING_FILL_CLS[official.difficulty]}`}>{official.percentOfHigh}% of High</span>
        </div>
      </div>
      <div className="relative mb-14 mt-5 h-[18px] rounded-full border border-slate-700" style={{ background: zones }} role="img" aria-label={`${num(official.xp)} XP against the budgets`}>
        <div className={`absolute inset-y-0 left-0 rounded-full opacity-90 ${RATING_FILL_CLS[official.difficulty]}`} style={{ width: `${pct(official.xp)}%` }} />
        {(
          [
            ["Low", budget.low, "text-emerald-400"],
            ["Moderate", budget.moderate, "text-amber-400"],
            ["High", budget.high, "text-orange-400"],
          ] as const
        ).map(([label, value, cls]) => (
          <div key={label} className="absolute -bottom-2 -top-2 w-0.5 -translate-x-1/2 rounded-sm bg-slate-200" style={{ left: `${pct(value)}%` }}>
            <span className={`absolute left-1/2 top-[calc(100%+6px)] -translate-x-1/2 whitespace-nowrap text-center text-[13px] font-bold leading-tight ${cls}`}>
              {label}
              <span className="block text-xs font-medium text-slate-300">{num(value)}</span>
            </span>
          </div>
        ))}
        <span className="absolute right-0 top-[calc(100%+14px)] hidden whitespace-nowrap text-[13px] font-bold leading-tight text-red-400 @md:block">Above High</span>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-slate-800 pt-3">
        <div className="flex items-center gap-2.5">
          <span className="text-[13px] text-slate-400">
            <InfoLabel
              label="Target"
              description="The budget you aim for. Pick Low, Moderate or High and optionally stretch it (120% of High, for a deadlier fight). Only this target moves — the official rating above always uses the printed budgets."
            />
          </span>
          <div className="w-56">
            <SegmentedControl value={targetDifficulty} options={TARGET_OPTIONS} onChange={(value) => onTarget({ targetDifficulty: value })} />
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-[13px] text-slate-400">Multiplier</span>
          <NumberStepper value={budgetMultiplier} min={10} max={500} step={10} label="budget multiplier" onChange={(value) => onTarget({ budgetMultiplier: value })} />
          <span className="-ml-1 text-sm text-slate-500">%</span>
        </div>
        <p className="text-sm tabular-nums text-slate-400">
          <span className="font-semibold text-slate-100">{num(target.value)} XP</span> target · {num(target.utilization)}% used ·{" "}
          {target.exceeded > 0 ? <span className="font-semibold text-red-400">{num(target.exceeded)} XP over</span> : <span>{num(target.remaining)} XP left</span>}
        </p>
      </div>

      {warnings.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {warnings.map((w) => (
            <li key={w.id}>
              <InfoTooltip hoverOnly panel={<HintPanel title={w.label} description={w.text} />}>
                <span className="inline-flex cursor-help items-center gap-1 rounded-md border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-300">
                  <span aria-hidden="true">⚠</span>
                  {w.label}
                </span>
              </InfoTooltip>
            </li>
          ))}
        </ul>
      )}
    </ToolkitCard>
  );
}
