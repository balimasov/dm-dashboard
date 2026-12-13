"use client";

import { EncounterCalculation } from "@/lib/encounter/calculate";
import { useElementWidth } from "@/hooks/useElementWidth";
import { ToolkitCard } from "@/components/ui/ToolkitCard";
import { num } from "./format";

function Tile({ label, value, tone, sub }: { label: string; value: React.ReactNode; tone: string; sub: string }) {
  return (
    <div className="rounded-lg bg-slate-950/50 px-3.5 py-2.5">
      <div className="text-xs text-slate-400">{label}</div>
      <div className={`mt-0.5 text-xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="text-xs text-slate-500">{sub}</div>
    </div>
  );
}

/** The widest the chart is drawn; on a narrower screen it is drawn at the screen's own width, so its text is never scaled down. */
const MAX_W = 760;
const MIN_W = 260;
const H = 250;

/**
 * Round-by-round forecast as a race: the enemy HP and the party HP left after
 * each round, with the DM's target round as a dashed line. Two tiles above
 * answer the two questions first — when the fight ends relative to the plan,
 * and what is left of the party — and the chart (cut at the round the enemies
 * fall) shows how it got there.
 */
export function ForecastBlock({ calc, targetRounds, open, onToggle }: { calc: EncounterCalculation; targetRounds: number; open: boolean; onToggle: () => void }) {
  const [chartRef, measured] = useElementWidth<HTMLDivElement>();
  const W = Math.min(MAX_W, Math.max(MIN_W, measured || MAX_W));
  // On a phone the chart has little room: tighter margins, but the text stays 12–14 px — a screen pixel per viewBox unit.
  const compact = W < 520;
  const PAD = compact ? 26 : 44;
  const { forecast, endRound, partyHpStart } = calc.duration;
  const enemyStart = calc.enemy.hp;
  const last = forecast[forecast.length - 1];

  // The party can go down before the last enemy does — then that round, not the enemies' fall, ends the fight.
  const falls = forecast.find((row) => row.partyHpLeft === 0 && row.enemyHpLeft > 0);
  const difference = endRound === null ? null : targetRounds - endRound;
  const endTone = falls ? "text-red-400" : difference === 0 ? "text-emerald-400" : "text-amber-400";
  const endSub = falls
    ? "the party goes down first"
    : endRound === null
      ? `longer than the ${targetRounds} you want`
      : difference === 0
        ? "on your target"
        : difference! > 0
          ? `${difference} ${difference === 1 ? "round" : "rounds"} faster than your ${targetRounds}`
          : `${-difference!} ${-difference! === 1 ? "round" : "rounds"} slower than your ${targetRounds}`;
  const partyShare = last && partyHpStart > 0 ? last.partyHpLeft / partyHpStart : 0;
  const partyTone = partyShare > 0.5 ? "text-emerald-400" : partyShare > 0.25 ? "text-amber-400" : "text-red-400";

  const n = Math.max(forecast.length, targetRounds, 2);
  const max = Math.max(enemyStart, partyHpStart, 1);
  const x = (round: number) => PAD + (round * (W - 2 * PAD)) / n;
  const y = (value: number) => H - 50 - (value / max) * (H - 84);
  const enemyPoints: Array<[number, number]> = [[0, enemyStart], ...forecast.map((row): [number, number] => [row.round, row.enemyHpLeft])];
  const partyPoints: Array<[number, number]> = [[0, partyHpStart], ...forecast.map((row): [number, number] => [row.round, row.partyHpLeft])];

  const series = (points: Array<[number, number]>, other: Array<[number, number]>, line: string, fill: string, text: string) => (
    <g>
      <polyline fill="none" className={line} strokeWidth={3} points={points.map(([round, value]) => `${x(round)},${y(value)}`).join(" ")} />
      {points.map(([round, value], index) => {
        const otherValue = other.find(([r]) => r === round)?.[1] ?? value;
        // A flat run (a side at 0 for several rounds) is labeled once, not on every point.
        const label = index === 0 || index === points.length - 1 || value !== points[index - 1][1];
        return (
          <g key={round}>
            <circle cx={x(round)} cy={y(value)} r={4} className={fill} />
            {label && (
              <text x={x(round)} y={y(value) + (value >= otherValue ? -9 : 20)} className={text} fontSize={compact ? 13 : 12} fontWeight={700} textAnchor="middle">
                {num(value)}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );

  return (
    <ToolkitCard
      title="Round-by-round forecast"
      collapsible={{ open, onToggle }}
      actions={!open ? <span className="text-xs tabular-nums text-slate-500">{endRound === null ? (forecast.length > 0 ? `over ${forecast.length} rounds` : "—") : `ends in round ${endRound}`}</span> : undefined}
    >
      {forecast.length === 0 ? (
        <p className="text-sm text-slate-500">Count at least one enemy in Encounter setup to see the forecast.</p>
      ) : (
        <>
          <div className="mb-2.5 grid grid-cols-2 gap-2.5">
            <Tile label="Fight ends" value={falls ? `Round ${falls.round}` : endRound === null ? `Over ${forecast.length} rounds` : `Round ${endRound}`} tone={endTone} sub={endSub} />
            <Tile
              label="Party HP after the fight"
              value={
                <>
                  {num(last.partyHpLeft)} <span className="text-sm font-semibold text-slate-400">/ {num(partyHpStart)}</span>
                </>
              }
              tone={partyTone}
              sub={`${num(partyShare * 100)}% of the party's HP left`}
            />
          </div>
          <div ref={chartRef}>
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label="Enemy and party HP by round">
            <line x1={PAD} x2={W - PAD} y1={H - 50} y2={H - 50} className="stroke-slate-800" />
            <line x1={x(targetRounds)} x2={x(targetRounds)} y1={14} y2={H - 50} className="stroke-amber-400" strokeDasharray="4 4" />
            {Array.from({ length: n + 1 }, (_, round) => (
              <text key={round} x={x(round)} y={H - 8} className="fill-slate-500" fontSize={compact ? 12 : 11} textAnchor="middle">
                {round === 0 ? "start" : `R${round}`}
              </text>
            ))}
            {series(enemyPoints, partyPoints, "stroke-red-400", "fill-red-400", "fill-red-400")}
            {series(partyPoints, enemyPoints, "stroke-emerald-500", "fill-emerald-500", "fill-emerald-500")}
          </svg>
          </div>
          <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <i className="inline-block h-2.5 w-2.5 rounded-full bg-red-400" />
              Enemy HP left
            </span>
            <span className="flex items-center gap-1.5">
              <i className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" />
              Party HP left
            </span>
            <span className="text-amber-400">┆ your target round</span>
          </div>
        </>
      )}
    </ToolkitCard>
  );
}
