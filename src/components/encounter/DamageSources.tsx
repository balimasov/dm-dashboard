import { Character, Creature, RARITY_COLOR } from "@/lib/types";
import { ActionKind, DamageSource, DamageTerms, TurnLedger } from "@/lib/encounter/damageContext";
import { chanceLines, chanceProduct, damageChips, damageText, timesChips, timesText } from "@/lib/encounter/core/terms";
import { InfoTooltip } from "@/components/InfoTooltip";
import { AttackHintPanel } from "@/components/ui/AttackDisplay";
import { KnownSpellHintPanel } from "@/components/ui/SpellDisplay";
import { FeatureHintPanel } from "@/components/ui/RecoveryBadge";
import { CreatureAbilityHintPanel } from "@/components/CreatureAbilitiesPanel";
import { ItemHintPanel } from "@/components/ui/ItemHintPanel";
import { MetaBadge } from "@/components/ui/MetaBadge";
import { CHIP_TONE_CLASSES } from "@/components/ui/chipTones";
import { DIM_ROW_CARD_CLS } from "@/components/ui/containerStyles";
import { MUTED_LABEL_CLS } from "@/components/ui/typography";
import { DMG_LABELS } from "./damageLabels";
import { InfoLabel } from "./InfoLabel";
import { num } from "./format";
import { TD, TH, TH_LEFT } from "./CombatantTable";

const FIGURES = ["standard", "perRound", "opening"] as const;

/** What a source of damage costs in a turn — the label, its colour, and the plain-words meaning shown on hover. */
const ECONOMY: Record<ActionKind, { label: string; tone: keyof typeof CHIP_TONE_CLASSES; meaning: string }> = {
  action: { label: "Action", tone: "emerald", meaning: "Uses the turn's action: a weapon attack or a spell cast. A creature has one per turn." },
  bonus: { label: "Bonus action", tone: "gold", meaning: "Uses the turn's bonus action. A creature has only one per turn, so no round should list two." },
  reaction: { label: "Reaction", tone: "rose", meaning: "Uses the reaction, which comes back at the start of the creature's own turn — one per round, on someone else's turn." },
  free: { label: "Free", tone: "neutral", meaning: "Costs nothing: it rides on an attack that is made anyway (a hit adds the damage)." },
  legendary: { label: "Legendary", tone: "cyan", meaning: "A legendary action, spent between other creatures' turns." },
  lair: { label: "Lair", tone: "orange", meaning: "A lair action, taken on initiative count 20 when the creature fights in its lair. One per round, never the same one twice in a row." },
};

function EconomyBadge({ economy }: { economy: ActionKind }) {
  const e = ECONOMY[economy];
  return <MetaBadge label={e.label} panel={e.meaning} colorClassName={CHIP_TONE_CLASSES[e.tone]} />;
}

/**
 * The row's name. When the row comes from a weapon, spell or feature on the character's sheet, the name opens the same hint panel the
 * sheet itself shows for it — so the rule text behind a number is one hover away, wherever the number appears.
 */
function SourceName({ source, character, creature }: { source: DamageSource; character?: Character; creature?: Creature }) {
  const ref = source.ref;
  if (creature && ref?.kind === "trait") {
    const trait = creature.traits.find((t) => t.name === ref.name);
    if (trait) return <InfoTooltip panel={<CreatureAbilityHintPanel trait={trait} />}>{source.label}</InfoTooltip>;
  }
  if (character && ref) {
    if (ref.kind === "item") {
      const item = character.inventory.find((i) => i.name === ref.name);
      if (item) return <InfoTooltip panel={<ItemHintPanel name={item.name} rarity={item.rarity} weight={item.weight} cost={item.cost} description={item.description} />}>{source.label}</InfoTooltip>;
    } else if (ref.kind === "weapon") {
      const attack = character.attacks.find((a) => a.name === ref.name);
      if (attack) return <InfoTooltip panel={<AttackHintPanel attack={attack} />}><span className={RARITY_COLOR[attack.rarity ?? "Common"]}>{source.label}</span></InfoTooltip>;
    } else if (ref.kind === "spell") {
      const spell = character.knownSpells.find((sp) => sp.name === ref.name);
      if (spell) return <InfoTooltip panel={<KnownSpellHintPanel spell={spell} />}>{source.label}</InfoTooltip>;
    } else {
      const feature = character.features.find((f) => f.name === ref.name);
      if (feature) return <InfoTooltip panel={<FeatureHintPanel feature={feature} />}>{source.label}</InfoTooltip>;
    }
  }
  return <>{source.label}</>;
}

