import { EncounterCalculation } from "@/lib/encounter/calculate";
import { EncounterDifficulty } from "@/lib/encounter/xpBudget";
import { ToolkitCard } from "@/components/ui/ToolkitCard";
import { InfoLabel } from "./InfoLabel";
import { num } from "./format";

export const DIFFICULTY_TEXT_CLS: Record<EncounterDifficulty, string> = {
  Low: "text-emerald-400",
  Moderate: "text-amber-400",
  High: "text-orange-400",
  "Above High": "text-red-400",
};

const DIFFICULTY_FILL_CLS: Record<EncounterDifficulty, string> = {
  Low: "bg-emerald-500",
  Moderate: "bg-amber-500",
  High: "bg-orange-500",
  "Above High": "bg-red-500",
};

/**
 * Official difficulty — the DMG 2024 rating from the XP budget, nothing
 * adjusted for the party's real strength. The bar is split into the four
 * rating zones so where the encounter sits (and how far past a threshold) is
 * visible without reading the numbers.
 */
export function OfficialDifficultyBlock({
  calc,
  open,
  onToggle,
}: {
  calc: EncounterCalculation;
  open: boolean;
  onToggle: () => void;
}) {
  const { official } = calc;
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
        <span className={`text-3xl font-bold ${DIFFICULTY_TEXT_CLS[official.difficulty]}`}>{official.difficulty}</span>
        <div className="flex flex-col items-end gap-1">
          <span className="text-xl font-bold tabular-nums text-slate-50">
            {num(official.xp)} <span className="font-semibold text-slate-400">/ {num(budget.high)} XP</span>
          </span>
          <span className={`rounded-md px-2.5 py-0.5 text-xs font-bold text-white ${DIFFICULTY_FILL_CLS[official.difficulty]}`}>{official.percentOfHigh}% of High</span>
        </div>
      </div>
      <div className="relative mb-14 mt-5 h-[18px] rounded-full border border-slate-700" style={{ background: zones }} role="img" aria-label={`${num(official.xp)} XP against the budgets`}>
        <div className={`absolute inset-y-0 left-0 rounded-full opacity-90 ${DIFFICULTY_FILL_CLS[official.difficulty]}`} style={{ width: `${pct(official.xp)}%` }} />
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
        <span className="absolute bottom-[calc(100%+6px)] right-0 text-[13px] font-bold text-red-400">Above High</span>
      </div>
    </ToolkitCard>
  );
}
