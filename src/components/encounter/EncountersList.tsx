import { CopyIcon, TrashIcon } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";
import { ROW_CARD_CLS } from "@/components/ui/containerStyles";
import { MoreMenu, MORE_MENU_ITEM_CLASS } from "@/components/ui/MoreMenu";
import { LIST_ROW_TITLE_CLS, MUTED_BODY_CLS } from "@/components/ui/typography";
import { EncounterCalculation } from "@/lib/encounter/calculate";
import { Encounter } from "@/lib/types";
import { DIFFICULTY_TEXT_CLS } from "./OfficialDifficultyBlock";
import { num } from "./format";

/**
 * The campaign's saved encounters, shaped like the campaigns list: the title
 * opens the encounter, a kebab holds Duplicate and Remove. The figures on a
 * row come from the *saved* setup recalculated against the live sheets, so
 * they only change when the encounter is saved (or a character changes).
 */
export function EncountersList({
  encounters,
  summaries,
  openId,
  onOpen,
  onNew,
  onDuplicate,
  onRemove,
}: {
  encounters: Encounter[];
  summaries: Record<string, EncounterCalculation>;
  openId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDuplicate: (id: string) => void;
  onRemove: (encounter: Encounter) => void;
}) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Encounters in this campaign</h3>
        <Button variant="outline" className="shrink-0 whitespace-nowrap px-3 py-1.5 text-sm" onClick={onNew}>
          + New encounter
        </Button>
      </div>
      {encounters.length === 0 ? (
        <p className={MUTED_BODY_CLS}>No encounters yet. Create one to start balancing a fight.</p>
      ) : (
        <ul className="space-y-2">
          {encounters.map((encounter) => {
            const calc = summaries[encounter.id];
            const selected = encounter.id === openId;
            return (
              <li key={encounter.id} className={`relative flex items-center gap-3 ${ROW_CARD_CLS} px-4 py-3 transition-colors hover:border-slate-700 hover:bg-slate-900 ${selected ? "!border-sky-600" : ""}`}>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => onOpen(encounter.id)} className={`line-clamp-2 break-words text-left after:absolute after:inset-0 ${LIST_ROW_TITLE_CLS}`}>
                    {encounter.name}
                  </button>
                  {calc && (
                    <p className={MUTED_BODY_CLS}>
                      <span className={`font-semibold ${DIFFICULTY_TEXT_CLS[calc.official.difficulty]}`}>{calc.official.difficulty}</span> · {num(calc.official.xp)} XP · {calc.enemy.creatures} {calc.enemy.creatures === 1 ? "creature" : "creatures"} · {encounter.targetRounds} {encounter.targetRounds === 1 ? "round" : "rounds"}
                    </p>
                  )}
                </div>
                <div className="relative z-10 shrink-0">
                  <MoreMenu label="Encounter actions" portal variant="plain">
                    <button type="button" className={`${MORE_MENU_ITEM_CLASS} whitespace-nowrap`} onClick={() => onDuplicate(encounter.id)}>
                      <CopyIcon className="h-4 w-4 shrink-0" />
                      Duplicate
                    </button>
                    <button type="button" className={`${MORE_MENU_ITEM_CLASS} whitespace-nowrap text-red-400 hover:text-red-300`} onClick={() => onRemove(encounter)}>
                      <TrashIcon className="h-4 w-4 shrink-0" />
                      Remove
                    </button>
                  </MoreMenu>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
