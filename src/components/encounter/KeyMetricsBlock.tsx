import { ReactNode } from "react";
import { EncounterCalculation } from "@/lib/encounter/calculate";
import { Recommendation } from "@/lib/encounter/recommendations";
import { ToolkitCard } from "@/components/ui/ToolkitCard";
import { Button } from "@/components/ui/Button";
import { HeartIcon, PersonIcon, ShieldIcon, ClockIcon } from "@/components/ui/icons";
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

const REC_ICON = { hp: HeartIcon, focus: ShieldIcon, economy: PersonIcon, immunity: ShieldIcon } as const;

/**
 * The four answers a DM scans first — how long, who acts, how hard each side
 * hits, how much HP — plus the balancing suggestions below them. A
 * recommendation never applies itself; the preview line shows what moves.
 */
export function KeyMetricsBlock({
  calc,
  targetRounds,
  recommendations,
  onApply,
  onDismiss,
  open,
  onToggle,
}: {
  calc: EncounterCalculation;
  targetRounds: number;
  recommendations: Recommendation[];
  onApply: (rec: Recommendation) => void;
  onDismiss: (id: Recommendation["id"]) => void;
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
          tip="The party's damage round by round, spending resources best-first, against all enemy HP."
          value={<><span className={durationOk ? "" : "text-amber-400"}>≈ {num(duration.estimatedRounds, 1)}</span> <span className="text-xs font-normal text-slate-500">rounds</span></>}
          sub={durationOk ? `On target · ${targetRounds} wanted` : `${duration.estimatedRounds < targetRounds ? "Shorter" : "Longer"} than the ${targetRounds} wanted`}
        />
        <Tile
          label="Action economy"
          tip="One turn per counted creature each round; a legendary creature adds 3 legendary actions to the enemy side. The number of attacks is not the number of turns."
          value={`${party.turns} : ${enemy.turns}`}
          sub="Party / enemy turns"
        />
        <Tile
          label="Party / enemy damage"
          tip={`Expected damage per round including hit chance and crits. The party swings at the enemies' average AC (${num(enemy.averageAc, 1)}); the enemies at the party's. Opening round is round 1 with everything spent.`}
          value={<><span className="text-emerald-400">{num(party.perRound)}</span> / <span className="text-red-400">{num(enemy.perRound)}</span></>}
          sub={`Per round · party opening ${num(party.opening)}`}
        />
        <Tile
          label="Enemy HP / target HP"
          tip="Target HP is the damage the party deals over the target rounds. It is the enemy HP that makes the fight last as long as you asked."
          value={<><span className={hpOk ? "" : "text-amber-400"}>{num(enemy.hp)}</span> / {num(duration.targetHp)}</>}
          sub={`${duration.percentOfTarget}% of the target`}
        />
      </div>

      <div className="mt-4 border-t border-slate-800 pt-3">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Combat recommendations</h4>
        {recommendations.length === 0 ? (
          <p className="pt-2 text-sm text-emerald-400">No issues found with the current settings.</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {recommendations.map((rec) => {
              const Icon = REC_ICON[rec.id] ?? ClockIcon;
              return (
                <li key={rec.id} className="flex items-start gap-3 py-2.5">
                  <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0 text-amber-400" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-100">{rec.title}</p>
                    <p className="text-xs text-slate-400">{rec.why}</p>
                    {rec.preview && (
                      <p className="mt-1 text-xs tabular-nums text-slate-500">
                        XP {num(calc.official.xp)} → {num(rec.preview.official.xp)} · Rounds {num(duration.estimatedRounds, 1)} → {num(rec.preview.duration.estimatedRounds, 1)} · At risk {calc.alliesAtRisk.length} → {rec.preview.alliesAtRisk.length}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {rec.apply && (
                      <Button className="px-2.5 py-1 text-xs" onClick={() => onApply(rec)}>
                        Apply
                      </Button>
                    )}
                    <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => onDismiss(rec.id)}>
                      Dismiss
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </ToolkitCard>
  );
}
