"use client";

import { useEffect, useState } from "react";
import { EncounterCalculation } from "@/lib/encounter/calculate";
import { TOGGLE_PILL_ACTIVE_CLS } from "@/components/ui/containerStyles";
import { RATING_TEXT_CLS } from "./DifficultyBlock";
import { num } from "./format";

type Official = EncounterCalculation["official"];

const signed = (n: number) => `${n > 0 ? "+" : "−"}${num(Math.abs(n))}`;

/** What changed between two ratings, in a few words: the new word, the XP that moved it, and a budget change when a player was (un)counted. */
function describeChange(before: Official, after: Official): string {
  const parts: string[] = [];
  if (before.difficulty !== after.difficulty) parts.push(`${before.difficulty} → ${after.difficulty}`);
  if (before.xp !== after.xp) parts.push(`${signed(after.xp - before.xp)} XP`);
  if (before.budget.high !== after.budget.high) parts.push(`budget ${signed(after.budget.high - before.budget.high)}`);
  return parts.join(" · ");
}

/**
 * The encounter's rating as a meter that stays in view while the party and the enemies are being picked: the rating word, the enemy XP
 * against the High budget, a bar with the four zones and a marker at the encounter's XP. Whenever a change (a ticked box, a bigger stack,
 * another player counted) moves the rating, the XP or the budget, a small pill beside the numbers says what moved, for a few seconds.
 */
export function DifficultyMeter({ official }: { official: Official }) {
  const [seen, setSeen] = useState(official);
  const [change, setChange] = useState<string | null>(null);
  // Compared during render (the "previous props" pattern) so the pill appears in the same frame as the new numbers.
  if (seen.xp !== official.xp || seen.difficulty !== official.difficulty || seen.budget.high !== official.budget.high) {
    setChange(describeChange(seen, official));
    setSeen(official);
  }
  useEffect(() => {
    if (!change) return;
    const timer = setTimeout(() => setChange(null), 4500);
    return () => clearTimeout(timer);
  }, [change]);

  const { budget, xp, difficulty } = official;
  const max = Math.max(budget.high * 1.25, xp * 1.08, 1);
  const pct = (value: number) => Math.min(100, (value / max) * 100);
  const [low, moderate, high] = [pct(budget.low), pct(budget.moderate), pct(budget.high)];
  const zones = budget.high > 0 ? `linear-gradient(90deg, rgba(16,185,129,.35) 0 ${low}%, rgba(245,158,11,.35) ${low}% ${moderate}%, rgba(249,115,22,.35) ${moderate}% ${high}%, rgba(220,38,38,.35) ${high}% 100%)` : undefined;

  return (
    <div className="flex min-w-0 basis-full flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <b className={`text-base ${RATING_TEXT_CLS[difficulty]}`}>{difficulty}</b>
        <span className="text-xs tabular-nums text-slate-400">
          <b className="text-slate-100">{num(xp)}</b> / {num(budget.high)} XP
        </span>
        <span aria-live="polite" className="ml-auto">
          {change && <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${TOGGLE_PILL_ACTIVE_CLS}`}>{change}</span>}
        </span>
      </div>
      <div className="relative h-2.5 rounded-full bg-slate-800" style={{ background: zones }} role="img" aria-label={`${difficulty}: ${num(xp)} XP of ${num(budget.high)}`}>
        {budget.high > 0 && <div className="absolute -bottom-[3px] -top-[3px] w-[3px] -translate-x-1/2 rounded-sm bg-slate-50 shadow-[0_0_0_2px_rgba(15,5,0,0.8)] transition-[left] duration-200 motion-reduce:transition-none" style={{ left: `${pct(xp)}%` }} />}
      </div>
    </div>
  );
}
