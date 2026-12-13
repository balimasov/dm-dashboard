"use client";

import { useCallback, useMemo, useState } from "react";
import { useEncounters } from "@/hooks/useEncounters";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { AllyKind, calculateEncounter } from "@/lib/encounter/calculate";
import { allySetupFor, enemySetupFor } from "@/lib/encounter/encounterDefaults";
import { Character, Creature, CustomConditionTemplate, Encounter, EncounterAllySetup, EncounterEnemySetup } from "@/lib/types";
import { CharacterDetailsModal } from "@/components/CharacterDetailsModal";
import { CreatureDetailsModal } from "@/components/CreatureDetailsModal";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/Field";
import { TabDef } from "@/components/ui/TabBar";
import { TabStrip } from "@/components/ui/TabStrip";
import { FloatingPanel } from "@/components/ui/FloatingPanel";
import { PencilIcon } from "@/components/ui/icons";
import { IconButton } from "@/components/ui/IconButton";
import { EMPTY_STATE_CLS, INLINE_ERROR_CLS, MODAL_TITLE_CLS } from "@/components/ui/typography";
import { CombatantsView } from "./CombatantsView";
import { CombatantTab, DamageAnalysisBlocks } from "./DamageAnalysisBlock";
import { EncountersList } from "./EncountersList";
import { FightBar } from "./FightBar";
import { ForecastBlock } from "./ForecastBlock";
import { KeyMetricsBlock } from "./KeyMetricsBlock";
import { DifficultyBlock } from "./DifficultyBlock";

/** The part of an encounter the Save button persists — what "unsaved changes" is measured against. */
function serialize(e: Encounter): string {
  return JSON.stringify({ name: e.name, targetRounds: e.targetRounds, resourceMode: e.resourceMode, countAllies: e.countAllies, allies: e.allies, enemies: e.enemies });
}

type Section = "combatants" | "overview";

/**
 * The Encounter Builder window (opened from its floating button, same
 * `FloatingPanel` shell as the dice roller). It keeps a local *draft* of the
 * open encounter — every edit is instant and recalculates everything — and
 * writes it only on Save, so switching, closing or experimenting never
 * silently changes a saved encounter. Characters and creatures are read live
 * from the dashboard's own state; nothing here writes to them.
 */
