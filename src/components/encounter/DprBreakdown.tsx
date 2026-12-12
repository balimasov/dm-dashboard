import { useState } from "react";
import { AttackRoutineOverride, EncounterAdvantage } from "@/lib/types";
import { AttackRoutine, routineBreakdown } from "@/lib/encounter/attackRoutine";
import { diceAverage } from "@/lib/encounter/dice";
import { Button } from "@/components/ui/Button";
import { inputCls } from "@/components/ui/Field";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { NumberInput } from "@/components/NumberInput";
import { num } from "./format";

const ADVANTAGE_OPTIONS: Array<{ value: EncounterAdvantage; label: string }> = [
  { value: "disadvantage", label: "Disadvantage" },
  { value: "normal", label: "Normal" },
  { value: "advantage", label: "Advantage" },
];

const DIE_SIDES = [4, 6, 8, 10, 12, 20];

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-wide text-slate-500">{label}</span>
      {children}
    </label>
  );
}

function Out({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`text-xl font-bold tabular-nums ${tone ?? "text-slate-50"}`}>{value}</div>
    </div>
  );
}

/**
 * Shows exactly how the "attacks" damage of a combatant comes about — hit
 * chance, crit chance, damage if everything hits, expected damage — and lets
 * the DM correct any input. Edits are stored as an override on the encounter
 * (`onOverride`); the derived routine underneath is never touched. The target
 * AC slider only previews: the table keeps using the real opposing average.
 */
export function DprBreakdown({
  routine,
  autoArmorClass,
  override,
  onOverride,
}: {
  routine: AttackRoutine | null;
  autoArmorClass: number;
  override: AttackRoutineOverride | undefined;
  onOverride: (next: AttackRoutineOverride | undefined) => void;
}) {
  const [previewAc, setPreviewAc] = useState<number | null>(null);
  if (!routine) {
    return <p className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 text-sm text-slate-500">No structured attack to break down — set the damage figures by hand above.</p>;
  }
  const ac = previewAc ?? autoArmorClass;
  const result = routineBreakdown(routine, ac);
  const dice = diceAverage(routine.diceCount, routine.dieSides);
  const perHit = dice + routine.modifier;
  const patch = (changes: AttackRoutineOverride) => onOverride({ ...override, ...changes });

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Attack routine behind Dmg · basic — edit any input</h4>
        <span className="text-xs tabular-nums text-slate-400">
          {routine.attacks} × ({num(result.hitChance * 100)}% hit × {num(perHit, 1)} per hit + {num(result.critChance * 100)}% crit × {num(dice, 1)} extra dice) = <b className="text-emerald-400">{num(result.expectedDamage, 1)}</b>
        </span>
      </div>
      <div className="grid gap-4 @xl:grid-cols-2">
        <div className="space-y-3">
          <label className="block">
            <span className="flex justify-between text-[10px] uppercase tracking-wide text-slate-500">
              Attack bonus <b className="text-sm tabular-nums text-slate-100">+{routine.attackBonus}</b>
            </span>
            <input type="range" min={0} max={16} step={1} value={routine.attackBonus} onChange={(e) => patch({ attackBonus: Number(e.target.value) })} className="w-full accent-sky-600" aria-label="Attack bonus" />
          </label>
          <label className="block">
            <span className="flex justify-between text-[10px] uppercase tracking-wide text-slate-500">
              Target armor class <b className="text-sm tabular-nums text-slate-100">{num(ac, previewAc === null ? 1 : 0)}</b>
            </span>
            <input type="range" min={8} max={24} step={1} value={Math.round(ac)} onChange={(e) => setPreviewAc(Number(e.target.value))} className="w-full accent-sky-600" aria-label="Target armor class" />
          </label>
          <SegmentedControl value={routine.advantage} options={ADVANTAGE_OPTIONS} onChange={(advantage) => patch({ advantage })} />
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Attacks">
              <NumberInput value={routine.attacks} min={1} max={20} className={`${inputCls} w-16`} onChange={(attacks) => patch({ attacks })} />
            </Field>
            <Field label="Dice">
              <span className="flex items-center gap-1">
                <NumberInput value={routine.diceCount} min={0} max={100} className={`${inputCls} w-14`} onChange={(diceCount) => patch({ diceCount })} />
                <select value={routine.dieSides} onChange={(e) => patch({ dieSides: Number(e.target.value) })} className={inputCls} aria-label="Die size">
                  {(DIE_SIDES.includes(routine.dieSides) ? DIE_SIDES : [...DIE_SIDES, routine.dieSides].sort((a, b) => a - b)).map((sides) => (
                    <option key={sides} value={sides}>
                      d{sides}
                    </option>
                  ))}
                </select>
              </span>
            </Field>
            <Field label="Modifier">
              <NumberInput value={Math.round(routine.modifier)} min={-100} max={500} className={`${inputCls} w-16`} onChange={(modifier) => patch({ modifier })} />
            </Field>
            {(override || previewAc !== null) && (
              <Button
                variant="ghost"
                className="px-2 py-1 text-xs"
                onClick={() => {
                  onOverride(undefined);
                  setPreviewAc(null);
                }}
              >
                Reset
              </Button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 content-start gap-3">
          <Out label="Hit chance" value={`${num(result.hitChance * 100, 1)}%`} />
          <Out label="Crit chance" value={`${num(result.critChance * 100, 1)}%`} />
          <Out label="Damage with no misses" value={num(result.damageIfAllHit)} />
          <Out label="Expected attack damage" value={num(result.expectedDamage, 1)} tone="text-emerald-400" />
        </div>
      </div>
    </div>
  );
}