/** Does this row get a hint panel from the sheet (so the catalog's own one-line hint is not shown twice)? */
function hasSheetHint(source: DamageSource, character?: Character, creature?: Creature): boolean {
  const ref = source.ref;
  if (creature && ref?.kind === "trait") return creature.traits.some((t) => t.name === ref.name);
  if (!character || !ref) return false;
  if (ref.kind === "trait") return false;
  if (ref.kind === "item") return character.inventory.some((i) => i.name === ref.name);
  if (ref.kind === "weapon") return character.attacks.some((a) => a.name === ref.name);
  if (ref.kind === "spell") return character.knownSpells.some((sp) => sp.name === ref.name);
  return character.features.some((f) => f.name === ref.name);
}

/** A small extra beside a part of the formula (a crit bonus, how many targets, uses left): a dashed MetaBadge, pink for a crit. */
function Extra({ label, crit }: { label: string; crit?: boolean }) {
  return <MetaBadge uppercase={false} label={label} colorClassName={`${crit ? CHIP_TONE_CLASSES.pink : CHIP_TONE_CLASSES.neutral} border-dashed`} />;
}

/** How the number is reached, always the same three parts in the same order — chance, damage, times — written by one grammar (`core/terms.ts`). */
function CalcLines({ terms }: { terms: DamageTerms }) {
  const chance = chanceLines(terms.chance);
  const total = chanceProduct(terms.chance);
  const timesExtras = timesChips(terms.times);
  return (
    <dl className="mt-0.5 space-y-0.5 text-xs">
      <div className="flex gap-2">
        <dt className="w-14 shrink-0 text-slate-500">Chance</dt>
        <dd className="min-w-0 text-slate-300">
          {chance.length === 0 ? (
            <>
              <b className="font-semibold text-slate-100">100%</b> automatic
            </>
          ) : (
            <>
              {chance.map((line, i) => (
                <span key={i}>
                  {i > 0 && <span className="px-1 text-slate-500">→</span>}
                  <b className="font-semibold text-slate-100">{line.pct}%</b> {line.text}
                </span>
              ))}
              {chance.length > 1 && (
                <>
                  <span className="px-1 text-slate-500">=</span>
                  <b className="font-semibold text-slate-100">{Math.round(total * 100)}%</b>
                </>
              )}
            </>
          )}
        </dd>
      </div>
      <div className="flex gap-2">
        <dt className="w-14 shrink-0 text-slate-500">Damage</dt>
        <dd className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-slate-300">
          <b className="font-semibold text-slate-100">{damageText(terms.damage)}</b>
          {terms.damage.kind === "dice" && terms.damage.type && <span className="text-slate-400">{terms.damage.type}</span>}
          {damageChips(terms.damage).map((chip) => (
            <Extra key={chip.label} label={chip.label} crit={chip.tone === "crit"} />
          ))}
        </dd>
      </div>
      <div className="flex gap-2">
        <dt className="w-14 shrink-0 text-slate-500">Times</dt>
        <dd className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-slate-300">
          <b className="font-semibold text-slate-100">{timesText(terms.times)}</b>
          {timesExtras.map((label) => (
            <Extra key={label} label={label} />
          ))}
        </dd>
      </div>
    </dl>
  );
}

