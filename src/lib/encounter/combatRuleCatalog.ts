import type { CombatRule } from "./combatRules";

/** Bonus dice that grow with the character's level: `dice(1, 8, [[8, 1], [14, 2]])` = 1d8, 2d8 from level 14. */
const step = (steps: Array<[number, number]>, sides: number) => ({ dice: { count: { byLevel: steps }, sides } });

/**
 * The catalog: what the calculator knows about damage-relevant features and
 * spells, for every class. Code-defined (so it is versioned and tested);
 * features the catalog does not know are recorded as observations in the
 * database at sync time (see `observeFeatures` in `db.ts`) so a rule can be
 * added for them.
 *
 * Built-ins that live in `characterDamage.ts` and must never be described
 * here (two sources of truth): Rage's damage bonus, Sneak Attack, Extra
 * Attack, Action Surge, Divine Smite, Agonizing Blast, spell slots.
 *
 * Statuses: `modeled` — counted; `positional` — depends on where enemies
 * stand, never counted; `unmodeled` — adds damage but cannot be forecast yet,
 * listed as not counted; `ignored` — no damage of its own.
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
  {
    match: "Brutal Strike",
    ruleset: "2024",
    status: "modeled",
    effect: { kind: "forgoAdvantage", amount: step([[9, 1], [17, 2]], 10) },
    hint: "Give up Reckless Attack's advantage on one Strength attack to deal extra d10s (two from level 17) when it hits.",
  },
  { match: /^(Brutal Strike: .*|Improved Brutal Strike|Rage of the Wilds|Power of the Wilds|Aspect of the Wilds|Persistent Rage|Indomitable Might|Primal Champion|Relentless Rage|Rage: Relentless Rage|Rage \(Instinctive Pounce\)|Feral Instinct|Instinctive Pounce|Mind Link|Dual Mind|Mental Discipline|Severed from Dreams|Animal Speaker|Nature Speaker|Battle Medic)$/, ruleset: "2024", status: "ignored" },

  // ---- Weapon feats and fighting styles
  {
    match: "Heavy Weapon Mastery",
    ruleset: "2024",
    status: "modeled",
    effect: { kind: "damageOncePerTurn", amount: { flat: "proficiency" }, when: { weapon: "heavy" } },
    hint: "Extra damage equal to your proficiency bonus once per turn with a Heavy weapon.",
  },
  { match: "Hew", ruleset: "2024", status: "modeled", effect: { kind: "bonusAttackOnCrit", when: { weapon: "melee" } }, economy: "bonus", hint: "A critical hit gives a bonus-action attack (a kill does too, but kills are not forecast)." },
  { match: "Savage Attacker", ruleset: "any", status: "modeled", effect: { kind: "rerollWeaponDice" }, hint: "Once per turn roll a weapon's damage dice twice and keep the better roll." },
  { match: "Great Weapon Fighting", ruleset: "2024", status: "modeled", effect: { kind: "weaponDieFloor", min: 3, when: { weapon: "two-handed" } }, hint: "A 1 or 2 on a damage die of a two-handed or Heavy melee weapon counts as a 3." },
  { match: "Great Weapon Fighting", ruleset: "2014", status: "modeled", effect: { kind: "weaponDieRerollLow", upTo: 2, when: { weapon: "two-handed" } }, hint: "Reroll a 1 or 2 on a damage die of a two-handed or Heavy melee weapon." },
  { match: /^(Pole Strike|Dual Wielder|Crossbow Expert|Elemental Adept|Piercer: Puncture|Studied Attacks)$/, ruleset: "any", status: "unmodeled", reason: "an extra attack or a reroll that depends on the weapon in hand" },
  { match: /^(Defense|Dueling|Archery|Two-Weapon Fighting|Thrown Weapon Fighting|Unarmed Fighting.*|Protection|Interception|Blessed Warrior|Druidic Warrior|Fighting Style|Weapon Mastery( \(\d+\))?|Slasher.*|Piercer: Enhanced Critical|Reactive Strike|Shield Master|Shield Bash|Interpose Shield|Sharpshooter|Alert|Tough|Lucky|Tavern Brawler)$/, ruleset: "any", status: "ignored" },

  // ---- Magic weapons whose own text changes how their extra damage works (matched by the weapon's name)
  {
    match: "Whisper of the Underdark",
    appliesTo: "weapon",
    ruleset: "any",
    status: "modeled",
    economy: "bonus",
    effect: { kind: "weaponExtraOnce", save: { ability: "con", dc: 15 } },
    hint: "Coat the blade with poison as a bonus action: the next hit deals its extra 2d10 Poison once, unless the target passes a DC 15 Constitution save.",
  },

  // ---- Weapon mastery properties — they depend on targets and positions, so they are never counted.
  { match: /^(Cleave|Vex|Topple|Push|Nick|Slow|Sap|Graze)( \(.*\))?$/, ruleset: "2024", status: "positional", reason: "weapon mastery effect that depends on the enemies' positions" },
  { match: /^(Tactical Master.*|Open Hand Technique|Relentless Avenger|Soul of Vengeance|Charge Attack)$/, ruleset: "2024", status: "positional", reason: "pushes, trips or opportunity attacks that depend on positions" },
  { match: "Steady Aim", ruleset: "2024", status: "positional", reason: "advantage only when the rogue does not move this turn" },

  // ---- Fighter
  { match: /^(Second Wind.*|Indomitable|Tactical Mind|Action Surge|Arcane Charge|Eldritch Strike|Toughened Flesh|Ever Hospitable|War Bond.*|Longtooth Strike)$/, ruleset: "2024", status: "ignored" },
  { match: /^(War Magic|Improved War Magic)$/, ruleset: "2024", status: "unmodeled", reason: "replaces attacks with a cantrip or spell cast" },
  { match: /^(Combat Superiority|Maneuvers|Maneuver: .*)$/, ruleset: "any", status: "unmodeled", reason: "Battle Master maneuvers" },

  // ---- Paladin
  { match: "Radiant Strikes", ruleset: "2024", status: "modeled", effect: { kind: "damagePerHit", amount: { dice: { count: 1, sides: 8 } }, when: { weapon: "melee" } }, hint: "Each melee weapon or Unarmed Strike hit deals an extra 1d8 Radiant damage." },
  { match: "Improved Divine Smite", ruleset: "2014", status: "modeled", effect: { kind: "damagePerHit", amount: { dice: { count: 1, sides: 8 } }, when: { weapon: "melee" } }, hint: "Each melee weapon hit deals an extra 1d8 Radiant damage." },
  { match: "Vow of Enmity", ruleset: "any", status: "modeled", effect: { kind: "advantage", on: "any-attack", when: { resource: /^Channel Divinity/ } }, hint: "Spend a Channel Divinity use for advantage on your attacks against one creature for a minute." },
  { match: /^(Paladin's Smite|Lay On Hands.*|Lay on Hands.*|Channel Divinity.*|Aura of .*|Aura Expansion|Faithful Steed|Avenging Angel|Flee, Fools!|Divine Sense|Abjure Foes|Restoring Touch)$/, ruleset: "2024", status: "ignored" },

  // ---- Cleric
  { match: "Divine Strike", ruleset: "any", status: "modeled", effect: { kind: "damageOncePerTurn", amount: step([[1, 1], [14, 2]], 8), when: { weapon: "weapon" } }, hint: "Once per turn a weapon hit deals extra Radiant or Necrotic damage (2d8 from level 14)." },
  { match: /^(Blessed Strikes|Improved Blessed Strikes|Potent Spellcasting|Divine Order|Divine Intervention|Greater Divine Intervention|Channel Divinity.*|Blessed Healer|Supreme Healing|Preserve Life|Disciple of Life|Reactive Spell|Dwarven .*|Turn Undead|Sear Undead)$/, ruleset: "2024", status: "ignored" },

  // ---- Druid
  { match: "Primal Strike", ruleset: "2024", status: "modeled", effect: { kind: "damageOncePerTurn", amount: step([[7, 1], [15, 2]], 8), when: { weapon: "weapon" } }, hint: "Once per turn a weapon hit deals extra Cold, Fire, Lightning or Thunder damage (2d8 from level 15)." },
  { match: /^(Wild Shape|Lunar Form|Wild Shape: Improved Lunar Radiance)$/, ruleset: "2024", status: "unmodeled", reason: "attacks made in Wild Shape forms" },
  { match: /^(Moonlight Step.*|Wild Shape: .*|Circle Forms|Improved Circle Forms|Wild Companion|Wild Resurgence.*|Archdruid|Evergreen Wildshape|Elemental Fury|Improved Elemental Fury|Beast Spells|Nature Magician|Primal Order|Druidic|Leave Druidic Message)$/, ruleset: "2024", status: "ignored" },

  // ---- Monk
  { match: "Flurry of Blows", ruleset: "any", status: "modeled", effect: { kind: "bonusAttacks", total: 2, resource: /^(Focus Points|Ki Points)/ }, hint: "Spend a Focus Point to make two Unarmed Strikes as a bonus action." },
  { match: "Heightened Focus", ruleset: "2024", status: "modeled", effect: { kind: "bonusAttacks", total: 3, resource: /^Focus Points/ }, hint: "Flurry of Blows makes three Unarmed Strikes instead of two." },
  { match: /^(Martial Arts|Unarmed Strike|Enhanced Unarmed Strike|Empowered Strikes|Stunning Strike|Deflect Attack.*|Deflect Energy|Patient Defense.*|Step of the Wind.*|Flurry of Blows \(Heightened\)|Flurry of Blows: .*|Slow Fall|Unarmored Movement.*|Unarmored Defense|Focus Points|Monk's Focus|Uncanny Metabolism|Wholeness of Body|Quivering Palm|Perfect Focus|Disciplined Survivor|Superior Defense|Body and Mind|Self-Restoration|Evasion|Acrobatic Movement|Fleet Step)$/, ruleset: "2024", status: "ignored" },

  // ---- Ranger
  { match: "Hunter's Mark", appliesTo: "spell", ruleset: "any", status: "modeled", concentration: true, effect: { kind: "damagePerHit", amount: { dice: { count: 1, sides: 6 } }, when: { weapon: "any-attack" } }, hint: "While you concentrate on it, each attack that hits the marked creature deals an extra 1d6 Force damage." },
  { match: "Hunter's Mark: Precise Hunter", ruleset: "2024", status: "modeled", effect: { kind: "advantage", on: "any-attack", when: { spell: "Hunter's Mark" } }, hint: "Advantage on attack rolls against the creature marked by Hunter's Mark." },
  { match: "Foe Slayer", ruleset: "2024", status: "modeled", effect: { kind: "damagePerHit", amount: { flat: 2 }, when: { weapon: "any-attack", spell: "Hunter's Mark" } }, hint: "Hunter's Mark's die becomes a d10 instead of a d6 (+2 on average per hit)." },
  { match: /^(Primal Companion.*|Beast of the Land|Beast of the Sea|Beast of the Sky|Bestial Fury|Exceptional Training|Share Spells)$/, ruleset: "2024", status: "unmodeled", reason: "the primal companion's own attacks" },
  { match: /^(Hunter's Mark|Favored Enemy|Deft Explorer|Roving|Tireless|Relentless Hunter|Nature's Veil|Feral Senses|Temporary Hit Points)$/, ruleset: "2024", status: "ignored" },

  // ---- Rogue (Sneak Attack itself is built into the calculator)
  { match: /^(Cunning Strike|Improved Cunning Strike|Devious Strikes|Cunning Action|Uncanny Dodge|Evasion|Reliable Talent|Slippery Mind|Elusive|Stroke of Luck|Sneak Attack: .*|Thieves' Cant|Mage Hand Legerdemain|Magical Ambush|Spell Thief|Versatile Trickster|Sanguine Feast)$/, ruleset: "2024", status: "ignored" },

  // ---- Sorcerer
  { match: "Innate Sorcery", ruleset: "2024", status: "modeled", effect: { kind: "advantage", on: "spell-attack", when: { resource: /^Innate Sorcery/ } }, hint: "While Innate Sorcery is active you have advantage on the attack rolls of your Sorcerer spells." },
  // Quickened Spell is applied by the spell scheduler itself (a leveled spell cast with the bonus action).
  { match: /^(Metamagic: )?Quickened Spell$/, ruleset: "any", status: "ignored" },
  { match: /^(Metamagic.*|Sorcery Incarnate|Arcane Apotheosis|Elemental Affinity|Dragon Companion)$/, ruleset: "2024", status: "unmodeled", reason: "Metamagic, sorcery-point spending and spell-damage riders" },
  { match: /^(Font of Magic.*|Sorcerous Restoration|Dragon Wings|Draconic Resilience|Draconic Spells|Mist Walker.*|Howl)$/, ruleset: "2024", status: "ignored" },

  // ---- Warlock (Agonizing Blast is built into the Eldritch Blast routine)
  { match: "Hex", appliesTo: "spell", ruleset: "any", status: "modeled", concentration: true, effect: { kind: "damagePerHit", amount: { dice: { count: 1, sides: 6 } }, when: { weapon: "any-attack" } }, hint: "While you concentrate on it, each attack that hits the cursed creature deals an extra 1d6 Necrotic damage." },
  { match: "Hurl Through Hell", ruleset: "2024", status: "modeled", effect: { kind: "limitedDamage", amount: { dice: { count: 8, sides: 10 } }, uses: /^Hurl Through Hell/, defaultUses: 1, save: { ability: "cha", dc: "spellSaveDc" } }, hint: "Once per Long Rest a hit banishes the target through the Lower Planes: 8d10 Psychic damage unless it passes a Charisma save." },
  { match: /^(Pact of the Chain.*|Pact of the Blade.*|Pact of the Tome.*|Bond|Pact Weapon)$/, ruleset: "2024", status: "unmodeled", reason: "familiar or pact-weapon attacks" },
  { match: /^(Agonizing Blast.*|Eldritch Invocations|Eldritch Master|Magical Cunning|Dark One's Blessing|Dark One's Own Luck|Fiendish Resilience|Contact Patron|Mystic Arcanum.*|Devil's Sight|Armor of Shadows|Ascendant Step|Mask of Many Faces|Otherworldly Leap|Whispers of the Grave|Fiend Spells)$/, ruleset: "2024", status: "ignored" },

  // ---- Wizard
  { match: /^(Empowered Evocation|Overchannel|Sculpt Spells|Potent Cantrip|Benign Transposition|Arcane Recovery|Memorize Spell|Spell Mastery|Signature Spells|Portent|Greater Portent|Expert Divination|The Third Eye|Divination Savant|Ritual Adept|Scholar)$/, ruleset: "2024", status: "ignored" },

  // ---- Bard
  { match: /^(Battle Magic)$/, ruleset: "2024", status: "unmodeled", reason: "a weapon attack after a spell cast" },
  { match: /^(Bardic Inspiration|Regain Bardic Inspiration|Combat Inspiration.*|Countercharm|Superior Inspiration|Jack of All Trades|Font of Inspiration|Magical Secrets|Words of Creation|Martial Training|Improve Fate|Quick Study)$/, ruleset: "2024", status: "ignored" },

  // ---- Artificer
  { match: "Arcane Jolt", ruleset: "2024", status: "modeled", effect: { kind: "limitedDamage", amount: step([[9, 2], [15, 4]], 6), uses: /^Arcane Jolt/, defaultUses: 2, when: { weapon: "weapon" } }, hint: "Channel force through a magic weapon hit: extra Force damage (4d6 from level 15), a few times per Long Rest." },
  { match: /^(Steel Defender.*|Battle Ready|Improved Defender|Arcane Firearm|Alchemical Savant|Experimental Elixir|Infuse Item.*)$/, ruleset: "2024", status: "unmodeled", reason: "the Steel Defender / firearm / elixir damage" },
  { match: /^(Flash of Genius|Magic Item.*|Spell-Storing Item.*|Cheat Death|Tinker's Magic|Charge Magic Item|Drain Magic Item|Transmute Magic Item|Soul of Artifice|Advanced Artifice|Replicate Magic Item|Improved Deflection|Restore or Replace the Defender)$/, ruleset: "2024", status: "ignored" },

  // ---- Damage-adding spells that last while you concentrate (only the best one is counted)
  { match: "Divine Favor", appliesTo: "spell", ruleset: "any", status: "modeled", concentration: true, effect: { kind: "damagePerHit", amount: { dice: { count: 1, sides: 4 } }, when: { weapon: "weapon" } }, hint: "While you concentrate on it, your weapon hits deal an extra 1d4 Radiant damage." },
  { match: "Elemental Weapon", appliesTo: "spell", ruleset: "any", status: "modeled", concentration: true, effect: { kind: "damagePerHit", amount: { dice: { count: 1, sides: 4 } }, when: { weapon: "weapon" } }, hint: "While you concentrate on it, your weapon hits deal an extra 1d4 elemental damage." },
  { match: "Spirit Shroud", appliesTo: "spell", ruleset: "any", status: "modeled", concentration: true, effect: { kind: "damagePerHit", amount: { dice: { count: 1, sides: 8 } }, when: { weapon: "any-attack" } }, hint: "While you concentrate on it, your attacks that hit deal an extra 1d8 damage." },
  { match: /^(Searing Smite|Wrathful Smite|Branding Smite|Zephyr Strike|Spiritual Weapon|Flaming Sphere|Shillelagh)$/, appliesTo: "spell", ruleset: "any", status: "unmodeled", reason: "a spell whose damage cannot be forecast from hit chances alone" },

  // ---- Known features with no damage of their own (keeps "not counted" lists short)
  { match: /^(Adrenaline Rush|Relentless Endurance|Rage \(Enter\)|Rage: Regain Expended Uses|Danger Sense|Fast Movement|Primal Knowledge|Unarmored Defense|Darkvision|Rage)$/, ruleset: "2024", status: "ignored" },
];
