"use client";

import { useEffect, useRef, useState } from "react";
import { Encounter, EncounterResourceMode } from "@/lib/types";
import { EncounterCalculation } from "@/lib/encounter/calculate";
import { checkboxCls } from "@/components/ui/Field";
import { POPOVER_SHELL_CLS, TOGGLE_PILL_ACTIVE_CLS, TOGGLE_PILL_INACTIVE_CLS } from "@/components/ui/containerStyles";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { RATING_TEXT_CLS } from "./DifficultyBlock";
import { num } from "./format";

const RESOURCE_OPTIONS: Array<{ value: EncounterResourceMode; label: string }> = [
  { value: "rested", label: "Fully rested" },
  { value: "current", label: "Current" },
];

type ChipKey = "resources" | "rounds" | "allies";

/** One setting as a pill; clicking it opens its control in a small popover under the bar. */
function Chip({ label, open, onClick }: { label: string; open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      className={`rounded-full border px-3 py-0.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 ${open ? TOGGLE_PILL_ACTIVE_CLS : TOGGLE_PILL_INACTIVE_CLS}`}
    >
      {label} <span aria-hidden="true" className="text-slate-500">▾</span>
    </button>
  );
}

/**
 * The fight-wide settings (party resources, target rounds, whether NPCs and companions count towards the budget) as three pills, with
 * the live outcome beside them — so a change is felt in whichever section the DM is looking at, and the settings stay apart from both
 * the roster (Combatants) and the infographics (Overview). Everything changes the *draft* only.
 */
export function FightBar({ draft, calc, onPatch }: { draft: Encounter; calc: EncounterCalculation; onPatch: (changes: Partial<Encounter>) => void }) {
  const [open, setOpen] = useState<ChipKey | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  const toggle = (key: ChipKey) => setOpen((o) => (o === key ? null : key));
  const { official, duration, party, enemy } = calc;

  return (
    <div ref={ref} className="relative flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Fight</span>
      <Chip label={draft.resourceMode === "rested" ? "Fully rested" : "Current resources"} open={open === "resources"} onClick={() => toggle("resources")} />
      <Chip label={`${draft.targetRounds} target ${draft.targetRounds === 1 ? "round" : "rounds"}`} open={open === "rounds"} onClick={() => toggle("rounds")} />
      <Chip label={`NPCs in budget: ${draft.countAllies ? "on" : "off"}`} open={open === "allies"} onClick={() => toggle("allies")} />
      <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
        <span>
          Difficulty <b className={RATING_TEXT_CLS[official.difficulty]}>{official.difficulty}</b>
        </span>
        <span>
          Duration <b className="tabular-nums text-slate-100">≈ {num(duration.estimatedRounds, 1)}</b> / {draft.targetRounds}
        </span>
        <span>
          Party / enemy damage <b className="tabular-nums text-emerald-400">{num(party.perRound)}</b> / <b className="tabular-nums text-red-400">{num(enemy.perRound)}</b>
        </span>
      </div>
      {open && (
        <div className={`absolute left-3 top-full z-20 mt-1 w-72 space-y-2 p-3 ${POPOVER_SHELL_CLS}`}>
          {open === "resources" && (
            <>
              <b className="text-sm text-slate-100">Party resources</b>
              <p className="text-xs text-slate-400">Fully rested: every limited resource (spell slots, Action Surge, Rage...) is available. Current: the characters&apos; real state right now. Resources are spent best-first, round by round.</p>
              <SegmentedControl value={draft.resourceMode} options={RESOURCE_OPTIONS} onChange={(resourceMode) => onPatch({ resourceMode })} />
            </>
          )}
          {open === "rounds" && (
            <>
              <b className="text-sm text-slate-100">Target rounds</b>
              <p className="text-xs text-slate-400">How long you want the fight to last.</p>
              <NumberStepper value={draft.targetRounds} min={1} max={10} label="target rounds" onChange={(targetRounds) => onPatch({ targetRounds })} />
            </>
          )}
          {open === "allies" && (
            <>
              <b className="text-sm text-slate-100">NPCs and companions in the budget</b>
              <p className="text-xs text-slate-400">Counted as a fraction of a player character, by their XP. Off by default; not a DMG rule.</p>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-300">
                <input type="checkbox" className={checkboxCls} checked={draft.countAllies} onChange={(e) => onPatch({ countAllies: e.target.checked })} />
                Count them
              </label>
            </>
          )}
        </div>
      )}
    </div>
  );
}
