import { EncounterCalculation } from "@/lib/encounter/calculate";
import { ToolkitCard } from "@/components/ui/ToolkitCard";
import { num } from "./format";

/** Round by round: what the party deals and how much enemy HP is left — the detailed plan behind "estimated duration". */
export function ForecastBlock({ calc, open, onToggle }: { calc: EncounterCalculation; open: boolean; onToggle: () => void }) {
  const { forecast, estimatedRounds } = calc.duration;
  const total = calc.enemy.hp;
  return (
    <ToolkitCard
      title="Round-by-round forecast"
      collapsible={{ open, onToggle }}
      actions={!open ? <span className="text-xs tabular-nums text-slate-500">{num(estimatedRounds, 1)} rounds to clear</span> : undefined}
    >
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-wide text-slate-500">
            <th className="py-1 pr-2 font-semibold">Round</th>
            <th className="py-1 pr-2 font-semibold">Party damage</th>
            <th className="w-1/2 py-1 pr-2 font-semibold">Enemy HP left</th>
            <th className="py-1" />
          </tr>
        </thead>
        <tbody>
          {forecast.map((row) => (
            <tr key={row.round} className="border-t border-slate-800">
              <td className="py-1.5 pr-2 tabular-nums">{row.round}</td>
              <td className="py-1.5 pr-2 tabular-nums">{num(row.partyDamage)}</td>
              <td className="py-1.5 pr-2">
                <div className="h-1.5 overflow-hidden rounded bg-slate-800">
                  <div className={`h-full ${row.enemyHpLeft > 0 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${total > 0 ? (row.enemyHpLeft / total) * 100 : 0}%` }} />
                </div>
              </td>
              <td className="py-1.5 text-right tabular-nums">{num(row.enemyHpLeft)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ToolkitCard>
  );
}
