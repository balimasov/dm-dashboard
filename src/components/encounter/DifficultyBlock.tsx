import { EncounterCalculation } from "@/lib/encounter/calculate";
import { OfficialRating } from "@/lib/encounter/xpBudget";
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

const NO_RATING_HINT: Partial<Record<OfficialRating, string>> = {
  "No Party": "Count at least one player character in the Combatants section to get a budget.",
  "No Encounter": "Count at least one enemy in the Combatants section to rate the fight.",
};

/**
 * Difficulty — the DMG 2024 rating from the XP budget, nothing adjusted for
 * the party's real strength (unless the DM counts NPCs and companions, see
 * `Encounter.countAllies`). Each band is named under its own stretch of the
 * bar with its XP range, so where the encounter sits and how far it is from
 * Above High reads without cross-checking ticks against numbers. Who the
 * rating counts is listed in the title's "i".
 */
export function DifficultyBlock({
  calc,
  open,
  onToggle,
}: {
  calc: EncounterCalculation;
  open: boolean;
  onToggle: () => void;
}) {
  const { official } = calc;
  const rated = official.difficulty !== "No Party" && official.difficulty !== "No Encounter";
  const { budget } = official;
  const max = Math.max(budget.high * 1.25, official.xp * 1.08, 1);
  const pct = (value: number) => Math.min(100, (value / max) * 100);
  const [low, moderate, high] = [pct(budget.low), pct(budget.moderate), pct(budget.high)];
  const zones = `linear-gradient(90deg, rgba(16,185,129,.3) 0 ${low}%, rgba(245,158,11,.3) ${low}% ${moderate}%, rgba(249,115,22,.3) ${moderate}% ${high}%, rgba(220,38,38,.3) ${high}% 100%)`;
  const counted = calc.allies.filter((a) => a.included);
  const characters = counted.filter((a) => a.kind === "character");
  const allies = counted.filter((a) => a.kind !== "character");
  const enemies = calc.enemies.filter((e) => e.included);
  const shareOf = (id: string) => official.allyShares.find((s) => s.id === id)?.share;

  const who = (
    <div className="space-y-1.5">
      <p>
        <b className="text-white">Budget from {characters.length} {characters.length === 1 ? "character" : "characters"}:</b> {characters.map((c) => `${c.name} (level ${c.level})`).join(", ") || "none counted"}.
      </p>
      <p>
        <b className="text-white">NPCs / companions:</b>{" "}
        {allies.length === 0
          ? "none counted."
          : official.allyShares.length > 0
            ? `counted as +${num(official.allyShares.reduce((t, s) => t + s.share, 0), 2)} of a character — ${allies.map((a) => `${a.name} +${num(shareOf(a.id) ?? 0, 2)}`).join(", ")}.`
            : `not counted — ${allies.map((a) => a.name).join(", ")}.`}
      </p>
      <p>
        <b className="text-white">Enemies ({calc.enemy.creatures}):</b> {enemies.map((e) => `${e.name}${e.count > 1 ? ` ×${e.count}` : ""}`).join(", ") || "none counted"} = {num(official.xp)} XP.
      </p>
    </div>
  );

  const bands = [
    { label: "Low", from: 0, to: budget.low, range: `up to ${num(budget.low)}`, cls: "text-emerald-400" },
    { label: "Moderate", from: budget.low, to: budget.moderate, range: `${num(budget.low)} – ${num(budget.moderate)}`, cls: "text-amber-400" },
    { label: "High", from: budget.moderate, to: budget.high, range: `${num(budget.moderate)} – ${num(budget.high)}`, cls: "text-orange-400" },
    { label: "Above High", from: budget.high, to: max, range: `over ${num(budget.high)}`, cls: "text-red-400" },
  ];
  const showCharactersOnly = official.allyShares.length > 0;

  return (
    <ToolkitCard
      title={<InfoLabel label="Difficulty" title="Counted in this rating" description={who} />}
      collapsible={{ open, onToggle }}
      actions={!open ? <span className="text-xs text-slate-500">{official.difficulty} · {num(official.xp)} / {num(budget.high)} XP</span> : undefined}
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <span className={`text-3xl font-bold ${RATING_TEXT_CLS[official.difficulty]}`}>{official.difficulty}</span>
          {/* Always rendered (hidden when unused) so the block keeps its height when the allies checkbox flips. */}
          <p className={`mt-0.5 text-[13px] text-slate-400 ${rated && showCharactersOnly ? "" : "invisible"}`}>
            Characters only: <span className={`font-bold ${RATING_TEXT_CLS[official.charactersOnly]}`}>{official.charactersOnly}</span>
          </p>
          {!rated && <p className="mt-1 max-w-xs text-sm text-slate-500">{NO_RATING_HINT[official.difficulty]}</p>}
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="text-xl font-bold tabular-nums text-slate-50">
            {num(official.xp)} <span className="font-semibold text-slate-400">/ {num(budget.high)} XP</span>
          </span>
          <span className={`text-sm text-slate-400 ${budget.high > 0 ? "" : "invisible"}`}>{official.xp <= budget.high ? `${num(budget.high - official.xp)} XP to Above High` : `${num(official.xp - budget.high)} XP over High`}</span>
        </div>
      </div>
      <div className="relative mb-14 mt-5 h-[18px] rounded-full border border-slate-700" style={{ background: zones }} role="img" aria-label={`${num(official.xp)} XP against the budgets`}>
        <div className={`absolute inset-y-0 left-0 rounded-full opacity-90 ${RATING_FILL_CLS[official.difficulty]}`} style={{ width: `${pct(official.xp)}%` }} />
        {budget.high > 0 &&
          [budget.low, budget.moderate, budget.high].map((value) => <div key={value} className="absolute -bottom-2 -top-2 w-0.5 -translate-x-1/2 rounded-sm bg-slate-200" style={{ left: `${pct(value)}%` }} />)}
        {budget.high > 0 &&
          bands.map((band) => (
            <span key={band.label} className={`absolute top-[calc(100%+14px)] -translate-x-1/2 whitespace-nowrap text-center text-[13px] font-bold leading-tight ${band.cls}`} style={{ left: `${(pct(band.from) + pct(band.to)) / 2}%` }}>
              {band.label}
              <span className="hidden text-xs font-medium text-slate-300 @md:block">{band.range}</span>
            </span>
          ))}
      </div>
    </ToolkitCard>
  );
}
