"use client";

import { useState } from "react";
import { Character, Creature, CustomConditionTemplate } from "@/lib/types";
import { EncounterBuilderPanel } from "./EncounterBuilderPanel";

/**
 * Tailwind only generates classes that appear as literal text, so the fixed
 * 60px steps of the bottom-right FAB column (the rhythm `DiceRollerFab`'s own
 * doc comment describes) are a lookup table, not a computed value. One entry
 * per slot already occupied below this button.
 */
const BOTTOM_BY_SLOTS_BELOW = ["bottom-5", "bottom-20", "bottom-[8.75rem]", "bottom-[12.5rem]"] as const;

/**
 * Opens the Encounter Builder — the fourth button in the bottom-right corner
 * column, stacked directly above `DiceRollerFab`. `slotsBelow` is how many
 * FABs are rendered under it this session (the dice roller always, plus
 * `QuickLinksButton`/`RemindersFab` when they have anything to show).
 * DM-only at the mount site: the calculator works with enemy stat blocks a
 * player must not see.
 *
 * The button is `z-[60]` like the dice roller's, so it stays reachable above
 * an open card. The panel itself stays on `FloatingPanel`'s default tier (not
 * the dice roller's `z-[60]`): the character/creature cards it opens are
 * panels of that same default tier and must be able to come to the front of
 * it, and the edit modals they open (`z-50`) must still sit above both. The button only ever opens:
 * closing goes through the panel's own close/Esc, which asks before
 * discarding unsaved changes — a second click here toggling it shut would
 * skip that.
 */
export function EncounterBuilderFab({
  campaignId,
  characters,
  creatures,
  onUpdateCharacter,
  onUpdateCreature,
  customConditionLibrary,
  onCustomConditionLibraryChange,
  slotsBelow,
}: {
  campaignId: string;
  characters: Character[];
  creatures: Creature[];
  /** The dashboard's own update callbacks — the cards the builder opens save through them, exactly like the dashboard's cards. */
  onUpdateCharacter: (id: string, updates: Partial<Character>) => void;
  onUpdateCreature: (id: string, updates: Partial<Creature>) => void;
  customConditionLibrary: CustomConditionTemplate[];
  onCustomConditionLibraryChange: (library: CustomConditionTemplate[]) => void;
  slotsBelow: number;
}) {
  const [open, setOpen] = useState(false);
  const bottomClass = BOTTOM_BY_SLOTS_BELOW[Math.min(slotsBelow, BOTTOM_BY_SLOTS_BELOW.length - 1)];

  return (
    <>
      <div className={`fixed right-5 z-[60] ${bottomClass}`}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Encounter Builder"
          title="Encounter Builder"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-amber-500/40 bg-slate-900 text-xl shadow-lg shadow-black/40 hover:bg-slate-800"
        >
          <span aria-hidden="true">⚔️</span>
        </button>
      </div>

      {open && <EncounterBuilderPanel
          campaignId={campaignId}
          characters={characters}
          creatures={creatures}
          onUpdateCharacter={onUpdateCharacter}
          onUpdateCreature={onUpdateCreature}
          customConditionLibrary={customConditionLibrary}
          onCustomConditionLibraryChange={onCustomConditionLibraryChange}
          onClose={() => setOpen(false)} />}
    </>
  );
}
