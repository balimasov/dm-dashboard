import { Encounter, EncounterAllySetup, EncounterEnemySetup } from "@/lib/types";
import { AllyRow, EnemyRow } from "@/lib/encounter/calculate";
import type { CoverageReport } from "@/lib/encounter/coverage";
import { allySetupFor, enemySetupFor } from "@/lib/encounter/encounterDefaults";
import { CR_OPTIONS } from "@/lib/encounter/xpBudget";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/ui/Button";
import { checkboxCls, inputCls } from "@/components/ui/Field";
import { DIM_ROW_CARD_CLS } from "@/components/ui/containerStyles";
import { NumberInput } from "@/components/NumberInput";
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

const WARNING_CLS = "rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-1.5 text-sm text-amber-200";

/** One titled block of the inspector: its content starts at the block's own left edge, with no card nested inside. */
function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={`${DIM_ROW_CARD_CLS} space-y-3 p-3`}>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h4>
      {children}
    </section>
  );
}

/** What the figure leaves out — one line per reason, so a DM can see what to correct by hand — and how much of the sheet the engine understood. */
function NotCounted({ gaps, coverage }: { gaps: string[]; coverage?: CoverageReport }) {
  const understood = coverage ? coverage.counted + coverage.ignored + coverage.noDamage + coverage.notCounted : 0;
  const pending = coverage ? coverage.active.length + coverage.unknown.length : 0;
  if (gaps.length === 0 && (!coverage || coverage.total === 0)) return null;
  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
      {gaps.length > 0 && (
        <>
          <h5 className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-400">Not counted</h5>
          <ul className="space-y-0.5 text-xs text-amber-200">
            {gaps.map((gap) => (
              <li key={gap}>{gap.replace(/^Not counted — /, "")}</li>
            ))}
          </ul>
        </>
      )}
      {coverage && coverage.total > 0 && (
        <p className="text-xs text-slate-500">
          Abilities understood: {understood} of {coverage.total} ({coverage.counted} counted in the damage
          {coverage.notCounted > 0 ? `, ${coverage.notCounted} known but not forecastable` : ""}
          {pending > 0 ? `, ${pending} not classified yet` : ""}).
          {coverage.unknown.length > 0 && ` Unclassified: ${coverage.unknown.slice(0, 5).join(", ")}${coverage.unknown.length > 5 ? ` and ${coverage.unknown.length - 5} more` : ""}.`}
        </p>
      )}
    </div>
  );
}

type InspectorRow = ({ type: "ally" } & AllyRow) | ({ type: "enemy" } & EnemyRow);

/** The creature-only controls of Adjust: the stat block's rating and XP for this fight, and whether it fights in its lair. */
function CreatureFields({ row, setup, onChange }: { row: EnemyRow; setup: EncounterEnemySetup; onChange: (changes: Partial<EncounterEnemySetup>) => void }) {
  const baseCr = row.crChanged ? undefined : row.cr;
  return (
    <>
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
        {row.creature.traits.some((t) => t.group === "lair") && (
          <label className="flex items-center gap-2 pb-1.5 text-sm text-slate-300">
            <input type="checkbox" className={checkboxCls} checked={Boolean(setup.inLair)} onChange={(e) => onChange({ inLair: e.target.checked })} />
            Fights in its lair
          </label>
        )}
      </div>
      {row.xpMissing && row.xpSource !== "override" && (
        <p className={WARNING_CLS}>
          {row.xpSource === "none" ? "This stat block has no XP and no CR, so it counts as 0 XP. Add its Experience Points on the card." : "This stat block has no XP of its own, so the CR table is used. Add its Experience Points on the card."}
        </p>
      )}
      {row.statsModified && !row.crChanged && <p className={WARNING_CLS}>Combat stats changed but CR and XP did not. If the creature is now truly stronger or weaker, re-rate its CR above.</p>}
      {row.crChanged && <p className={WARNING_CLS}>CR changed: this affects the XP budget only. The creature is not stronger.</p>}
    </>
  );
}

/**
 * The details of one combatant, beside the roster: where its damage numbers come from, and the corrections a DM can make. Two blocks
 * one after another (no tabs) — Damage sources, then Adjust. Everything here changes the encounter's *draft* only.
 */
export function CombatantInspector({
  row,
  draft,
  armorClass,
  onAlly,
  onEnemy,
  onResetAlly,
  onResetEnemy,
  onOpenCard,
  onClose,
}: {
  row: InspectorRow;
  draft: Encounter;
  /** Average AC of the other side — the breakdown's "auto" target AC. */
  armorClass: number;
  onAlly: (id: string, changes: Partial<EncounterAllySetup>) => void;
  onEnemy: (id: string, changes: Partial<EncounterEnemySetup>) => void;
  onResetAlly: (id: string) => void;
  onResetEnemy: (id: string) => void;
  onOpenCard: () => void;
  onClose: () => void;
}) {
  const enemy = row.type === "enemy";
  const allySetup = enemy ? undefined : allySetupFor(draft, row.id);
  const enemySetup = enemy ? enemySetupFor(draft, row.id) : undefined;
  const changed = enemy ? row.modified : row.overridden;
  const subtitle = enemy ? undefined : row.subtitle;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2.5">
        <Avatar src={row.avatarUrl} label={row.name} size="xs" />
        <div className="min-w-0">
          <div className="truncate font-semibold text-slate-100">{row.name}</div>
          {subtitle && <div className="truncate text-xs text-slate-500">{subtitle}</div>}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button type="button" onClick={onOpenCard} className="rounded-lg border border-slate-700 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600">
            Open card
          </button>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-700 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600">
            <span className="@3xl:hidden">← List</span>
            <span className="hidden @3xl:inline">Close</span>
          </button>
        </div>
      </div>

      <Block title="Damage sources">
        <NotCounted gaps={row.gaps} coverage={row.coverage} />
        <DamageSources sources={row.sources} character={enemy ? undefined : row.character} creature={row.creature} />
      </Block>

      <Block title="Adjust">
        {enemy && enemySetup && <CreatureFields row={row} setup={enemySetup} onChange={(changes) => onEnemy(row.id, changes)} />}
        <DprBreakdown
          routine={row.routine}
          autoArmorClass={armorClass}
          override={(enemy ? enemySetup : allySetup)?.attack}
          onOverride={(attack) => (enemy ? onEnemy(row.id, { attack }) : onAlly(row.id, { attack }))}
        />
        {changed && (
          <div>
            <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => (enemy ? onResetEnemy(row.id) : onResetAlly(row.id))}>
              Reset to auto
            </Button>
          </div>
        )}
      </Block>
    </div>
  );
}
