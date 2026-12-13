import { Ruleset } from "../types";
import { RawDdbData } from "./rawTypes";

/**
 * D&D Beyond numbers its sourcebooks; the 2024 Player's Handbook is 145 (read
 * off a real 2024 Barbarian export: its class and every class feature carry
 * `sourceId: 145`) and every later release is 2024-compatible, while the
 * 2014 books all have lower ids.
 */
const FIRST_2024_SOURCE_ID = 145;

/** Which edition a synced character plays by, from the sourcebook of its (first) class; undefined when D&D Beyond names no source (homebrew). */
export function computeRuleset(data: RawDdbData): Ruleset | undefined {
  const classes = data.classes ?? [];
  const primary = classes.find((c) => c.isStartingClass) ?? classes[0];
  const sourceIds: number[] = (primary?.definition?.sources ?? [])
    .map((s: { sourceId?: unknown }) => Number(s?.sourceId))
    .filter((id: number) => Number.isFinite(id));
  if (sourceIds.length === 0) return undefined;
  return Math.max(...sourceIds) >= FIRST_2024_SOURCE_ID ? "2024" : "2014";
}
