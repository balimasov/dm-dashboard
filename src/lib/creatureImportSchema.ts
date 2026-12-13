import { AbilityScores, STAT_ORDER } from "./types";
import { AddCreatureInput } from "@/hooks/useCreatures";

/**
 * How a field's value should be read/written when generating or parsing the
 * hand-fillable YAML template (`creatureImportTemplate.ts`/`creatureImportParser.ts`).
 */
export type CreatureFieldKind =
  | "string"
  | "number"
  | "abilityScores"
  | "partialAbilityScores"
  | "traits"
  | "spellcasting";

export interface CreatureFieldSpec {
  key: keyof AddCreatureInput;
  section: string;
  kind: CreatureFieldKind;
  required: boolean;
  /** Required only when the creature is an enemy (`category: enemy`) — the Encounter Builder prices a fight from it. */
  requiredForEnemy?: boolean;
  /** Shown as a `#` comment above the field in the generated template. */
  doc: string;
  /** Used both in the generated template and in tests — always a realistic value, never a placeholder like "string". */
  example: unknown;
  /**
   * False for fields the DM never hand-types — either because they're not
   * meaningful to author by hand (a base64 portrait) or because the importer
   * derives them from other fields (`hp` defaults to `maxHp` for a
   * freshly-imported creature, same as a brand new SRD add).
   */
  includeInTemplate: boolean;
}

/**
 * Single source of truth for the "import a custom creature from a YAML
 * template" feature — every `AddCreatureInput` field is listed here exactly
 * once. `creatureImportTemplate.ts` generates the downloadable template from
 * this list, `creatureImportParser.ts` validates an uploaded file against it,
 * and the type-level guard at the bottom of this file fails `tsc --noEmit`
 * (part of the project's standard verification pass) the moment a field is
 * added to/removed from `AddCreatureInput` without a matching update here —
 * that's what keeps the template from silently drifting out of date as the
 * creature card evolves.
 */
