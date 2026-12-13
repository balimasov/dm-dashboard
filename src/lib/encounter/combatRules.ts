import { Attack, Character, EncounterResourceMode, Ruleset } from "@/lib/types";
import { proficiencyBonus } from "@/lib/characterMath";
import { COMBAT_RULES } from "./combatRuleCatalog";
import type { ActionKind } from "./damageContext";

export { COMBAT_RULES };

/** A number that depends on the character's sheet — flat and/or dice, each taken from a named formula. */
export type Formula =
  | number
  | "proficiency"
  | "rageBonus"
  | "level"
  | "spellModifier"
  | "spellSaveDc"
  /** A step function of the character level: `[[9, 1], [17, 2]]` is 0 below level 9, 1 from 9, 2 from 17. */
  | { byLevel: Array<[number, number]> };

export interface Quantity {
  flat?: Formula;
  dice?: { count: Formula; sides: number };
}

/** When an effect applies: which attack it needs, which spell the character must know, and which states must be active. */
export interface Condition {
  /**
   * `weapon` = the best damage is a weapon attack · `melee`/`melee-str`/`heavy`/`two-handed` narrow that weapon ·
   * `spell-attack` = it is a spell attack roll (a cantrip) · `any-attack` = either of those two.
   */
  weapon?: "weapon" | "heavy" | "two-handed" | "melee" | "melee-str" | "spell-attack" | "any-attack";
  requires?: Array<"rage" | "recklessAttack">;
  /** The character must know this spell. */
  spell?: string;
  /** A tracked resource with this name must have uses left (an untracked one counts as available). */
  resource?: RegExp;
}

/**
 * What a feature (or a spell) does to the character's damage per turn, in a
 * small typed vocabulary. Every kind is something that can be forecast from
 * dice probabilities alone (hit chance, crit chance, advantage, uses left) —
 * anything that depends on where enemies stand is a `positional` rule instead
 * and is listed as "not counted".
 */
export type CombatEffect =
  | { kind: "advantage"; on: "melee-str" | "any-attack" | "spell-attack"; when?: Condition }
  | { kind: "damageOncePerTurn"; amount: Quantity; when?: Condition }
  | { kind: "damagePerHit"; amount: Quantity; when?: Condition }
  | { kind: "rerollWeaponDice" }
  | { kind: "bonusAttackOnCrit"; when?: Condition }
  /** Weapon dice that roll low are lifted (2024 Great Weapon Fighting: a 1 or 2 counts as a 3). */
  | { kind: "weaponDieFloor"; min: number; when?: Condition }
  /** 2014 Great Weapon Fighting: a 1 or a 2 is rolled again once. */
  | { kind: "weaponDieRerollLow"; upTo: number; when?: Condition }
  /** The bonus action makes `total` unarmed strikes instead of one (Flurry of Blows), while the resource lasts. */
  | { kind: "bonusAttacks"; total: number; resource?: RegExp }
  /** Give up the advantage on one attack for extra damage on it (Brutal Strike). */
  | { kind: "forgoAdvantage"; amount: Quantity }
  /** Extra damage once per turn on a hit, spent from a limited pool (Arcane Jolt, Hurl Through Hell). */
  /** A weapon's "extra damage" is not on every hit but a one-time coating (Whisper of the Underdark): applied with the bonus action, then dealt once unless the target saves. */
  | { kind: "weaponExtraOnce"; save: { ability: "str" | "dex" | "con" | "int" | "wis" | "cha"; dc: number } }
  | { kind: "limitedDamage"; amount: Quantity; uses: RegExp; defaultUses: number; save?: { ability: "str" | "dex" | "con" | "int" | "wis" | "cha"; dc: "spellSaveDc" }; when?: Condition };

interface RuleBase {
  /** The feature's (or spell's) exact name, or a pattern for a family ("Cleave (Greataxe)", "Cleave (Maul)"). */
  match: string | RegExp;
  /** `any` = the same under both rulebooks. */
  ruleset: Ruleset | "any";
  /** What the name is matched against; features by default. */
  appliesTo?: "feature" | "spell" | "weapon";
}

