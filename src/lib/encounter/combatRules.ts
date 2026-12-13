import { Attack, Character, Feature, Ruleset } from "@/lib/types";
import { proficiencyBonus } from "@/lib/characterMath";

/** A number that depends on the character's sheet — flat and/or dice, each taken from a named formula. */
export type Formula = number | "proficiency" | "rageBonus" | "level";
export interface Quantity {
  flat?: Formula;
  dice?: { count: Formula; sides: number };
}

/** When an effect applies: which weapon it needs and which states must be active. */
export interface Condition {
  /** `heavy` = the weapon has the Heavy property; `melee-str` = a melee attack made with Strength. */
  weapon?: "heavy" | "melee" | "melee-str";
  requires?: Array<"rage" | "recklessAttack">;
}

/**
 * What a feature does to the character's damage per turn, in a small typed
 * vocabulary. Every kind is something that can be forecast from dice
 * probabilities alone (hit chance, crit chance, advantage) — anything that
 * depends on where enemies stand is a `positional` rule instead and is listed
 * as "not counted".
 */
export type CombatEffect =
  | { kind: "advantage"; on: "melee-str" }
  | { kind: "damageOncePerTurn"; amount: Quantity; when?: Condition }
  | { kind: "damagePerHit"; amount: Quantity; when?: Condition }
  | { kind: "rerollWeaponDice" }
  | { kind: "bonusAttackOnCrit"; when?: Condition };

interface RuleBase {
  /** The feature's exact name, or a pattern for a family ("Cleave (Greataxe)", "Cleave (Maul)"). */
  match: string | RegExp;
  ruleset: Ruleset;
}

export type CombatRule =
  | (RuleBase & { status: "modeled"; effect: CombatEffect; /** One line for the player: what this adds. */ hint: string })
  | (RuleBase & { status: "positional"; reason: string })
  | (RuleBase & { status: "ignored" });

/**
 * The catalog: what the calculator knows about damage-relevant features.
 * Code-defined (so it is versioned and tested); features the catalog does not
 * know are recorded as observations in the database at sync time (see
 * `observeFeatures` in `db.ts`) so a rule can be added for them.
 * Today only the 2024 rules are described.
 */
export const COMBAT_RULES: CombatRule[] = [
  // ---- Barbarian
  { match: "Reckless Attack", ruleset: "2024", status: "modeled", effect: { kind: "advantage", on: "melee-str" }, hint: "Advantage on Strength attacks while attacking recklessly." },
  {
    match: "Frenzy",
    ruleset: "2024",
    status: "modeled",
    effect: { kind: "damageOncePerTurn", amount: { dice: { count: "rageBonus", sides: 6 } }, when: { weapon: "melee-str", requires: ["rage", "recklessAttack"] } },
    hint: "First target you hit each turn takes extra d6s (one per point of Rage damage) while you are Raging and Reckless.",
  },
  // ---- Great Weapon Master
  {
    match: "Heavy Weapon Mastery",
    ruleset: "2024",
    status: "modeled",
    effect: { kind: "damageOncePerTurn", amount: { flat: "proficiency" }, when: { weapon: "heavy" } },
    hint: "Extra damage equal to your proficiency bonus once per turn with a Heavy weapon.",
  },
  { match: "Hew", ruleset: "2024", status: "modeled", effect: { kind: "bonusAttackOnCrit", when: { weapon: "melee" } }, hint: "A critical hit gives a bonus-action attack (a kill does too, but kills are not forecast)." },
  // ---- Savage Attacker (origin feat)
  { match: "Savage Attacker", ruleset: "2024", status: "modeled", effect: { kind: "rerollWeaponDice" }, hint: "Once per turn roll a weapon's damage dice twice and keep the better roll." },
  // ---- Weapon mastery properties — they depend on targets and positions, so they are never counted.
  { match: /^(Cleave|Vex|Topple|Push|Nick|Slow|Sap|Graze)\b/, ruleset: "2024", status: "positional", reason: "weapon mastery effect that depends on the enemies' positions" },
  // ---- Known features with no damage of their own (keeps "not counted" lists short)
  { match: /^(Adrenaline Rush|Relentless Endurance|Rage \(Enter\)|Rage: Regain Expended Uses|Danger Sense|Fast Movement|Primal Knowledge|Unarmored Defense|Darkvision)$/, ruleset: "2024", status: "ignored" },
];

function nameMatches(rule: CombatRule, name: string): boolean {
  return typeof rule.match === "string" ? rule.match === name : rule.match.test(name);
}

/** The rule describing a feature of a given ruleset, if the catalog knows it. */
export function findRule(name: string, ruleset: Ruleset): CombatRule | undefined {
  return COMBAT_RULES.find((rule) => rule.ruleset === ruleset && nameMatches(rule, name));
}

/**
 * Which rules a character plays by. D&D Beyond tells us at sync time
 * (`Character.ruleset`); a sheet saved before that existed is recognized by a
 * feature only the 2024 books have, and anything else is treated as 2014 —
 * for which the catalog has no rules, so nothing is guessed.
 */
export function rulesetOf(character: Pick<Character, "ruleset" | "features">): Ruleset {
  if (character.ruleset) return character.ruleset;
  const marked = character.features.some((f) => f.name === "Weapon Mastery" || /^Core .* Traits$/.test(f.name) || f.name === "Hew");
  return marked ? "2024" : "2014";
}

export interface MatchedRule {
  feature: Feature;
  rule: CombatRule;
}

/** Every feature of the character that has a rule, paired with it. */
export function matchRules(character: Pick<Character, "ruleset" | "features">): MatchedRule[] {
  const ruleset = rulesetOf(character);
  const out: MatchedRule[] = [];
  for (const feature of character.features) {
    const rule = findRule(feature.name, ruleset);
    if (rule) out.push({ feature, rule });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Evaluating effects for one character

export interface EffectContext {
  character: Character;
  /** The attack the routine was built from (null when the best damage is a cantrip). */
  attack: Attack | null;
  /** Rage's flat damage right now (0 when not raging / no uses left). */
  rageBonus: number;
  /** Whether Reckless Attack's advantage is in effect for the chosen attack. */
  reckless: boolean;
}

export function formulaValue(formula: Formula, ctx: EffectContext): number {
  if (typeof formula === "number") return formula;
  if (formula === "proficiency") return proficiencyBonus(ctx.character.level);
  if (formula === "rageBonus") return ctx.rageBonus;
  return ctx.character.level;
}

/** Expected value of a quantity (average of its dice plus its flat part). */
export function quantityAverage(quantity: Quantity, ctx: EffectContext): number {
  const flat = quantity.flat === undefined ? 0 : formulaValue(quantity.flat, ctx);
  const dice = quantity.dice ? formulaValue(quantity.dice.count, ctx) * ((quantity.dice.sides + 1) / 2) : 0;
  return flat + dice;
}

/** A readable "2d6" / "+3" / "2d6+3" for the "where the numbers come from" table. */
export function quantityText(quantity: Quantity, ctx: EffectContext): string {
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
  if (when.weapon === "heavy" && !hasProperty(ctx.attack, "Heavy")) return false;
  if (when.weapon === "melee" && ctx.attack?.attackType !== "melee") return false;
  if (when.weapon === "melee-str" && !isMeleeStrength(ctx.attack, ctx.character)) return false;
  if (when.requires?.includes("rage") && ctx.rageBonus <= 0) return false;
  if (when.requires?.includes("recklessAttack") && !ctx.reckless) return false;
  return true;
}