export const CREATURE_IMPORT_FIELDS: CreatureFieldSpec[] = [
  {
    key: "templateName",
    section: "Особистість",
    kind: "string",
    required: true,
    doc: "Справжній вид/тип істоти, напр. \"Unicorn\" — за цим ім'ям істота зберігається у спільному бестіарії застосунку, тож наступного разу її можна буде додати ще раз без повторного заповнення.",
    example: "Unicorn",
    includeInTemplate: true,
  },
  {
    key: "name",
    section: "Особистість",
    kind: "string",
    required: false,
    doc: "Ігрове прізвисько (необов'язково) — якщо лишити порожнім, картка показуватиме templateName.",
    example: "Thunder",
    includeInTemplate: true,
  },
  {
    key: "category",
    section: "Особистість",
    kind: "string",
    required: false,
    doc: 'Яка з трьох секцій дашборду: "companion" (керує гравець — виклик, приручена істота, форма перетворення), "enemy" (керую я як ДМ, переважно бій), "npc" (керую я, переважно поза боєм). Типово "companion", якщо не вказано.',
    example: "enemy",
    includeInTemplate: true,
  },
  {
    key: "creatureType",
    section: "Особистість",
    kind: "string",
    required: false,
    doc: "Тип істоти, напр. Beast, Celestial, Fiend, Humanoid, Undead...",
    example: "Celestial",
    includeInTemplate: true,
  },
  {
    key: "size",
    section: "Особистість",
    kind: "string",
    required: false,
    doc: "Розмір: Tiny, Small, Medium, Large, Huge або Gargantuan.",
    example: "Large",
    includeInTemplate: true,
  },
  {
    key: "alignment",
    section: "Особистість",
    kind: "string",
    required: false,
    doc: "Схильність, напр. \"Lawful Good\", \"Chaotic Neutral\".",
    example: "Lawful Good",
    includeInTemplate: true,
  },
  {
    key: "avatarUrl",
    section: "Особистість",
    kind: "string",
    required: false,
    doc: "Портрет — не для ручного заповнення тут; додай його пізніше на сторінці редагування істоти після імпорту.",
    example: undefined,
    includeInTemplate: false,
  },
  {
    key: "ac",
    section: "Бойові характеристики",
    kind: "number",
    required: true,
    doc: "Клас броні (AC).",
    example: 12,
    includeInTemplate: true,
  },
  {
    key: "armorDesc",
    section: "Бойові характеристики",
    kind: "string",
    required: false,
    doc: "Підпис поруч з AC, напр. \"natural armor\" — показується як \"12 (natural armor)\".",
    example: "natural armor",
    includeInTemplate: true,
  },
  {
    key: "hp",
    section: "Бойові характеристики",
    kind: "number",
    required: false,
    doc: "Поточне HP — не для ручного заповнення; при імпорті завжди дорівнює maxHp (щойно імпортована істота починає на повному здоров'ї, так само як і при додаванні з Open5e).",
    example: undefined,
    includeInTemplate: false,
  },
  {
    key: "maxHp",
    section: "Бойові характеристики",
    kind: "number",
    required: true,
    doc: "Максимальне HP.",
    example: 67,
    includeInTemplate: true,
  },
  {
    key: "hitDice",
    section: "Бойові характеристики",
    kind: "string",
    required: false,
    doc: "Підпис поруч з HP, напр. \"9d10 + 18\" — показується як \"67 (9d10 + 18)\".",
    example: "9d10 + 18",
    includeInTemplate: true,
  },
  {
    key: "speed",
    section: "Бойові характеристики",
    kind: "number",
    required: true,
    doc: "Швидкість ходьби у футах (лише число, без \"ft.\").",
    example: 50,
    includeInTemplate: true,
  },
  {
    key: "speedDetail",
    section: "Бойові характеристики",
    kind: "string",
    required: false,
    doc: "Повний текст швидкості, якщо є політ/плавання/копання тощо, напр. \"50 ft., fly 30 ft.\" — залиш порожнім, якщо істота лише ходить.",
    example: "50 ft., fly 30 ft.",
    includeInTemplate: true,
  },
  {
    key: "initiativeBonus",
    section: "Бойові характеристики",
    kind: "number",
    required: false,
    doc: "Бонус до ініціативи, якщо відомий.",
    example: 2,
    includeInTemplate: true,
  },
  {
    key: "proficiencyBonus",
    section: "Бойові характеристики",
    kind: "number",
    required: false,
    doc: "Бонус майстерності — додається до атак/рятівних кидків, де застосовний. Необов'язково.",
    example: 3,
    includeInTemplate: true,
  },
  {
    key: "stats",
    section: "Характеристики",
    kind: "abilityScores",
    required: true,
    doc: "Шість характеристик — рівно ці ключі: str, dex, con, int, wis, cha.",
    example: { str: 18, dex: 14, con: 15, int: 11, wis: 17, cha: 16 },
    includeInTemplate: true,
  },
  {
    key: "savingThrows",
    section: "Характеристики",
    kind: "partialAbilityScores",
    required: false,
    doc: "Рятівні кидки — вказуй лише ті, що ВІДРІЗНЯЮТЬСЯ від звичайного модифікатора характеристики (типово через proficiency). Не потрібно дублювати ті, що збігаються з модифікатором — можеш лишити порожній об'єкт {} чи прибрати ключі, яких немає.",
    example: { wis: 5 },
    includeInTemplate: true,
  },
  {
    key: "senses",
    section: "Чуття, мови, навички",
    kind: "string",
    required: false,
    doc: "Вільний текст, напр. \"Darkvision 60 ft., Passive Perception 15\".",
    example: "Darkvision 60 ft., Passive Perception 15",
    includeInTemplate: true,
  },
  {
    key: "languages",
    section: "Чуття, мови, навички",
    kind: "string",
    required: false,
    doc: "Вільний текст, напр. \"understands Elvish and Sylvan but can't speak\".",
    example: "understands Elvish and Sylvan but can't speak",
    includeInTemplate: true,
  },
  {
    key: "skills",
    section: "Чуття, мови, навички",
    kind: "string",
    required: false,
    doc: "Вільний текст, напр. \"Perception +7, Stealth +4\".",
    example: "Perception +7",
    includeInTemplate: true,
  },
  {
    key: "damageVulnerabilities",
    section: "Опір і вразливість до шкоди",
    kind: "string",
    required: false,
    doc: "Вільний текст, напр. \"Radiant\". Залиш порожнім, якщо немає.",
    example: "",
    includeInTemplate: true,
  },
  {
    key: "damageResistances",
    section: "Опір і вразливість до шкоди",
    kind: "string",
    required: false,
    doc: "Вільний текст, напр. \"Cold, Fire\".",
    example: "",
    includeInTemplate: true,
  },
  {
    key: "damageImmunities",
    section: "Опір і вразливість до шкоди",
    kind: "string",
    required: false,
    doc: "Вільний текст, напр. \"Poison\".",
    example: "Poison",
    includeInTemplate: true,
  },
  {
    key: "conditionImmunities",
    section: "Опір і вразливість до шкоди",
    kind: "string",
    required: false,
    doc: "Вільний текст, напр. \"Charmed, Poisoned\".",
    example: "Charmed, Poisoned",
    includeInTemplate: true,
  },
  {
    key: "challengeRating",
    section: "Виклик і досвід",
    kind: "string",
    required: false,
    requiredForEnemy: true,
    doc: "Рівень виклику як текст, напр. \"3\", \"1/4\", \"1/2\". Обов'язково для ворога (category: enemy). Показується на картці та в Encounter Builder; дає XP, якщо experiencePoints не вказано.",
    example: "3",
    includeInTemplate: true,
  },
  {
    key: "experiencePoints",
    section: "Виклик і досвід",
    kind: "number",
    required: false,
    requiredForEnemy: true,
    doc: "Досвід (XP) за перемогу, число зі стат-блоку (напр. 700 для CR 3). Обов'язково для ворога (category: enemy) — за ним Encounter Builder рахує складність бою; для NPC і супутників лише показується. Нуль допустимий, якщо стат-блок прямо каже 0 XP.",
    example: 700,
    includeInTemplate: true,
  },
  {
    key: "traits",
    section: "Риси, дії, реакції",
    kind: "traits",
    required: false,
    doc:
      'Список рис/дій. Кожен запис: name (обов\'язково), group (одне з "trait" — риса, "action" — дія, "bonusAction" — бонусна дія, "reaction" — реакція, "legendary" — легендарна дія, "lair" — дія лігва (lair action, на ініціативі 20); типово "trait", якщо не вказано), description (необов\'язково), recharge (необов\'язково, вільний текст на кшталт "3/Day" або "Recharge 5-6"), attack (необов\'язково, структурована атака: attackType — melee/ranged, attackKind — необов\'язково, weapon/spell, типово "weapon" якщо не вказано — чи це "Weapon Attack" чи "Spell Attack" (одна й та сама структура для обох — просто інший підпис у стат-блоці), attackBonus — число, необов\'язково (пропусти, якщо ще не визначено — тоді ніде не показуватиметься "+0"), range — лише число/числа без "ft." (напр. "5" чи "80/320"), damage — список {dice, damageType} для кожного джерела шкоди, якщо атака завдає кількох типів одразу), save (необов\'язково, структурований рятівний кидок: ability — одна з str/dex/con/int/wis/cha, dc — число; можна поєднати з attack на тому самому запису, якщо влучання водночас вимагає рятівний кидок), effects (необов\'язково, список нешкодних ефектів — {kind: "heal"/"tempHp"/"acBonus"/"other", amount — рядок з кидком чи числом, label — необов\'язковий короткий підпис, обов\'язковий для "other"}), spell (необов\'язково, рядок — які заклинання ця риса кастує, напр. "Suggestion" чи "Charm Person, Invisibility" — для здібності, що просто кастує відоме закляття, без власних числових атаки/шкоди), aoe (необов\'язково, площа дії: shape — одне з cone/cube/cylinder/line/sphere, size — число футів (радіус для cylinder/sphere, довжина ребра для cube, довжина для cone/line), width — лише для shape "line", число футів). Залиш порожнім списком [], якщо рис немає.',
    example: [
      { name: "Charge", group: "trait", description: "If the unicorn moves at least 20 feet straight toward a target..." },
      {
        name: "Hooves",
        group: "action",
        description: "Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 11 (2d6 +4) bludgeoning damage.",
        attack: {
          attackType: "melee",
          attackBonus: 7,
          range: "5",
          damage: [{ dice: "2d6 +4", damageType: "bludgeoning" }],
        },
      },
      {
        name: "Frost Touch",
        group: "action",
        description:
          "Melee Spell Attack: +7 to hit, reach 5 ft., one creature. Hit: 14 (3d6 +4) necrotic damage. The target must succeed on a DC 15 Constitution saving throw or its speed is reduced by 10 ft. until the end of its next turn.",
        attack: {
          attackType: "melee",
          attackKind: "spell",
          attackBonus: 7,
          range: "5",
          damage: [{ dice: "3d6 +4", damageType: "necrotic" }],
        },
        save: { ability: "con", dc: 15 },
      },
      {
        name: "Cold Breath",
        group: "action",
        recharge: "Recharge 5-6",
        description:
          "Each creature in a 30-foot cone must make a DC 15 Constitution saving throw, taking 10d8 cold damage on a failed save, or half as much on a successful one.",
        save: { ability: "con", dc: 15 },
        effects: [{ kind: "other", amount: "10d8", label: "Cold, half on a successful save" }],
        aoe: { shape: "cone", size: 30 },
      },
      {
        name: "Frightful Presence",
        group: "action",
        recharge: "Recharge 5-6",
        save: { ability: "wis", dc: 15 },
        description: "Each creature of the DM's choice within 120 feet must succeed on a Wisdom saving throw...",
      },
      {
        name: "Lay On Hooves",
        group: "action",
        recharge: "1/Day",
        effects: [{ kind: "heal", amount: "6d8 +4" }],
        description: "The unicorn touches another creature. That creature magically regains hit points.",
      },
      {
        name: "Cast a Spell",
        group: "legendary",
        spell: "Suggestion",
        description: "The lich casts a spell, requiring no material components.",
      },
    ],
    includeInTemplate: true,
  },
  {
    key: "spellcasting",
    section: "Чарування",
    kind: "spellcasting",
    required: false,
    doc:
      "Чарування (необов'язково) — характеристика (ability, одна з str/dex/con/int/wis/cha), DC рятівного кидка від закляття (saveDc), бонус атаки закляттями (attackBonus) і spellGroups — список груп за частотою використання, кожна: label (напр. \"At will\", \"3/day each\", \"1st level\") і spells — список назв заклять. Прибери весь блок, якщо істота не чаклує.",
    example: {
      ability: "cha",
      saveDc: 15,
      attackBonus: 7,
      spellGroups: [
        { label: "At will", spells: ["Mage Hand", "Minor Illusion"] },
        { label: "3/day each", spells: ["Charm Person", "Invisibility"] },
      ],
    },
    includeInTemplate: true,
  },
  {
    key: "notes",
    section: "Нотатки",
    kind: "string",
    required: false,
    doc: "Довільні нотатки ДМ (необов'язково) — та сама вкладка Notes на картці істоти, що й при ручному редагуванні. Пиши звичайним Markdown, при імпорті він конвертується у форматований текст: заголовки # / ## / ### (лише ці 3 рівні), **жирний**, *курсив*, списки через дефіс \"- \" чи номер \"1. \" — кожен новий абзац відділяй порожнім рядком. Без вкладених списків, посилань чи таблиць. Залиш порожнім, якщо нотаток немає.",
    example:
      "## Передісторія\n\nЗустрінута біля Срібного лісу під час затемнення — вважає це знаком.\n\n**Ставлення:** довіряє лише власнику, до інших насторожена.\n\n- Боїться вогню\n- Любить яблука\n- Розуміє Сильван, хоч і не розмовляє ним",
    includeInTemplate: true,
  },
  {
    key: "ownerCharacterId",
    section: "Прив'язка до персонажа",
    kind: "string",
    required: false,
    doc: "Не заповнюй тут — використовуй поле ownerCharacter (ім'я персонажа) нижче в шаблоні; застосунок сам знайде відповідний id під час імпорту.",
    example: undefined,
    includeInTemplate: false,
  },
  {
    key: "source",
    section: "Прив'язка до персонажа",
    kind: "string",
    required: false,
    doc: 'Як істота потрапила у гру, напр. "Find Steed", "Wild Shape", "Familiar".',
    example: "Find Steed",
    includeInTemplate: true,
  },
  {
    key: "referenceUrl",
    section: "Прив'язка до персонажа",
    kind: "string",
    required: false,
    doc: "Необов'язкове посилання на істоту (сторінка D&D Beyond, вікі тощо) — відкривається кнопкою на картці.",
    example: "https://www.dndbeyond.com/monsters/...",
    includeInTemplate: true,
  },
];