export function EncounterBuilderPanel({
  campaignId,
  characters,
  creatures,
  onUpdateCharacter,
  onUpdateCreature,
  customConditionLibrary,
  onCustomConditionLibraryChange,
  onClose,
}: {
  campaignId: string;
  characters: Character[];
  creatures: Creature[];
  onUpdateCharacter: (id: string, updates: Partial<Character>) => void;
  onUpdateCreature: (id: string, updates: Partial<Creature>) => void;
  customConditionLibrary: CustomConditionTemplate[];
  onCustomConditionLibraryChange: (library: CustomConditionTemplate[]) => void;
  onClose: () => void;
}) {
  const { encounters, loadError, addEncounter, updateEncounter, duplicateEncounter, removeEncounter } = useEncounters(campaignId);
  const [draft, setDraft] = useState<Encounter | null>(null);
  const [savedJson, setSavedJson] = useState("");
  const [section, setSection] = useState<Section>("combatants");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [closedBlocks, setClosedBlocks] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The card opened from a row. Looked up live from the dashboard's own lists on every render, so edits made inside
  // the card (HP, stat block...) flow straight back into the numbers here.
  const [viewing, setViewing] = useState<{ kind: "character" | "creature"; id: string } | null>(null);
  const viewedCharacter = viewing?.kind === "character" ? characters.find((c) => c.id === viewing.id) : undefined;
  const viewedCreature = viewing?.kind === "creature" ? creatures.find((c) => c.id === viewing.id) : undefined;

  const dirty = draft !== null && serialize(draft) !== savedJson;

  const guardedClose = useCallback(() => {
    if (dirty && !window.confirm("Discard unsaved changes to this encounter?")) return;
    onClose();
  }, [dirty, onClose]);
  useEscapeToClose(guardedClose);

  const load = useCallback((encounter: Encounter) => {
    setDraft(structuredClone(encounter));
    setSavedJson(serialize(encounter));
    setSelectedId(null);
    setRenaming(false);
    setError(null);
  }, []);

  // The first encounter opens by itself once the list arrives — derived during render (guarded by `autoOpened`, so it runs once)
  // rather than from an effect, the same pattern `useFitCount` uses.
  const [autoOpened, setAutoOpened] = useState(false);
  if (!autoOpened && encounters) {
    setAutoOpened(true);
    if (encounters.length > 0) load(encounters[0]);
  }

  const confirmDiscard = () => !dirty || window.confirm("Discard unsaved changes to this encounter?");

  const run = useCallback(async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  const calc = useMemo(() => (draft ? calculateEncounter({ encounter: draft, characters, creatures }) : null), [draft, characters, creatures]);
  const summaries = useMemo(
    () => Object.fromEntries((encounters ?? []).map((e) => [e.id, calculateEncounter({ encounter: e, characters, creatures })])),
    [encounters, characters, creatures]
  );

  const patch = (changes: Partial<Encounter>) => setDraft((d) => (d ? { ...d, ...changes } : d));
  const patchAlly = (id: string, changes: Partial<EncounterAllySetup>) =>
    setDraft((d) => (d ? { ...d, allies: { ...d.allies, [id]: { ...allySetupFor(d, id), ...changes } } } : d));
  const patchEnemy = (id: string, changes: Partial<EncounterEnemySetup>) =>
    setDraft((d) => (d ? { ...d, enemies: { ...d.enemies, [id]: { ...enemySetupFor(d, id), ...changes } } } : d));
  const resetAlly = (id: string) => setDraft((d) => (d ? { ...d, allies: { ...d.allies, [id]: { included: allySetupFor(d, id).included } } } : d));
  const resetEnemy = (id: string) =>
    setDraft((d) => {
      if (!d) return d;
      const { included, count } = enemySetupFor(d, id);
      return { ...d, enemies: { ...d.enemies, [id]: { included, count, hpPercent: 100, acDelta: 0, damageMultiplier: 1 } } };
    });
  const toggleAllAllies = (kind: AllyKind, included: boolean) => {
    if (!calc) return;
    for (const row of calc.allies.filter((a) => a.kind === kind)) patchAlly(row.id, { included });
  };
  const toggleAllEnemies = (included: boolean) => {
    if (!calc) return;
    for (const row of calc.enemies) patchEnemy(row.id, { included });
  };

  const isOpen = (key: string) => closedBlocks[key] !== true;
  const toggleBlock = (key: string) => setClosedBlocks((c) => ({ ...c, [key]: isOpen(key) }));

  function openEncounter(id: string) {
    const target = encounters?.find((e) => e.id === id);
    if (!target || target.id === draft?.id || !confirmDiscard()) return;
    load(target);
  }

  const save = () =>
    run(async () => {
      if (!draft) return;
      setSaving(true);
      try {
        const saved = await updateEncounter(draft.id, { name: draft.name, targetRounds: draft.targetRounds, resourceMode: draft.resourceMode, countAllies: draft.countAllies, allies: draft.allies, enemies: draft.enemies });
        setSavedJson(serialize(saved));
      } finally {
        setSaving(false);
      }
    });

  const create = () =>
    run(async () => {
      if (!confirmDiscard()) return;
      load(await addEncounter());
    });

  const duplicate = (id: string) =>
    run(async () => {
      if (!confirmDiscard()) return;
      load(await duplicateEncounter(id));
    });

  const remove = (encounter: Encounter) =>
    run(async () => {
      if (!window.confirm(`Remove "${encounter.name}"? This can't be undone.`)) return;
      await removeEncounter(encounter.id);
      if (draft?.id === encounter.id) {
        const next = (encounters ?? []).find((e) => e.id !== encounter.id);
        if (next) load(next);
        else {
          setDraft(null);
          setSavedJson("");
        }
      }
    });

  // A click on a damage bar opens that combatant in the Combatants section — the row has to have rendered first before it can scroll into view.
  function jumpToCombatant(_target: CombatantTab, id: string) {
    setSection("combatants");
    setSelectedId(id);
    setTimeout(() => document.getElementById(`enc-row-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 0);
  }

  // "Combatants 4 vs 5": counted players against counted enemies — which side is which reads from the words, not from a bare "4 + 5".
  const counted = calc ? `${calc.allies.filter((a) => a.kind === "character" && a.included).length} vs ${calc.enemy.creatures}` : "";
  const sectionTabs: TabDef<Section>[] = [
    { key: "combatants", icon: "", text: `Combatants ${counted}` },
    { key: "overview", icon: "", text: "Overview" },
  ];

  return (
    <>
    <FloatingPanel
      onClose={guardedClose}
      storageKey="encounter-builder"
      initialWidth={960}
      initialHeight={760}
      title={
        <span className="flex items-center gap-2">
          <span aria-hidden="true">⚔️</span>
          Encounter Builder
        </span>
      }
    >
      <div className="@container flex flex-col gap-4">
        {loadError && <p className={INLINE_ERROR_CLS}>{loadError}</p>}
        {encounters === null && !loadError && <p className={EMPTY_STATE_CLS}>Loading encounters…</p>}
        {encounters && (
          <EncountersList encounters={encounters} summaries={summaries} openId={draft?.id ?? null} onOpen={openEncounter} onNew={create} onDuplicate={duplicate} onRemove={remove} />
        )}
        {error && <p className={INLINE_ERROR_CLS}>{error}</p>}

        {draft && calc && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {renaming ? (
                  <TextInput
                    autoFocus
                    maxLength={80}
                    defaultValue={draft.name}
                    aria-label="Encounter name"
                    className="w-64 text-lg font-bold"
                    onBlur={(e) => {
                      const name = e.target.value.trim();
                      if (name) patch({ name });
                      setRenaming(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setRenaming(false);
                      }
                    }}
                  />
                ) : (
                  <>
                    <h2 className={`${MODAL_TITLE_CLS} truncate`}>{draft.name}</h2>
                    <IconButton tone="muted" onClick={() => setRenaming(true)} aria-label="Rename encounter" title="Rename">
                      <PencilIcon className="h-4 w-4" />
                    </IconButton>
                  </>
                )}
              </div>
              <Button onClick={save} disabled={!dirty || saving}>
                {saving ? "Saving…" : "Save encounter"}
              </Button>
            </div>

            <FightBar draft={draft} calc={calc} onPatch={patch} />
            <TabStrip tabs={sectionTabs} current={section} onChange={setSection} scrollIntoViewOnChange={false} />
            {section === "combatants" ? (
              <CombatantsView
                draft={draft}
                calc={calc}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onAlly={patchAlly}
                onEnemy={patchEnemy}
                onToggleAllAllies={toggleAllAllies}
                onToggleAllEnemies={toggleAllEnemies}
                onResetAlly={resetAlly}
                onResetEnemy={resetEnemy}
                onOpenCard={(kind, id) => setViewing({ kind, id })}
              />
            ) : (
              <>
                <DifficultyBlock calc={calc} open={isOpen("official")} onToggle={() => toggleBlock("official")} />
                <KeyMetricsBlock calc={calc} targetRounds={draft.targetRounds} open={isOpen("metrics")} onToggle={() => toggleBlock("metrics")} />
                <DamageAnalysisBlocks
                  calc={calc}
                  mode={draft.resourceMode}
                  openParty={isOpen("party")}
                  openEnemies={isOpen("enemies")}
                  onToggleParty={() => toggleBlock("party")}
                  onToggleEnemies={() => toggleBlock("enemies")}
                  onOpenCombatant={jumpToCombatant}
                />
                <ForecastBlock calc={calc} targetRounds={draft.targetRounds} open={isOpen("forecast")} onToggle={() => toggleBlock("forecast")} />
              </>
            )}
          </>
        )}
      </div>
    </FloatingPanel>

    {viewedCharacter && (
      <CharacterDetailsModal
        character={viewedCharacter}
        onClose={() => setViewing(null)}
        onUpdate={onUpdateCharacter}
        customConditionLibrary={customConditionLibrary}
        onCustomConditionLibraryChange={onCustomConditionLibraryChange}
      />
    )}
    {viewedCreature && (
      <CreatureDetailsModal
        creature={viewedCreature}
        owner={characters.find((c) => c.id === viewedCreature.ownerCharacterId)}
        characters={characters}
        onClose={() => setViewing(null)}
        onUpdate={onUpdateCreature}
        customConditionLibrary={customConditionLibrary}
        onCustomConditionLibraryChange={onCustomConditionLibraryChange}
      />
    )}
    </>
  );
}
