import { Fragment, useEffect, useRef } from "react";
import { Avatar } from "@/components/Avatar";
import { InfoTooltip } from "@/components/InfoTooltip";
import { HintPanel } from "@/components/ui/HintPanel";
import { IconButton } from "@/components/ui/IconButton";
import { PencilIcon } from "@/components/ui/icons";
import { checkboxCls } from "@/components/ui/Field";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { AllyRow, EnemyRow } from "@/lib/encounter/calculate";
import { DMG_LABELS } from "./damageLabels";
import { InfoLabel } from "./InfoLabel";
import { num } from "./format";

export const TH = "px-2 pb-1.5 text-right text-[10px] font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap";
/** The header of a text column: `TH` is right-aligned for numbers, and a second `text-left` class would lose to its `text-right`, so the left variant is its own string. */
export const TH_LEFT = TH.replace("text-right", "text-left");
export const TD = "px-2 py-1.5 text-right tabular-nums";

function PartialData({ gaps }: { gaps: string[] }) {
  if (gaps.length === 0) return null;
  return (
    <InfoTooltip hoverOnly panel={<HintPanel title="Partial data" description={gaps.join(" · ")} />}>
      <span className="ml-1.5 rounded border border-dashed border-amber-500/50 px-1 text-[10px] font-semibold text-amber-300">partial data</span>
    </InfoTooltip>
  );
}

function SelectAll({ checked, indeterminate, onChange, label }: { checked: boolean; indeterminate: boolean; onChange: (checked: boolean) => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <label className="flex cursor-pointer items-center gap-2">
      <input ref={ref} type="checkbox" className={checkboxCls} checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label="Count all" />
      {label}
    </label>
  );
}

/** The combatant's name, opening its real card (details modal) on click. */
function CardLink({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} title="Open card" className="rounded text-left hover:text-sky-300 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600">
      {name}
    </button>
  );
}

function EditButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <IconButton tone={open ? "accent" : "muted"} onClick={onClick} aria-label={open ? "Close editor" : "Edit"} aria-pressed={open} title={open ? "Close editor" : "Edit"}>
      <PencilIcon className="h-4 w-4" />
    </IconButton>
  );
}

