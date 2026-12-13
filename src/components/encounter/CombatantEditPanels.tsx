import { AttackRoutineOverride, EncounterAllySetup, EncounterEnemySetup } from "@/lib/types";
import { AllyRow, EnemyRow } from "@/lib/encounter/calculate";
import { CR_OPTIONS } from "@/lib/encounter/xpBudget";
import { Button } from "@/components/ui/Button";
import { checkboxCls, inputCls } from "@/components/ui/Field";
import { NumberInput } from "@/components/NumberInput";
import type { CoverageReport } from "@/lib/encounter/coverage";
import { DamageSources } from "./DamageSources";
import { DprBreakdown } from "./DprBreakdown";

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-wide text-slate-500">{label}</span>
      {children}
    </label>
  );
}

/** What the figure leaves out, as a card of its own under the table — one line per reason, so a DM can see what to correct by hand. */
function Gaps({ gaps, coverage }: { gaps: string[]; coverage?: CoverageReport }) {
  if (gaps.length === 0 && !coverage) return null;
  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
      {gaps.length > 0 && (
        <>
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-400">Not counted</h4>
          <ul className="space-y-0.5 text-xs text-amber-200">
            {gaps.map((gap) => (
              <li key={gap}>{gap.replace(/^Not counted — /, "")}</li>
            ))}
          </ul>
        </>
      )}
      <Coverage coverage={coverage} />
    </div>
  );
}


/** How many of the sheet's features the engine understands — so a DM sees at a glance how complete the figure is. */
function Coverage({ coverage }: { coverage: CoverageReport | undefined }) {
  if (!coverage || coverage.total === 0) return null;
  const understood = coverage.counted + coverage.ignored + coverage.noDamage + coverage.notCounted;
  const pending = coverage.active.length + coverage.unknown.length;
  return (
    <p className="text-xs text-slate-500">
      Abilities understood: {understood} of {coverage.total} ({coverage.counted} counted in the damage
      {coverage.notCounted > 0 ? `, ${coverage.notCounted} known but not forecastable` : ""}
      {pending > 0 ? `, ${pending} not classified yet` : ""}).
      {coverage.unknown.length > 0 && ` Unclassified: ${coverage.unknown.slice(0, 5).join(", ")}${coverage.unknown.length > 5 ? ` and ${coverage.unknown.length - 5} more` : ""}.`}
    </p>
  );
}

/** Manual corrections for a character, NPC or companion: the per-round / opening figures at full resources, and the attack routine. */
export function AllyEditPanel({
  row,
  setup,
  armorClass,
  onChange,
  onReset,
}: {
  row: AllyRow;
  setup: EncounterAllySetup;
  /** Average AC of the counted enemies — what the breakdown's "auto" target AC is. */
  armorClass: number;
  onChange: (changes: Partial<EncounterAllySetup>) => void;
  onReset: () => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        {row.overridden && (
          <>
            <Button variant="ghost" className="px-2 py-1 text-xs" onClick={onReset}>
              Reset to auto
            </Button>
            <span className="rounded border border-dashed border-amber-500/50 px-1.5 text-[10px] font-semibold text-amber-300">manual</span>
          </>
        )}
      </div>
      <Gaps gaps={row.gaps} coverage={row.coverage} />
      <DamageSources sources={row.sources} ledger={row.ledger} character={row.character} creature={row.creature} />
      <DprBreakdown routine={row.routine} autoArmorClass={armorClass} override={setup.attack} onOverride={(attack: AttackRoutineOverride | undefined) => onChange({ attack })} />
    </div>
  );
}

/** Changes to one enemy inside this encounter — its own stat block is never written. */
export function EnemyEditPanel({
  row,
  setup,
  armorClass,
  onChange,
  onReset,
}: {
  row: EnemyRow;
  setup: EncounterEnemySetup;
  /** Average AC of the counted party — the breakdown's "auto" target AC. */
  armorClass: number;
  onChange: (changes: Partial<EncounterEnemySetup>) => void;
  onReset: () => void;
}) {
  const baseCr = row.crChanged ? undefined : row.cr;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Labeled label={row.crChanged ? "CR (changed)" : "CR"}>
          <select
            value={row.cr ?? ""}
            onChange={(e) => onChange({ crOverride: e.target.value === baseCr ? undefined : e.target.value, xpOverride: undefined })}
            className={inputCls}
            aria-label="Challenge rating"
          >
            {row.cr === undefined && <option value="">—</option>}
            {CR_OPTIONS.map((cr) => (
              <option key={cr} value={cr}>
                {cr}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled label={row.xpSource === "override" ? "XP each (this fight)" : "XP each"}>
          <NumberInput value={row.xpEach} min={0} max={1000000} className={`${inputCls} w-24`} onChange={(xpOverride) => onChange({ xpOverride })} />
        </Labeled>
        <Labeled label="HP %">
          <NumberInput value={setup.hpPercent} min={1} max={1000} className={`${inputCls} w-20`} onChange={(hpPercent) => onChange({ hpPercent })} />
        </Labeled>
        <Labeled label="AC change">
          <NumberInput value={setup.acDelta} min={-30} max={30} className={`${inputCls} w-20`} onChange={(acDelta) => onChange({ acDelta })} />
        </Labeled>
        {row.creature.traits.some((t) => t.group === "lair") && (
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" className={checkboxCls} checked={Boolean(setup.inLair)} onChange={(e) => onChange({ inLair: e.target.checked })} />
            Fights in its lair
          </label>
        )}
        <Labeled label="Damage %">
          <NumberInput value={Math.round(setup.damageMultiplier * 100)} min={0} max={1000} className={`${inputCls} w-20`} onChange={(percent) => onChange({ damageMultiplier: percent / 100 })} />
        </Labeled>
        {row.modified && (
          <Button variant="ghost" className="px-2 py-1 text-xs" onClick={onReset}>
            Reset to original
          </Button>
        )}
      </div>
      {row.xpMissing && row.xpSource !== "override" && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-1.5 text-sm text-amber-200">
          {row.xpSource === "none" ? "This stat block has no XP and no CR, so it counts as 0 XP. Add its Experience Points on the card." : "This stat block has no XP of its own, so the CR table is used. Add its Experience Points on the card."}
        </p>
      )}
      {row.statsModified && !row.crChanged && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-1.5 text-sm text-amber-200">Combat stats changed but CR and XP did not. If the creature is now truly stronger or weaker, re-rate its CR above.</p>
      )}
      {row.crChanged && <p className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-1.5 text-sm text-amber-200">CR changed: this affects the XP budget only. The creature is not stronger.</p>}
      <Gaps gaps={row.gaps} />
      <DamageSources sources={row.sources} count={row.count} creature={row.creature} ledger={row.ledger} />
      <DprBreakdown routine={row.routine} autoArmorClass={armorClass} override={setup.attack} onOverride={(attack) => onChange({ attack })} />
    </div>
  );
}
