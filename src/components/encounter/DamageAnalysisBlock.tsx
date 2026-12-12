import { ReactNode } from "react";
import { Avatar } from "@/components/Avatar";
import { AllyRow, EncounterCalculation, EnemyRow, SideTiles } from "@/lib/encounter/calculate";
import { CreatureCategoryChip } from "@/components/ui/CreatureCategoryChip";
import { ToolkitCard } from "@/components/ui/ToolkitCard";
import { InfoLabel } from "./InfoLabel";
import { num } from "./format";

export type CombatantTab = "character" | "npc" | "companion" | "enemy";

interface Bar {
  id: string;
  tab: CombatantTab;
  name: string;
  /** Enemy stack size — shown right after the name, more prominent than the subtitle. */
  count?: number;
  sub: string;
  /** Which chip goes after the name (and count). */
  chip: "party" | "npc" | "companion" | "enemy";
  avatarUrl?: string;
  perRound: number;
  opening: number;
  /** Opening round with every resource available — the hatched stretch past `opening` is what spent resources cost. */
  openingFull: number;
}

function allyBar(a: AllyRow): Bar {
  return { id: a.id, tab: a.kind, name: a.name.split(" ")[0].replace(/"/g, ""), chip: a.kind === "character" ? "party" : a.kind, sub: a.subtitle, avatarUrl: a.avatarUrl, perRound: a.perRound, opening: a.opening, openingFull: Math.max(a.openingFull, a.opening) };
}

function enemyBar(e: EnemyRow): Bar {
  return {
    id: e.id,
    tab: "enemy",
    name: e.name,
    count: e.count > 1 ? e.count : undefined,
    chip: "enemy",
    sub: "",
    avatarUrl: e.avatarUrl,
    perRound: e.perRound * e.count,
    opening: e.opening * e.count,
    openingFull: e.opening * e.count,
  };
}

function Tile({ label, tip, value, sub }: { label: string; tip?: string; value: string; sub?: string }) {
  return (
    <div>
      <div className="text-[13px] text-slate-400">{tip ? <InfoLabel label={label} description={tip} /> : label}</div>
      <div className="text-2xl font-bold tabular-nums text-slate-50">{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function Tiles({ tiles, tips }: { tiles: SideTiles; tips: { opening: string; focused: string; area: string } }) {
  return (
    <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-800 pt-3 @xl:grid-cols-4">
      <Tile label="Dmg · burst" tip={tips.opening} value={num(tiles.opening)} />
      <Tile label="Dmg · focus fire" tip={tips.focused} value={num(tiles.focused)} />
      <Tile label="Dmg · area" tip={tips.area} value={tiles.area ? num(tiles.area.damage) : "none"} sub={tiles.area?.name} />
      <Tile label="Dmg · peak hit" value={num(tiles.strongest.damage)} sub={tiles.strongest.name} />
    </div>
  );
}

function Bars({ bars, max, perRoundCls, perRoundTextCls, onOpen, showSpent }: { bars: Bar[]; max: number; perRoundCls: string; perRoundTextCls: string; onOpen: (tab: CombatantTab, id: string) => void; showSpent: boolean }) {
  if (bars.length === 0) return <p className="py-2 text-sm text-slate-600">Nobody is counted in Encounter setup.</p>;
  return (
    <ul>
      {bars.map((bar) => (
        <li key={bar.id}>
          <button type="button" onClick={() => onOpen(bar.tab, bar.id)} title="Open the breakdown" className="block w-full rounded-md px-1 py-1.5 text-left hover:bg-amber-500/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600">
            <span className="mb-1 flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <Avatar src={bar.avatarUrl} label={bar.name} size="xs" />
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-semibold text-slate-100">{bar.name}</span>
                  {bar.count && <span className="shrink-0 text-sm font-bold tabular-nums text-slate-50">×{bar.count}</span>}
                  <CreatureCategoryChip category={bar.chip} size="md" />
                  {bar.sub && <span className="truncate text-xs font-normal text-slate-500">{bar.sub}</span>}
                </span>
              </span>
              {/* Dmg · avg round in the bar's color; Dmg · burst (amber) only when round 1 is actually higher. */}
              <span className="shrink-0 text-base font-bold tabular-nums">
                <span className={perRoundTextCls}>{num(bar.perRound)}</span>
                {Math.round(bar.opening) > Math.round(bar.perRound) && (
                  <>
                    <span className="mx-1 font-medium text-slate-500">/</span>
                    <span className="text-amber-400">{num(bar.opening)}</span>
                  </>
                )}
              </span>
            </span>
            <span className="relative block h-2 overflow-hidden rounded bg-slate-800">
              <span className="absolute inset-y-0 left-0 bg-amber-400" style={{ width: `${(bar.opening / max) * 100}%` }} />
              <span className={`absolute inset-y-0 left-0 ${perRoundCls}`} style={{ width: `${(bar.perRound / max) * 100}%` }} />
              {showSpent && bar.openingFull > bar.opening + 0.5 && (
                <span
                  className="absolute inset-y-0"
                  style={{
                    left: `${(bar.opening / max) * 100}%`,
                    width: `${((bar.openingFull - bar.opening) / max) * 100}%`,
                    background: "repeating-linear-gradient(135deg, rgba(168,159,146,.55) 0 2px, transparent 2px 5px)",
                  }}
                />
              )}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Legend({ items }: { items: Array<{ cls: string; label: string; style?: React.CSSProperties }> }) {
  return (
    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <i className={`inline-block h-2.5 w-2.5 rounded-full ${item.cls}`} style={item.style} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

function Alert({ tone, children }: { tone: "danger" | "good"; children: ReactNode }) {
  const cls = tone === "danger" ? "border-red-500/40 bg-red-950/30 text-red-200" : "border-emerald-500/40 bg-emerald-950/30 text-emerald-200";
  return <div className={`mt-3 rounded-lg border px-3 py-1.5 text-sm ${cls}`}>{children}</div>;
}

/**
 * Per-combatant damage for each side on one shared scale (so the two sides
 * compare by eye), each followed by the same four headline figures. Only the
 * combatants counted in Encounter setup appear. Clicking a bar jumps to that
 * combatant's breakdown.
 */
export function DamageAnalysisBlocks({
  calc,
  mode,
  openParty,
  openEnemies,
  onToggleParty,
  onToggleEnemies,
  onOpenCombatant,
}: {
  calc: EncounterCalculation;
  mode: "rested" | "current";
  openParty: boolean;
  openEnemies: boolean;
  onToggleParty: () => void;
  onToggleEnemies: () => void;
  onOpenCombatant: (tab: CombatantTab, id: string) => void;
}) {
  const party = calc.allies.filter((a) => a.included).map(allyBar);
  const enemies = calc.enemies.filter((e) => e.included).map(enemyBar);
  const max = Math.max(1, ...party.map((b) => b.openingFull), ...enemies.map((b) => b.openingFull));
  const spent = mode === "current" && party.some((b) => b.openingFull > b.opening + 0.5);

  return (
    <>
      <ToolkitCard title="Damage analysis · Party" collapsible={{ open: openParty, onToggle: onToggleParty }} actions={!openParty ? <span className="text-xs tabular-nums text-slate-500">Dmg · avg round {num(calc.party.perRound)} · Dmg · burst {num(calc.party.opening)}</span> : undefined}>
        <Legend
          items={[
            { cls: "bg-emerald-500", label: "Dmg · avg round" },
            { cls: "bg-amber-400", label: "Dmg · burst (shown when higher)" },
            ...(spent ? [{ cls: "border border-slate-500", label: "Lost to spent resources", style: { background: "repeating-linear-gradient(135deg, #a89f92 0 2px, transparent 2px 4px)" } }] : []),
          ]}
        />
        <Bars bars={party} max={max} perRoundCls="bg-emerald-500" perRoundTextCls="text-emerald-400" onOpen={onOpenCombatant} showSpent={spent} />
        <Tiles
          tiles={calc.partyTiles}
          tips={{
            opening: "Damage in round 1 with every counted character using their big resources (smites, spells, Action Surge).",
            focused: "The 3 strongest party attackers all hit the same creature in one round.",
            area: "The strongest area attack of a counted character, per creature it hits.",
          }}
        />
        {calc.enemiesInReach.length > 0 && <Alert tone="good"><b>Can drop in one round:</b> {calc.enemiesInReach.map((e) => `${e.name} (${e.hp} HP vs ${num(calc.partyTiles.focused)})`).join(", ")}</Alert>}
      </ToolkitCard>

      <ToolkitCard title="Damage analysis · Enemies" collapsible={{ open: openEnemies, onToggle: onToggleEnemies }} actions={!openEnemies ? <span className="text-xs tabular-nums text-slate-500">{calc.alliesAtRisk.length > 0 ? `${calc.alliesAtRisk.length} can drop in one round` : `Dmg · avg round ${num(calc.enemy.perRound)} · Dmg · burst ${num(calc.enemy.opening)}`}</span> : undefined}>
        <Legend items={[{ cls: "bg-red-400", label: "Dmg · avg round" }, { cls: "bg-amber-400", label: "Dmg · burst (shown when higher)" }]} />
        <Bars bars={enemies} max={max} perRoundCls="bg-red-400" perRoundTextCls="text-red-400" onOpen={onOpenCombatant} showSpent={false} />
        <Tiles
          tiles={calc.enemyTiles}
          tips={{
            opening: "Damage in round 1 with ambushes, big spells and breath weapons used.",
            focused: "The 3 strongest enemy attackers all hit the same character in one round.",
            area: "The strongest area attack, per creature it hits.",
          }}
        />
        {calc.alliesAtRisk.length > 0 && <Alert tone="danger"><b>Can drop in one round:</b> {calc.alliesAtRisk.map((a) => `${a.name.split(" ")[0]} (${a.hp} HP vs ${num(calc.enemyTiles.focused)})`).join(", ")}</Alert>}
      </ToolkitCard>
    </>
  );
}
