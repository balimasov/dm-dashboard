import { CopyIcon, TrashIcon } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";
import { ROW_CARD_CLS } from "@/components/ui/containerStyles";
import { MoreMenu, MORE_MENU_ITEM_CLASS } from "@/components/ui/MoreMenu";
import { LIST_ROW_TITLE_CLS, MUTED_BODY_CLS } from "@/components/ui/typography";
import { EncounterCalculation } from "@/lib/encounter/calculate";
import { Encounter } from "@/lib/types";
import { RATING_TEXT_CLS } from "./DifficultyBlock";
import { num } from "./format";

/**
 * The campaign's encounters — the first screen of the Encounter Builder — shaped like the campaigns list: the title
 * opens the encounter, a kebab holds Duplicate and Remove. The figures on a
 * row come from the *saved* setup recalculated against the live sheets, so
 * they only change when the encounter is saved (or a character changes).
 */
export function EncountersList({
  encounters,
  summaries,
  onOpen,
  onNew,
  onDuplicate,
  onRemove,
}: {
  encounters: Encounter[];
  summaries: Record<string, EncounterCalculation>;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDuplicate: (id: string) => void;
  onRemove: (encounter: Encounter) => void;
}) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Your encounters ({encounters.length})</h3>
        {encounters.length > 0 && (
          <Button variant="outline" className="shrink-0 whitespace-nowrap px-3 py-1.5 text-sm" onClick={onNew}>
            + New encounter
          </Button>
        )}
      </div>
      {encounters.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center">
          <div>
            <p className="font-semibold text-slate-200">No encounters yet</p>
            <p className={MUTED_BODY_CLS}>Create one to start balancing a fight.</p>
          </div>
          <Button variant="outline" className="whitespace-nowrap px-3 py-1.5 text-sm" onClick={onNew}>
            + New encounter
          </Button>
        </div>
      ) : (
        <ul className="space-y-2">
          {encounters.map((encounter) => {
            const calc = summaries[encounter.id];
            return (
              <li key={encounter.id} className={`relative flex items-center gap-3 ${ROW_CARD_CLS} px-4 py-3 transition-colors hover:border-slate-700 hover:bg-slate-900`}>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => onOpen(encounter.id)} className={`line-clamp-2 break-words text-left after:absolute after:inset-0 ${LIST_ROW_TITLE_CLS}`}>
                    {encounter.name}
                  </button>
                  {calc && (
                    <p className={MUTED_BODY_CLS}>
                      <span className={`font-semibold ${RATING_TEXT_CLS[calc.official.difficulty]}`}>{calc.official.difficulty}</span> · {num(calc.official.xp)} XP · Combatants {calc.allies.filter((a) => a.kind === "character" && a.included).length} vs {calc.enemy.creatures} · Duration ≈ {num(calc.duration.estimatedRounds, 1)} / {encounter.targetRounds}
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
