import { DamageSource } from "@/lib/encounter/damageContext";
import { DIM_ROW_CARD_CLS } from "@/components/ui/containerStyles";
import { MUTED_LABEL_CLS } from "@/components/ui/typography";
import { DMG_LABELS } from "./damageLabels";
import { num } from "./format";
import { TD, TH } from "./CombatantTable";

const FIGURES = ["standard", "perRound", "opening"] as const;

/**
 * "Where the numbers come from": one table that breaks the three damage
 * figures of a combatant into their sources (the attack routine, Sneak
 * Attack, a spell slot, Action Surge, a breath weapon, legendary actions,
 * the DM's own tweaks), each with one sentence on how it was reached. The
 * rows add up exactly to the figures in the tables above, so any number can
 * be traced to the line that produced it.
 */
export function DamageSources({ sources, count = 1 }: { sources: DamageSource[]; count?: number }) {
  const total = (f: (typeof FIGURES)[number]) => sources.reduce((t, s) => t + s[f], 0);
  return (
    <div className={`${DIM_ROW_CARD_CLS} p-3`}>
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Where the damage numbers come from</h4>
      <ul className={`mb-3 space-y-0.5 ${MUTED_LABEL_CLS}`}>
        {FIGURES.map((f) => (
          <li key={f}>
            <b className="font-semibold text-slate-300">{DMG_LABELS[f].label}</b> — {DMG_LABELS[f].description}
          </li>
        ))}
      </ul>
      {sources.length === 0 ? (
        <p className={MUTED_LABEL_CLS}>No structured damage to break down — set the figures by hand.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead>
              <tr>
                <th className={`${TH} text-left`}>Source</th>
                {FIGURES.map((f) => (
                  <th key={f} className={TH}>
                    {DMG_LABELS[f].label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sources.map((source) => (
                <tr key={source.label} className="border-t border-slate-800 align-top">
                  <td className="px-2 py-1.5 text-left">
                    <div className="font-semibold text-slate-100">
                      {source.label}
                      {source.from && <span className="ml-2 text-[11px] font-normal text-slate-500">from {source.from}</span>}
                    </div>
                    {source.hint && <div className="text-xs text-slate-400">{source.hint}</div>}
                    <div className={MUTED_LABEL_CLS}>{source.detail}</div>
                  </td>
                  {FIGURES.map((f) => (
                    <td key={f} className={`${TD} ${source[f] === 0 ? "text-slate-600" : ""}`}>
                      {source[f] === 0 ? "—" : num(source[f], 1)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-700 font-semibold text-slate-100">
                <td className="px-2 py-1.5 text-left">
                  Total{count > 1 ? ` per creature (×${count} in the table)` : ""}
                </td>
                {FIGURES.map((f) => (
                  <td key={f} className={TD}>
                    {num(total(f), 1)}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className={`mt-2 ${MUTED_LABEL_CLS}`}>Hit chances use the average AC of the other side; a natural 20 always hits, a natural 1 always misses.</p>
    </div>
  );
}