export type CombatRule =
  | (RuleBase & {
      status: "modeled";
      effect: CombatEffect;
      /** One line for the player: what this adds. */
      hint: string;
      /** What using it costs; `free` (the default) = it rides on an attack that is made anyway. */
      economy?: ActionKind;
      /** A spell that needs concentration: only the best of these is counted, and casting it spends a slot unless it is free. */
      concentration?: boolean;
    })
  | (RuleBase & { status: "positional"; reason: string })
  /** Adds damage, but in a way the calculator does not model yet — listed as "not counted". */
  | (RuleBase & { status: "unmodeled"; reason: string })
  | (RuleBase & { status: "ignored" });

/** D&D Beyond writes ’ in names that the rulebook spells with '. */
const plain = (name: string) => name.replace(/[’‘]/g, "'");

function nameMatches(rule: CombatRule, name: string): boolean {
  const n = plain(name);
  return typeof rule.match === "string" ? plain(rule.match) === n : rule.match.test(n);
}

/** The rule describing a feature of a given ruleset, if the catalog knows it. */
export function findRule(name: string, ruleset: Ruleset, appliesTo: "feature" | "spell" | "weapon" = "feature"): CombatRule | undefined {
  return COMBAT_RULES.find((rule) => (rule.ruleset === ruleset || rule.ruleset === "any") && (rule.appliesTo ?? "feature") === appliesTo && nameMatches(rule, name));
}

/**
 * Which rules a character plays by. D&D Beyond tells us at sync time
 * (`Character.ruleset`); a sheet saved before that existed is recognized by a
 * feature only the 2024 books have, and anything else is treated as 2014.
 */
export function rulesetOf(character: Pick<Character, "ruleset" | "features">): Ruleset {
  if (character.ruleset) return character.ruleset;
  const marked = character.features.some((f) => f.name === "Weapon Mastery" || /^Core .* Traits$/.test(f.name) || f.name === "Hew");
  return marked ? "2024" : "2014";
}

/** Where a matched rule comes from: a feature of the sheet or a known spell. */
export interface RuleSource {
  name: string;
  /** "Class (Barbarian)", "Feat (Savage Attacker)"... — as the sheet says. */
  source: string;
}

export interface MatchedRule {
  feature: RuleSource;
  rule: CombatRule;
}

/** Every feature and known spell of the character that has a rule, paired with it (once per name). */
export function matchRules(character: Pick<Character, "ruleset" | "features"> & Partial<Pick<Character, "knownSpells" | "attacks">>): MatchedRule[] {
  const ruleset = rulesetOf(character);
  const out: MatchedRule[] = [];
  const seen = new Set<string>();
  const add = (name: string, source: string, appliesTo: "feature" | "spell" | "weapon") => {
    const key = `${appliesTo}|${plain(name)}`;
    if (seen.has(key)) return;
    const rule = findRule(name, ruleset, appliesTo);
    if (!rule) return;
    seen.add(key);
    out.push({ feature: { name, source }, rule });
  };
  for (const feature of character.features) add(feature.name, feature.source, "feature");
  for (const spell of character.knownSpells ?? []) add(spell.name, spell.source, "spell");
  for (const attack of character.attacks ?? []) add(attack.name, "Item", "weapon");
  return out;
}

// ---------------------------------------------------------------------------
// Evaluating effects for one character

export interface EffectContext {
  character: Character;
  mode: EncounterResourceMode;
  /** The attack the routine was built from (null when the best damage is a cantrip). */
  attack: Attack | null;
  /** Whether the best damage is an attack roll (a weapon or a spell attack) rather than a saving throw. */
  isAttackRoll: boolean;
  /** Rage's flat damage right now (0 when not raging / no uses left). */
  rageBonus: number;
  /** Whether Reckless Attack's advantage is in effect for the chosen attack. */
  reckless: boolean;
}

