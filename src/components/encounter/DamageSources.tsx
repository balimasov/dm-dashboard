import { ActionKind, DamageSource, TurnLedger } from "@/lib/encounter/damageContext";
import { MetaBadge } from "@/components/ui/MetaBadge";
import { CHIP_TONE_CLASSES } from "@/components/ui/chipTones";
import { DIM_ROW_CARD_CLS } from "@/components/ui/containerStyles";
import { MUTED_LABEL_CLS } from "@/components/ui/typography";
import { DMG_LABELS } from "./damageLabels";
import { num } from "./format";
import { TD, TH } from "./CombatantTable";

const FIGURES = ["standard", "perRound", "opening"] as const;

/** What a source of damage costs in a turn — the label, its colour, and the plain-words meaning shown on hover. */
const ECONOMY: Record<ActionKind, { label: string; tone: keyof typeof CHIP_TONE_CLASSES; meaning: string }> = {
  action: { label: "Action", tone: "emerald", meaning: "Uses the turn's action: a weapon attack or a spell cast. A creature has one per turn." },
  bonus: { label: "Bonus action", tone: "gold", meaning: "Uses the turn's bonus action. A creature has only one per turn, so no round should list two." },
  reaction: { label: "Reaction", tone: "rose", meaning: "Uses the reaction, which comes back at the start of the creature's own turn — one per round, on someone else's turn." },
  free: { label: "Free", tone: "neutral", meaning: "Costs nothing: it rides on an attack that is made anyway (a hit adds the damage)." },
  legendary: { label: "Legendary", tone: "cyan", meaning: "A legendary action, spent between other creatures' turns." },
};

function EconomyBadge({ economy }: { economy: ActionKind }) {
  const e = ECONOMY[economy];
  return <MetaBadge label={e.label} panel={e.meaning} colorClassName={CHIP_TONE_CLASSES[e.tone]} />;
}

/** One line per round of what the character spends — a round that lists two bonus actions is a bug in the data. */
function TurnLedgerBlock({ ledger }: { ledger: TurnLedger[] }) {
  const rows = ledger.slice(0, 3);
  return (
    <div className="mt-3 border-t border-slate-800 pt-2">
      <h5 className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">Action economy per round</h5>
      <ul className={`space-y-0.5 ${MUTED_LABEL_CLS}`}>
        {rows.map((turn, r) => (
          <li key={r}>
            <b className="font-semibold text-slate-300">Round {r + 1}</b> — Action: {turn.action.join(" + ") || "—"} · Bonus action: {turn.bonus.join(" + ") || "—"} · Reaction: {turn.reaction.join(" + ") || "—"}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * "Where the numbers come from": one table that breaks the three damage
 * figures of a combatant into their sources (the attack routine, Sneak
 * Attack, a spell slot, Action Surge, a breath weapon, legendary actions,
 * the DM's own tweaks), each with one sentence on how it was reached. The
 * rows add up exactly to the figures in the tables above, so any number can
 * be traced to the line that produced it.
 */
export function DamageSources({ sources, count = 1, ledger }: { sources: DamageSource[]; count?: number; ledger?: TurnLedger[] }) {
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
                      {source.economy && (
                        <span className="ml-2 inline-block align-middle">
                          <EconomyBadge economy={source.economy} />
                        </span>
                      )}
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
      {ledger && ledger.length > 0 && <TurnLedgerBlock ledger={ledger} />}
      <p className={`mt-2 ${MUTED_LABEL_CLS}`}>Hit chances use the average AC of the other side; a natural 20 always hits, a natural 1 always misses.</p>
    </div>
  );
}