function Resources({ percent }: { percent: number }) {
  const tone = percent > 66 ? "bg-emerald-500" : percent > 33 ? "bg-amber-500" : "bg-red-500";
  return (
    <div className="min-w-[96px]">
      <div className="text-xs tabular-nums text-slate-500">{percent}%</div>
      <div className="h-1.5 overflow-hidden rounded bg-slate-800">
        <div className={`h-full ${tone}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** Party, NPCs or Companions — one row per character/creature, the same columns for all three. */
export function AllyTable({
  label,
  rows,
  editingId,
  renderEditor,
  onToggle,
  onToggleAll,
  onEdit,
  onOpenCard,
  creatureColumns = false,
}: {
  label: string;
  rows: AllyRow[];
  editingId: string | null;
  renderEditor: (row: AllyRow) => React.ReactNode;
  onToggle: (id: string, included: boolean) => void;
  onToggleAll: (included: boolean) => void;
  onEdit: (id: string) => void;
  onOpenCard: (id: string) => void;
  /** NPCs and companions have a stat block, so they show CR and XP like enemies do; player characters do not. */
  creatureColumns?: boolean;
}) {
  const counted = rows.filter((r) => r.included);
  const columns = creatureColumns ? 10 : 8;
  const sum = (pick: (r: AllyRow) => number) => counted.reduce((t, r) => t + pick(r), 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-[13px]">
        <thead>
          <tr>
            <th className={TH_LEFT}>
              <SelectAll label={label} checked={rows.length > 0 && counted.length === rows.length} indeterminate={counted.length > 0 && counted.length < rows.length} onChange={onToggleAll} />
            </th>
            {creatureColumns && <th className={TH}>CR</th>}
            {creatureColumns && <th className={TH}>XP</th>}
            <th className={TH}>HP</th>
            <th className={TH}>AC</th>
            <th className={TH}><InfoLabel label={DMG_LABELS.standard.label} description={DMG_LABELS.standard.description} /></th>
            <th className={TH}><InfoLabel label={DMG_LABELS.perRound.label} description={DMG_LABELS.perRound.description} /></th>
            <th className={TH}><InfoLabel label={DMG_LABELS.opening.label} description={DMG_LABELS.opening.description} /></th>
            <th className={TH_LEFT}>Resources</th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns} className="px-2 py-3 text-sm text-slate-600">None in this campaign.</td>
            </tr>
          )}
          {rows.map((row) => (
            <Fragment key={row.id}>
              <tr id={`enc-row-${row.id}`} className="border-t border-slate-800">
                <td className="px-2 py-1.5">
                  <div className={`flex items-center gap-2 ${row.included ? "" : "opacity-45"}`}>
                    <input type="checkbox" className={checkboxCls} checked={row.included} onChange={(e) => onToggle(row.id, e.target.checked)} aria-label={`Count ${row.name}`} />
                    <Avatar src={row.avatarUrl} label={row.name} size="xs" />
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-100">
                        <CardLink name={row.name} onOpen={() => onOpenCard(row.id)} />
                        <PartialData gaps={row.gaps} />
                      </div>
                      <div className="truncate text-xs text-slate-500">{row.subtitle}</div>
                    </div>
                  </div>
                </td>
                {creatureColumns && <td className={`${TD} ${row.included ? "" : "opacity-45"}`}>{row.cr ?? "—"}</td>}
                {creatureColumns && <td className={`${TD} ${row.included ? "" : "opacity-45"}`}>{num(row.xp ?? 0)}</td>}
                <td className={`${TD} ${row.included ? "" : "opacity-45"}`}>{row.hp}/{row.maxHp}</td>
                <td className={`${TD} ${row.included ? "" : "opacity-45"}`}>{row.ac}</td>
                <td className={`${TD} ${row.included ? "" : "opacity-45"}`}>{num(row.standard, 1)}</td>
                <td className={`${TD} ${row.included ? "" : "opacity-45"}`}>{num(row.perRound, 1)}</td>
                <td className={`${TD} ${row.included ? "" : "opacity-45"}`}>{num(row.opening, 1)}</td>
                <td className={`px-2 py-1.5 ${row.included ? "" : "opacity-45"}`}><Resources percent={row.resourcePercent} /></td>
                <td className="px-1"><EditButton open={editingId === row.id} onClick={() => onEdit(row.id)} /></td>
              </tr>
              {editingId === row.id && (
                <tr>
                  <td colSpan={columns} className="bg-slate-950/40 px-2 py-3">
                    <EditorFrame name={row.name} onClose={() => onEdit(row.id)} onOpenCard={() => onOpenCard(row.id)}>{renderEditor(row)}</EditorFrame>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-700 font-semibold text-slate-100">
            <td className="px-2 py-1.5 text-left">Counted ({counted.length})</td>
            {creatureColumns && <td />}
            {creatureColumns && <td className={TD}>{num(sum((r) => r.xp ?? 0))}</td>}
            <td className={TD}>{num(sum((r) => r.hp))}/{num(sum((r) => r.maxHp))}</td>
            <td className={TD}>{counted.length ? num(sum((r) => r.ac) / counted.length, 1) : "—"}</td>
            <td className={TD}>{num(sum((r) => r.standard), 1)}</td>
            <td className={TD}>{num(sum((r) => r.perRound), 1)}</td>
            <td className={TD}>{num(sum((r) => r.opening), 1)}</td>
            <td />
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function EditorFrame({ name, onClose, onOpenCard, children }: { name: string; onClose: () => void; onOpenCard: () => void; children: React.ReactNode }) {
  return (
    <div className="@container space-y-3">
      <div className="flex items-center justify-between gap-2">
        <b className="text-sm text-slate-100">Editing {name}</b>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onOpenCard} className="rounded-lg border border-slate-700 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600">
            Open card
          </button>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-700 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600">
            Done
          </button>
        </div>
      </div>
      {children}
      <div className="flex justify-end">
        <button type="button" onClick={onClose} className="rounded-lg border border-slate-700 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600">
          Done
        </button>
      </div>
    </div>
  );
}

/** The enemy table — the same base columns as the party tables, plus Count, CR and XP. */
export function EnemyTable({
  rows,
  editingId,
  renderEditor,
  onToggle,
  onToggleAll,
  onCount,
  onEdit,
  onOpenCard,
}: {
  rows: EnemyRow[];
  editingId: string | null;
  renderEditor: (row: EnemyRow) => React.ReactNode;
  onToggle: (id: string, included: boolean) => void;
  onToggleAll: (included: boolean) => void;
  onCount: (id: string, count: number) => void;
  onEdit: (id: string) => void;
  onOpenCard: (id: string) => void;
}) {
  const counted = rows.filter((r) => r.included);
  const creatures = counted.reduce((t, r) => t + r.count, 0);
  const sum = (pick: (r: EnemyRow) => number) => counted.reduce((t, r) => t + pick(r) * r.count, 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-[13px]">
        <thead>
          <tr>
            <th className={TH_LEFT}>
              <SelectAll label="Creature" checked={rows.length > 0 && counted.length === rows.length} indeterminate={counted.length > 0 && counted.length < rows.length} onChange={onToggleAll} />
            </th>
            <th className={TH}>Count</th>
            <th className={TH}>CR</th>
            <th className={TH}>XP</th>
            <th className={TH}>HP</th>
            <th className={TH}>AC</th>
            <th className={TH}><InfoLabel label={DMG_LABELS.standard.label} description={DMG_LABELS.standard.description} /></th>
            <th className={TH}><InfoLabel label={DMG_LABELS.perRound.label} description={DMG_LABELS.perRound.description} /></th>
            <th className={TH}><InfoLabel label={DMG_LABELS.opening.label} description={DMG_LABELS.opening.description} /></th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={10} className="px-2 py-3 text-sm text-slate-600">No enemies on the dashboard.</td>
            </tr>
          )}
          {rows.map((row) => {
            const dim = row.included ? "" : "opacity-45";
            return (
              <Fragment key={row.id}>
                <tr id={`enc-row-${row.id}`} className="border-t border-slate-800">
                  <td className="px-2 py-1.5">
                    <div className={`flex items-center gap-2 ${dim}`}>
                      <input type="checkbox" className={checkboxCls} checked={row.included} onChange={(e) => onToggle(row.id, e.target.checked)} aria-label={`Count ${row.name}`} />
                      <Avatar src={row.avatarUrl} label={row.name} size="xs" />
                      <span className="truncate font-semibold text-slate-100">
                        <CardLink name={row.name} onOpen={() => onOpenCard(row.id)} />
                        {row.legendary && <span className="ml-1.5 rounded border border-pink-500/50 bg-pink-500/10 px-1 text-[10px] font-semibold text-pink-300">Legendary</span>}
                        <PartialData gaps={row.gaps} />
                      </span>
                    </div>
                  </td>
                  <td className="px-2 py-1 text-right"><NumberStepper value={row.count} min={1} max={50} label={`${row.name} count`} onChange={(count) => onCount(row.id, count)} /></td>
                  <td className={`${TD} ${dim} ${row.crChanged ? "text-amber-400" : ""}`}>{row.cr ?? "—"}</td>
                  <td className={`${TD} ${dim}`}>{num(row.xpEach * row.count)}</td>
                  <td className={`${TD} ${dim}`}>{num(row.hpEach * row.count)}</td>
                  <td className={`${TD} ${dim}`}>{row.ac}</td>
                  <td className={`${TD} ${dim}`}>{num(row.standard * row.count, 1)}</td>
                  <td className={`${TD} ${dim}`}>{num(row.perRound * row.count, 1)}</td>
                  <td className={`${TD} ${dim}`}>{num(row.opening * row.count, 1)}</td>
                  <td className="px-1"><EditButton open={editingId === row.id} onClick={() => onEdit(row.id)} /></td>
                </tr>
                {editingId === row.id && (
                  <tr>
                    <td colSpan={10} className="bg-slate-950/40 px-2 py-3">
                      <EditorFrame name={row.name} onClose={() => onEdit(row.id)} onOpenCard={() => onOpenCard(row.id)}>{renderEditor(row)}</EditorFrame>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-700 font-semibold text-slate-100">
            <td className="px-2 py-1.5 text-left">Counted</td>
            <td className={TD}>{creatures}</td>
            <td />
            <td className={TD}>{num(sum((r) => r.xpEach))}</td>
            <td className={TD}>{num(sum((r) => r.hpEach))}</td>
            <td className={TD}>{creatures ? num(counted.reduce((t, r) => t + r.ac * r.count, 0) / creatures, 1) : "—"}</td>
            <td className={TD}>{num(sum((r) => r.standard), 1)}</td>
            <td className={TD}>{num(sum((r) => r.perRound), 1)}</td>
            <td className={TD}>{num(sum((r) => r.opening), 1)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
