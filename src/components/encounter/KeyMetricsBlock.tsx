import { ReactNode } from "react";
import { EncounterCalculation } from "@/lib/encounter/calculate";
import { ToolkitCard } from "@/components/ui/ToolkitCard";
import { InfoLabel } from "./InfoLabel";
import { num } from "./format";

function Tile({ label, tip, value, sub }: { label: string; tip: string; value: ReactNode; sub: string }) {
  return (
    <div className="rounded-lg bg-slate-950/50 p-3.5">
      <div className="text-[13px] text-slate-400">
        <InfoLabel label={label} description={tip} />
      </div>
      <div className="mt-1 text-2xl font-bold tabular-nums text-slate-50">{value}</div>
      <div className="text-xs text-slate-500">{sub}</div>
    </div>
  );
}

/** The four answers a DM scans first — how long, who acts, how hard each side hits, how much HP. */
export function KeyMetricsBlock({
  calc,
  targetRounds,
  open,
  onToggle,
}: {
  calc: EncounterCalculation;
  targetRounds: number;
  open: boolean;
  onToggle: () => void;
}) {
  const { duration, party, enemy } = calc;
  const durationOk = Math.abs(duration.estimatedRounds - targetRounds) <= 0.5;
  const hpOk = Math.abs(duration.percentOfTarget - 100) <= 12;

  return (
    <ToolkitCard
      title="Key metrics"
      collapsible={{ open, onToggle }}
      actions={!open ? <span className="text-xs tabular-nums text-slate-500">≈ {num(duration.estimatedRounds, 1)} rounds · HP {num(enemy.hp)} / {num(duration.targetHp)}</span> : undefined}
    >
      <div className="grid grid-cols-2 gap-3 @xl:grid-cols-4">
        <Tile
          label="Estimated duration"
          tip="Rounds the party needs to deplete all enemy HP."
          value={<><span className={durationOk ? "" : "text-amber-400"}>≈ {num(duration.estimatedRounds, 1)}</span> <span className="text-xs font-normal text-slate-500">rounds</span></>}
          sub={durationOk ? `On target · ${targetRounds} wanted` : `${duration.estimatedRounds < targetRounds ? "Shorter" : "Longer"} than the ${targetRounds} wanted`}
        />
        <Tile
          label="Action economy"
          tip="Turns per round: one per creature, plus its legendary actions."
          value={`${party.turns} : ${enemy.turns}`}
          sub="Party / enemy turns"
        />
        <Tile
          label="Party / enemy damage"
          tip="Average damage per round, hit chance included. Second line: party burst."
          value={<><span className="text-emerald-400">{num(party.perRound)}</span> / <span className="text-red-400">{num(enemy.perRound)}</span></>}
          sub={`Per round · party opening ${num(party.opening)}`}
        />
        <Tile
          label="Enemy HP / target HP"
          tip="Target HP = party damage over your target rounds. Enemy HP near it means the fight lasts as long as you want."
          value={<><span className={hpOk ? "" : "text-amber-400"}>{num(enemy.hp)}</span> / {num(duration.targetHp)}</>}
          sub={`${duration.percentOfTarget}% of the target`}
        />
      </div>
    </ToolkitCard>
  );
}
