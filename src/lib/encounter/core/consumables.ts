import { abilityModifier, proficiencyBonus } from "@/lib/characterMath";
import { Character, InventoryItem } from "@/lib/types";
import { ActionKind } from "../damageContext";
import { CombatOption } from "./options";

/**
 * Consumables a character carries that deal damage when used. D&D Beyond gives an item's name, count and description but no damage, so
 * what each one does is typed here, once, as data: matched by name, each entry says what using it costs and what it rolls. The
 * planner treats a carried item like a spell slot: every use is one token to spend, in the round it adds the most, and it is gone
 * afterwards. An item that casts a spell (a scroll, a wand) is not here — it is reported as not counted.
 */
interface ConsumableRule {
  match: RegExp;
  /** What using it takes from the turn — a thrown vial is the action. */
  cost: Extract<ActionKind, "action" | "bonus">;
  damage: { diceCount: number; dieSides: number; modifier: number };
  types: string[];
}

export const CONSUMABLE_DAMAGE: ConsumableRule[] = [
  { match: /^Acid( \(vial\))?$/i, cost: "action", damage: { diceCount: 2, dieSides: 6, modifier: 0 }, types: ["acid"] },
  { match: /^Alchemist['’]s Fire/i, cost: "action", damage: { diceCount: 1, dieSides: 4, modifier: 0 }, types: ["fire"] },
];

export interface ConsumableUse {
  /** What is spent: a carried item, or the class feature / trait that grants the use. */
  item: { name: string };
  option: CombatOption;
  /** How many times it can be used: the quantity carried, or the uses the feature has. */
  uses: number;
  /** Where the use comes from, when it is not an item (the feature's source). */
  from?: string;
  /** "carried" (an item, used up) or "feature" (a use that comes back on a rest). */
  kind?: "item" | "feature";
}

/** The damaging consumables in the character's inventory, thrown as a ranged attack (Dexterity and proficiency). */
export function consumableUses(character: Pick<Character, "inventory" | "stats" | "level">): ConsumableUse[] {
  const attackBonus = abilityModifier(character.stats.dex) + proficiencyBonus(character.level);
  const out: ConsumableUse[] = [];
  for (const item of character.inventory) {
    const rule = CONSUMABLE_DAMAGE.find((r) => r.match.test(item.name.trim()));
    if (!rule || item.quantity <= 0) continue;
    out.push({
      item,
      uses: item.quantity,
      option: {
        id: `item:${item.name}`,
        label: item.name,
        ref: { kind: "item", name: item.name },
        cost: { kind: rule.cost, availability: 1, slotLevel: 0 },
        roll: { kind: "attack", attackBonus, advantage: "normal" },
        damage: rule.damage,
        times: 1,
        types: rule.types,
      },
    });
  }
  return out;
}