/** One line per round of what the character spends — a round that lists two bonus actions is a bug in the data. */
function TurnLedgerBlock({ ledger }: { ledger: TurnLedger[] }) {
  const rows = ledger.slice(0, 3);
  const extras = rows.some((t) => t.legendary.length > 0 || t.lair.length > 0);
  return (
    <div className="mt-3 overflow-x-auto rounded-lg border border-slate-800 p-3">
      <h5 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Action economy per round</h5>
      <table className="w-full min-w-[480px] text-xs text-slate-400">
        <thead>
          <tr>
            <th className={TH_LEFT}>Round</th>
            <th className={TH_LEFT}>Action</th>
            <th className={TH_LEFT}>Bonus action</th>
            <th className={TH_LEFT}>Reaction</th>
            {extras && <th className={TH_LEFT}>Legendary / lair</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((turn, r) => (
            <tr key={r} className="border-t border-slate-800/60 align-top">
              <td className="py-1 pr-2 font-semibold text-slate-300">{r + 1}</td>
              <td className="py-1 pr-2">{turn.action.join(" + ") || "—"}</td>
              <td className="py-1 pr-2">{turn.bonus.join(" + ") || "—"}</td>
              <td className="py-1 pr-2">{turn.reaction.join(" + ") || "—"}</td>
              {extras && (
                <td className="py-1">
                  {[turn.legendary.length > 0 ? `Legendary (${turn.legendarySpent}): ${turn.legendary.join(" + ")}` : "", turn.lair.length > 0 ? `Lair: ${turn.lair.join(" + ")}` : ""].filter(Boolean).join(" · ") || "—"}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * "Where the numbers come from": one table that breaks the three damage
 * figures of a combatant into their sources (the attack routine, Sneak
 * Attack, a spell slot, Action Surge, a breath weapon, legendary actions,
 * the DM's own tweaks), each with one sentence on how it was reached. The
 * rows add up exactly to the figures in the tables above, so any number can
 * be traced to the line that produced it.
 */
export function DamageSources({ sources, count = 1, ledger, character, creature }: { sources: DamageSource[]; count?: number; ledger?: TurnLedger[]; character?: Character; creature?: Creature }) {
  const total = (f: (typeof FIGURES)[number]) => sources.reduce((t, s) => t + s[f], 0);
  return (
    <div className={`${DIM_ROW_CARD_CLS} p-3`}>
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Where the damage numbers come from</h4>
      {sources.length === 0 ? (
        <p className={MUTED_LABEL_CLS}>No structured damage to break down — set the figures by hand.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead>
              <tr>
                <th className={TH_LEFT}>Source</th>
                {FIGURES.map((f) => (
                  <th key={f} className={TH}>
                    <InfoLabel label={DMG_LABELS[f].label} description={DMG_LABELS[f].description} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sources.map((source) => (
                <tr key={source.label} className="border-t border-slate-800 align-top">
                  <td className="px-2 py-1.5 text-left">
                    <div className="font-semibold text-slate-100">
                      <SourceName source={source} character={character} creature={creature} />
                      {source.economy && (
                        <span className="ml-2 inline-block align-middle">
                          <EconomyBadge economy={source.economy} />
                        </span>
                      )}
                      {source.from && !hasSheetHint(source, character, creature) && <span className="ml-2 text-[11px] font-normal text-slate-500">from {source.from}</span>}
                    </div>
                    {source.hint && !hasSheetHint(source, character, creature) && <div className="text-xs text-slate-400">{source.hint}</div>}
                    {source.terms ? <CalcLines terms={source.terms} /> : <div className={MUTED_LABEL_CLS}>{source.detail}</div>}
                    {source.note && <div className={`mt-0.5 ${MUTED_LABEL_CLS}`}>{source.note}</div>}
                  </td>
                  {FIGURES.map((f) => (
                    <td key={f} className={`${TD} ${source[f] === 0 ? "text-slate-600" : ""}`}>
                      {source[f] === 0 ? "—" : num(source[f], 1)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-700 font-semibold text-slate-100">
                <td className="px-2 py-1.5 text-left">
                  Total{count > 1 ? ` per creature (×${count} in the table)` : ""}
                </td>
                {FIGURES.map((f) => (
                  <td key={f} className={TD}>
                    {num(total(f), 1)}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {ledger && ledger.length > 0 && <TurnLedgerBlock ledger={ledger} />}
      <p className={`mt-2 ${MUTED_LABEL_CLS}`}>Hit chances use the average AC of the other side; a natural 20 always hits, a natural 1 always misses.</p>
    </div>
  );
}