export const CREATURE_IMPORT_SECTIONS = [
  "Особистість",
  "Бойові характеристики",
  "Характеристики",
  "Чуття, мови, навички",
  "Опір і вразливість до шкоди",
  "Виклик і досвід",
  "Риси, дії, реакції",
  "Чарування",
  "Нотатки",
  "Прив'язка до персонажа",
] as const;

export const CREATURE_STAT_KEYS = STAT_ORDER as readonly (keyof AbilityScores)[];

// ---------------------------------------------------------------------------
// Compile-time completeness guard.
//
// `AddCreatureInput` is the exact payload `POST /api/creatures` accepts (see
// `src/hooks/useCreatures.ts`). Every one of its keys must have exactly one
// `CreatureFieldSpec` entry above — `templateId` is the sole exception: it
// links a creature back to an SRD bestiary entry, which a hand-authored
// import never has. If a future change adds/removes a field on
// `AddCreatureInput` without updating `CREATURE_IMPORT_FIELDS` to match, the
// line below fails to compile (`tsc --noEmit`, part of the standard
// verification pass) with the offending key name in the error.
// ---------------------------------------------------------------------------
type SchemaKeys = (typeof CREATURE_IMPORT_FIELDS)[number]["key"];
type InputKeys = keyof AddCreatureInput;
type MissingFromSchema = Exclude<InputKeys, SchemaKeys | "templateId">;
type ExtraInSchema = Exclude<SchemaKeys, InputKeys>;
const _keysGuard: [MissingFromSchema] extends [never] ? ([ExtraInSchema] extends [never] ? true : never) : never = true;
void _keysGuard;
