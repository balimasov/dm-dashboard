import { useEffect, useRef, useState } from "react";
import { Encounter, EncounterAllySetup, EncounterEnemySetup } from "@/lib/types";
import { AllyKind, AllyRow, EncounterCalculation, EnemyRow } from "@/lib/encounter/calculate";
import { Avatar } from "@/components/Avatar";
import { InfoTooltip } from "@/components/InfoTooltip";
import { checkboxCls, TextInput } from "@/components/ui/Field";
import { HintPanel } from "@/components/ui/HintPanel";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { DIM_ROW_CARD_CLS } from "@/components/ui/containerStyles";
import { CombatantInspector } from "./CombatantInspector";
import { CombatantTab } from "./DamageAnalysisBlock";
import { num } from "./format";

/** One row of the roster, whatever the group: the same fields for a character, an NPC, a companion and an enemy stack. */
interface Item {
  id: string;
  group: CombatantTab;
  name: string;
  subtitle: string;
  avatarUrl?: string;
  included: boolean;
  gaps: string[];
  hp: number;
  ac: number;
  /** Average damage per round of one creature. */
  perRound: number;
  /** How many of it — enemies only. */
  count?: number;
  row: AllyRow | EnemyRow;
}

const GROUPS: Array<{ key: CombatantTab; label: string; empty: string }> = [
  { key: "character", label: "Party", empty: "None in this campaign." },
  { key: "npc", label: "NPCs", empty: "None in this campaign." },
  { key: "companion", label: "Companions", empty: "None in this campaign." },
  { key: "enemy", label: "Enemies", empty: "No enemies on the dashboard." },
];

function creatureSubtitle(cr: string | undefined, xp: number | undefined): string {
  return `CR ${cr ?? "—"} · ${num(xp ?? 0)} XP`;
}

function itemsOf(calc: EncounterCalculation): Item[] {
  const allies = calc.allies.map((a): Item => ({
    id: a.id,
    group: a.kind,
    name: a.name,
    subtitle: a.kind === "character" ? a.subtitle : creatureSubtitle(a.cr, a.xp),
    avatarUrl: a.avatarUrl,
    included: a.included,
    gaps: a.gaps,
    hp: a.hp,
    ac: a.ac,
    perRound: a.perRound,
    row: a,
  }));
  const enemies = calc.enemies.map((e): Item => ({
    id: e.id,
    group: "enemy",
    name: e.name,
    subtitle: creatureSubtitle(e.cr, e.xpEach),
    avatarUrl: e.avatarUrl,
    included: e.included,
    gaps: e.gaps,
    hp: e.hpEach,
    ac: e.ac,
    perRound: e.perRound,
    count: e.count,
    row: e,
  }));
  return [...allies, ...enemies];
}

