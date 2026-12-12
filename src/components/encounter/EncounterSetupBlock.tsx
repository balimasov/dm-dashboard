import { Encounter, EncounterAllySetup, EncounterEnemySetup, EncounterResourceMode } from "@/lib/types";
import { AllyKind, EncounterCalculation } from "@/lib/encounter/calculate";
import { allySetupFor, enemySetupFor } from "@/lib/encounter/encounterDefaults";
import { InfoTooltip } from "@/components/InfoTooltip";
import { checkboxCls } from "@/components/ui/Field";
import { HintPanel } from "@/components/ui/HintPanel";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { TabDef } from "@/components/ui/TabBar";
import { TabStrip } from "@/components/ui/TabStrip";
import { ToolkitCard } from "@/components/ui/ToolkitCard";
import { AllyEditPanel, EnemyEditPanel } from "./CombatantEditPanels";
import { AllyTable, EnemyTable } from "./CombatantTable";
import { CombatantTab } from "./DamageAnalysisBlock";
import { InfoLabel } from "./InfoLabel";

const RESOURCE_OPTIONS: Array<{ value: EncounterResourceMode; label: string }> = [
  { value: "rested", label: "Fully rested" },
  { value: "current", label: "Current" },
];

const TAB_LABELS: Record<CombatantTab, string> = { character: "Party", npc: "NPCs", companion: "Companions", enemy: "Enemies" };
const TAB_ORDER: CombatantTab[] = ["character", "npc", "companion", "enemy"];

/**
 * Encounter setup — the fight-wide settings (resource state, target rounds)
 * and who is in it: one table per group, each with a counted/not-counted
 * switch per row and a select-all in the header. Everything here changes
 * the *draft* only; nothing touches a sheet or a stat block.
 */
export function EncounterSetupBlock({
  draft,
  calc,
  tab,
  onTab,
  editingId,
  onEdit,
  onPatch,
  onAlly,
  onEnemy,
  onToggleAllAllies,
  onToggleAllEnemies,
  onResetAlly,
  onResetEnemy,
  onOpenCard,
  open,
  onToggle,
}: {
  draft: Encounter;
  calc: EncounterCalculation;
  tab: CombatantTab;
  onTab: (tab: CombatantTab) => void;
  editingId: string | null;
  onEdit: (id: string | null) => void;
  onPatch: (changes: Partial<Encounter>) => void;
  onAlly: (id: string, changes: Partial<EncounterAllySetup>) => void;
  onEnemy: (id: string, changes: Partial<EncounterEnemySetup>) => void;
  onToggleAllAllies: (kind: AllyKind, included: boolean) => void;
  onToggleAllEnemies: (included: boolean) => void;
  onResetAlly: (id: string) => void;
  onResetEnemy: (id: string) => void;
  /** Opens the real character/creature card — `character` for the Party tab, `creature` for NPCs, companions and enemies. */
  onOpenCard: (kind: "character" | "creature", id: string) => void;
  open: boolean;
  onToggle: () => void;
}) {
  const count = (kind: CombatantTab): string => {
    if (kind === "enemy") return `${calc.enemies.filter((e) => e.included).length}/${calc.enemies.length}`;
    const rows = calc.allies.filter((a) => a.kind === kind);
    return `${rows.filter((r) => r.included).length}/${rows.length}`;
  };
  const tabs: TabDef<CombatantTab>[] = TAB_ORDER.map((key) => ({ key, icon: "", text: `${TAB_LABELS[key]} ${count(key)}` }));
  const toggleEdit = (id: string) => onEdit(editingId === id ? null : id);
  const countedOf = (kind: AllyKind) => calc.allies.filter((a) => a.kind === kind && a.included).length;
  const summary = `${draft.resourceMode === "rested" ? "Fully rested" : "Current"} · ${draft.targetRounds} rounds · ${countedOf("character")} party · ${countedOf("npc")} NPC · ${countedOf("companion")} companion · ${calc.enemy.creatures} enemies`;

  return (
    <ToolkitCard title="Encounter setup" collapsible={{ open, onToggle }} actions={!open ? <span className="text-xs text-slate-500">{summary}</span> : undefined}>
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
        <div className="flex items-center gap-2.5">
          <span className="text-[13px] text-slate-400">
            <InfoLabel
              label="Party resources"
              description="Fully rested: every limited resource (spell slots, Action Surge, Rage...) is available. Current: the characters' real state right now. Resources are spent best-first, round by round."
            />
          </span>
          <div className="w-56">
            <SegmentedControl value={draft.resourceMode} options={RESOURCE_OPTIONS} onChange={(resourceMode) => onPatch({ resourceMode })} />
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-[13px] text-slate-400">Target rounds</span>
          <NumberStepper value={draft.targetRounds} min={1} max={10} label="target rounds" onChange={(targetRounds) => onPatch({ targetRounds })} />
        </div>
        <InfoTooltip hoverOnly panel={<HintPanel title="NPCs and companions in the budget" description="Counted as a fraction of a player character, by their XP. Off by default; not a DMG rule." />}>
          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-slate-400">
            <input type="checkbox" className={checkboxCls} checked={draft.countAllies} onChange={(e) => onPatch({ countAllies: e.target.checked })} />
            Count NPCs and companions in the budget
          </label>
        </InfoTooltip>
      </div>

      <div className="mt-4">
        <TabStrip tabs={tabs} current={tab} onChange={(key) => { onEdit(null); onTab(key); }} className="mb-3" scrollIntoViewOnChange={false} />
        {tab === "enemy" ? (
          <EnemyTable
            rows={calc.enemies}
            editingId={editingId}
            onToggle={(id, included) => onEnemy(id, { included })}
            onToggleAll={onToggleAllEnemies}
            onCount={(id, count) => onEnemy(id, { count })}
            onEdit={toggleEdit}
            onOpenCard={(id) => onOpenCard("creature", id)}
            renderEditor={(row) => (
              <EnemyEditPanel row={row} setup={enemySetupFor(draft, row.id)} armorClass={calc.party.averageAc} onChange={(changes) => onEnemy(row.id, changes)} onReset={() => onResetEnemy(row.id)} />
            )}
          />
        ) : (
          <AllyTable
            label={tab === "character" ? "Character" : tab === "npc" ? "NPC" : "Companion"}
            rows={calc.allies.filter((a) => a.kind === tab)}
            editingId={editingId}
            onToggle={(id, included) => onAlly(id, { included })}
            onToggleAll={(included) => onToggleAllAllies(tab, included)}
            onEdit={toggleEdit}
            onOpenCard={(id) => onOpenCard(tab === "character" ? "character" : "creature", id)}
            creatureColumns={tab !== "character"}
            renderEditor={(row) => (
              <AllyEditPanel row={row} setup={allySetupFor(draft, row.id)} armorClass={calc.enemy.averageAc} onChange={(changes) => onAlly(row.id, changes)} onReset={() => onResetAlly(row.id)} />
            )}
          />
        )}
      </div>
    </ToolkitCard>
  );
}