/** Uses left of the first tracked resource whose name matches (`null` when the sheet tracks none). */
export function limitedUses(character: Pick<Character, "resources">, pattern: RegExp, mode: EncounterResourceMode): number | null {
  const resource = character.resources.find((r) => pattern.test(plain(r.name)));
  if (!resource) return null;
  return mode === "rested" ? resource.max : resource.current;
}

export function formulaValue(formula: Formula, ctx: Pick<EffectContext, "character" | "rageBonus">): number {
  if (typeof formula === "number") return formula;
  const level = ctx.character.level;
  if (formula === "proficiency") return proficiencyBonus(level);
  if (formula === "rageBonus") return ctx.rageBonus;
  if (formula === "level") return level;
  if (formula === "spellModifier") return ctx.character.spellcasting?.modifier ?? 0;
  if (formula === "spellSaveDc") return ctx.character.spellcasting?.saveDc ?? 0;
  let value = 0;
  for (const [from, v] of formula.byLevel) if (level >= from) value = v;
  return value;
}

/** Expected value of a quantity (average of its dice plus its flat part). */
export function quantityAverage(quantity: Quantity, ctx: Pick<EffectContext, "character" | "rageBonus">): number {
  const flat = quantity.flat === undefined ? 0 : formulaValue(quantity.flat, ctx);
  const dice = quantity.dice ? formulaValue(quantity.dice.count, ctx) * ((quantity.dice.sides + 1) / 2) : 0;
  return flat + dice;
}

/** A readable "2d6" / "+3" / "2d6+3" for the "where the numbers come from" table. */
export function quantityText(quantity: Quantity, ctx: Pick<EffectContext, "character" | "rageBonus">): string {
  const parts: string[] = [];
  if (quantity.dice) parts.push(`${formulaValue(quantity.dice.count, ctx)}d${quantity.dice.sides}`);
  if (quantity.flat !== undefined) parts.push(`${formulaValue(quantity.flat, ctx)}`);
  return parts.join(" + ");
}

const hasProperty = (attack: Attack | null, name: string) => (attack?.properties ?? []).some((p) => p.toLowerCase() === name.toLowerCase());

/** Is a melee attack made with Strength? A finesse weapon counts only when Strength is the better score. */
export function isMeleeStrength(attack: Attack | null, character: Character): boolean {
  if (!attack || attack.attackType !== "melee") return false;
  return !hasProperty(attack, "Finesse") || character.stats.str >= character.stats.dex;
}

/** Does `when` hold for the chosen attack and the character's current states? */
export function conditionHolds(when: Condition | undefined, ctx: EffectContext): boolean {
  if (!when) return true;
  const weapon = when.weapon;
  if (weapon === "weapon" && !ctx.attack) return false;
  if (weapon === "heavy" && !hasProperty(ctx.attack, "Heavy")) return false;
  if (weapon === "two-handed" && !(hasProperty(ctx.attack, "Two-Handed") || hasProperty(ctx.attack, "Heavy"))) return false;
  if (weapon === "melee" && ctx.attack?.attackType !== "melee") return false;
  if (weapon === "melee-str" && !isMeleeStrength(ctx.attack, ctx.character)) return false;
  if (weapon === "spell-attack" && (ctx.attack || !ctx.isAttackRoll)) return false;
  if (weapon === "any-attack" && !ctx.isAttackRoll) return false;
  if (when.requires?.includes("rage") && ctx.rageBonus <= 0) return false;
  if (when.requires?.includes("recklessAttack") && !ctx.reckless) return false;
  if (when.spell && !ctx.character.knownSpells.some((s) => plain(s.name) === plain(when.spell!))) return false;
  if (when.resource) {
    const uses = limitedUses(ctx.character, when.resource, ctx.mode);
    if (uses !== null && uses <= 0) return false;
  }
  return true;
}