function SelectAll({ checked, indeterminate, onChange, label }: { checked: boolean; indeterminate: boolean; onChange: (checked: boolean) => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return <input ref={ref} type="checkbox" className={checkboxCls} checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />;
}

function PartialData({ gaps }: { gaps: string[] }) {
  if (gaps.length === 0) return null;
  return (
    <InfoTooltip hoverOnly panel={<HintPanel title="Partial data" description={gaps.join(" · ")} />}>
      <span className="ml-1.5 rounded border border-dashed border-amber-500/50 px-1 text-[10px] font-semibold text-amber-300">partial data</span>
    </InfoTooltip>
  );
}

/** A number over its tiny caption — the same four columns on every row. */
function Cell({ value, caption, className = "" }: { value: React.ReactNode; caption: string; className?: string }) {
  return (
    <div className={`text-right leading-tight tabular-nums ${className}`}>
      <div className="text-[13px] font-semibold text-slate-100">{value}</div>
      <div className="text-[10px] text-slate-500">{caption}</div>
    </div>
  );
}

/** Columns shared by the group header, every row and the footer: tick, avatar, name, count, HP, damage, AC. */
const ROW_GRID = "grid grid-cols-[18px_28px_minmax(0,1fr)_84px_34px_40px_30px] items-center gap-x-2";

/**
 * The Combatants section: one list of everyone who might be in the fight (grouped Party, NPCs, Companions, Enemies, with a text filter on
 * top) and, beside it, the inspector of the selected combatant. On a narrow panel the two take turns: the list, then the inspector
 * with a "← List" button. Everything changes the encounter's *draft* only.
 */
export function CombatantsView({
  draft,
  calc,
  selectedId,
  onSelect,
  onAlly,
  onEnemy,
  onToggleAllAllies,
  onToggleAllEnemies,
  onResetAlly,
  onResetEnemy,
  onOpenCard,
}: {
  draft: Encounter;
  calc: EncounterCalculation;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onAlly: (id: string, changes: Partial<EncounterAllySetup>) => void;
  onEnemy: (id: string, changes: Partial<EncounterEnemySetup>) => void;
  onToggleAllAllies: (kind: AllyKind, included: boolean) => void;
  onToggleAllEnemies: (included: boolean) => void;
  onResetAlly: (id: string) => void;
  onResetEnemy: (id: string) => void;
  /** Opens the real character/creature card — `character` for the Party group, `creature` for everyone else. */
  onOpenCard: (kind: "character" | "creature", id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const items = itemsOf(calc);
  const needle = query.trim().toLowerCase();
  const visible = (item: Item) => !needle || `${item.name} ${item.subtitle}`.toLowerCase().includes(needle);
  const selected = items.find((i) => i.id === selectedId);
  const counted = items.filter((i) => i.included);
  const sum = (pick: (i: Item) => number) => counted.reduce((t, i) => t + pick(i) * (i.count ?? 1), 0);
  const toggleAll = (group: CombatantTab, included: boolean) => (group === "enemy" ? onToggleAllEnemies(included) : onToggleAllAllies(group, included));
  const toggleOne = (item: Item, included: boolean) => (item.group === "enemy" ? onEnemy(item.id, { included }) : onAlly(item.id, { included }));

  return (
    <div className="flex flex-col gap-3 @3xl:grid @3xl:grid-cols-[minmax(360px,420px)_minmax(0,1fr)] @3xl:items-start">
      <div className={`${DIM_ROW_CARD_CLS} p-3 ${selected ? "hidden @3xl:block" : ""}`}>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Who fights</h4>
          <span className="text-xs text-slate-500">
            {calc.allies.filter((a) => a.kind === "character" && a.included).length} players · {calc.enemy.creatures} enemies
          </span>
        </div>
        <TextInput type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by name…" aria-label="Filter combatants" className="mb-2 w-full" />
        {GROUPS.map((group) => {
          const all = items.filter((i) => i.group === group.key);
          const shown = all.filter(visible);
          if (needle && shown.length === 0) return null;
          const on = all.filter((i) => i.included).length;
          return (
            <div key={group.key} className="mt-3 first:mt-0">
              <div className={`${ROW_GRID} px-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500`}>
                <SelectAll label={`Count all ${group.label}`} checked={all.length > 0 && on === all.length} indeterminate={on > 0 && on < all.length} onChange={(included) => toggleAll(group.key, included)} />
                <span className="col-span-5">{group.label}</span>
                <span className="text-right tabular-nums">
                  {on}/{all.length}
                </span>
              </div>
              {shown.length === 0 && <p className="px-1 py-2 text-sm text-slate-600">{group.empty}</p>}
              {shown.map((item) => (
                <div
                  key={item.id}
                  id={`enc-row-${item.id}`}
                  role="button"
                  tabIndex={0}
                  aria-pressed={item.id === selectedId}
                  onClick={() => onSelect(item.id === selectedId ? null : item.id)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      onSelect(item.id === selectedId ? null : item.id);
                    }
                  }}
                  className={`${ROW_GRID} cursor-pointer rounded-md border-t border-slate-800 px-1 py-1.5 hover:bg-amber-500/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 ${item.id === selectedId ? "bg-amber-500/10 shadow-[inset_2px_0_0_theme(colors.amber.500)]" : ""}`}
                >
                  <input type="checkbox" className={checkboxCls} checked={item.included} onClick={(e) => e.stopPropagation()} onChange={(e) => toggleOne(item, e.target.checked)} aria-label={`Count ${item.name}`} />
                  <Avatar src={item.avatarUrl} label={item.name} size="xs" />
                  <div className={`min-w-0 ${item.included ? "" : "opacity-45"}`}>
                    <div className="truncate text-sm font-semibold text-slate-100" title={item.name}>
                      {item.name}
                      <PartialData gaps={item.gaps} />
                    </div>
                    <div className="truncate text-xs text-slate-500">{item.subtitle}</div>
                  </div>
                  <div className="justify-self-end" onClick={(e) => e.stopPropagation()}>
                    {item.count !== undefined && <NumberStepper value={item.count} min={1} max={50} label={`${item.name} count`} onChange={(count) => onEnemy(item.id, { count })} />}
                  </div>
                  <Cell className={item.included ? "" : "opacity-45"} value={num(item.hp)} caption="HP" />
                  <Cell className={item.included ? "" : "opacity-45"} value={num(item.perRound, 1)} caption="dmg" />
                  <Cell className={item.included ? "" : "opacity-45"} value={item.ac} caption="AC" />
                </div>
              ))}
            </div>
          );
        })}
        {needle && items.every((i) => !visible(i)) && <p className="py-3 text-sm text-slate-600">Nobody matches “{query}”.</p>}
        <div className="mt-2 flex justify-between border-t border-slate-700 pt-2 text-xs text-slate-400">
          <span>Counted ({counted.reduce((t, i) => t + (i.count ?? 1), 0)})</span>
          <span className="tabular-nums">
            {num(sum((i) => i.hp))} HP · {num(sum((i) => i.perRound), 1)} dmg
          </span>
        </div>
      </div>

      <div className={`min-w-0 ${selected ? "" : "hidden @3xl:block"}`}>
        {selected ? (
          <CombatantInspector
            row={selected.group === "enemy" ? { type: "enemy", ...(selected.row as EnemyRow) } : { type: "ally", ...(selected.row as AllyRow) }}
            draft={draft}
            armorClass={selected.group === "enemy" ? calc.party.averageAc : calc.enemy.averageAc}
            onAlly={onAlly}
            onEnemy={onEnemy}
            onResetAlly={onResetAlly}
            onResetEnemy={onResetEnemy}
            onOpenCard={() => onOpenCard(selected.group === "character" ? "character" : "creature", selected.id)}
            onClose={() => onSelect(null)}
          />
        ) : (
          <p className="rounded-xl border border-dashed border-slate-800 px-4 py-8 text-center text-sm text-slate-600">Pick someone in the list to see their damage sources and adjust their attack.</p>
        )}
      </div>
    </div>
  );
}
